// The stream processor that runs in the browser (or in Node for the replay
// script): simulator → detector → investigation queue → officer rulings →
// risk memory. The dashboard subscribes to it with useSyncExternalStore.

import { analyse } from "./analyst.ts";
import { Detector } from "./detector.ts";
import { foldRiskMemory, type OwnerRiskRow } from "./memory.ts";
import { Simulator, type Planted } from "./simulator.ts";
import type { DashboardSource } from "./source.ts";
import type { Snapshot } from "./tools.ts";
import type {
  Action,
  CaseRecord,
  Decision,
  Flag,
  InvestigationMode,
  InvestigationResult,
  PastCase,
  Signal,
  Transaction,
} from "./types.ts";
import { CLASS_LABEL, DEFAULT_SEED, Registry, type ScenarioKind } from "./world.ts";
import { DAY, HOUR } from "./util.ts";

export interface InvestigateRequestBody {
  seed: number;
  mode: InvestigationMode;
  signal: Signal;
  snapshot: Snapshot;
}

export type Investigator = (body: InvestigateRequestBody) => Promise<InvestigationResult>;

export interface FeedItem {
  tx: Transaction;
  flags: Flag[];
  ownerId: string;
  ownerName: string;
  plate: string;
  vehicleLabel: string;
  town: string;
}

export interface StationActivity {
  lastTs: number;
  lastFlaggedTs: number;
  salesLastHour: number;
}

export interface TravelLink {
  from: string;
  to: string;
  ts: number;
  qrId: string;
}

export interface EngineStats {
  transactions: number;
  flaggedTransactions: number;
  signals: number;
  suppressed: number;
  openWindows: number;
  queued: number;
  investigating: number;
  investigated: number;
  avgLatencyMs: number;
  actions: Record<Action, number>;
  alerts: number;
  confirmed: number;
  dismissed: number;
}

export interface EngineState {
  now: number;
  running: boolean;
  speed: number;
  mode: InvestigationMode;
  aiAvailable: boolean;
  model?: string;
  feed: FeedItem[];
  cases: CaseRecord[];
  memory: OwnerRiskRow[];
  stats: EngineStats;
  stations: Record<string, StationActivity>;
  travel: TravelLink[];
  planted: (Planted & { at: number })[];
}

const TICK_MS = 500;
const FEED_SIZE = 60;
const LOG_RETENTION_MS = 50 * HOUR;
const CONCURRENCY = 2;

/** Default investigator: the Vercel Function, falling back to the in-browser analyst. */
export function httpInvestigator(registry: Registry): Investigator {
  return async (body) => {
    try {
      const res = await fetch("/api/investigate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as InvestigationResult;
    } catch (err) {
      const t0 = performance.now();
      const out = analyse({ registry, snapshot: body.snapshot }, body.signal);
      return {
        verdict: out.verdict,
        mode: "offline",
        toolTrail: out.toolTrail,
        alert: out.alert,
        latencyMs: Math.round(performance.now() - t0),
        fallbackReason: `Server investigasi tidak terjangkau (${err instanceof Error ? err.message : "galat"}); dianalisis di browser`,
      };
    }
  };
}

export function toPastCase(c: CaseRecord): PastCase | null {
  if (c.status !== "done" || !c.result) return null;
  const v = c.result.verdict;
  return {
    signalId: c.signal.signalId,
    ownerId: c.signal.ownerId,
    ownerName: c.signal.ownerName,
    flags: c.signal.flags,
    action: v.action,
    riskScore: v.riskScore,
    headline: v.headline,
    closedAt: c.signal.closedAt,
    ruling: c.ruling,
  };
}

export class Engine implements DashboardSource {
  readonly kind = "simulation" as const;
  readonly seed: number;
  readonly registry: Registry;
  readonly sim: Simulator;
  readonly detector: Detector;
  private investigator: Investigator;
  private log: Transaction[] = [];
  private feed: FeedItem[] = [];
  private cases: CaseRecord[] = [];
  private queue: Signal[] = [];
  private inFlight = 0;
  private latencies: number[] = [];
  private stations: Record<string, StationActivity> = {};
  private travel: TravelLink[] = [];
  private planted: (Planted & { at: number })[] = [];
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private idleWaiters: (() => void)[] = [];
  private state: EngineState;
  private started = false;
  mode: InvestigationMode = "offline";
  aiAvailable = false;
  model?: string;
  speed = 1;

  constructor(opts: { seed?: number; investigator?: Investigator } = {}) {
    this.seed = opts.seed ?? DEFAULT_SEED;
    this.registry = new Registry(this.seed);
    this.sim = new Simulator(this.registry);
    this.detector = new Detector(this.registry);
    this.investigator = opts.investigator ?? httpInvestigator(this.registry);
    this.state = this.buildState();
  }

  // ------------------------------------------------------------------ store API

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getState = (): EngineState => this.state;

  private emit() {
    this.state = this.buildState();
    for (const l of this.listeners) l();
  }

  // ------------------------------------------------------------------ controls

  /** Ask the server whether Claude is configured, warm the stream up, and run. Idempotent. */
  start() {
    if (!this.started) {
      this.started = true;
      if (typeof window !== "undefined") {
        fetch("/api/status", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .then((s: { ai?: unknown; model?: unknown } | null) => {
            if (s) this.setAiStatus(s.ai === true, typeof s.model === "string" ? s.model : undefined);
          })
          // No status endpoint: the offline analyst keeps working.
          .catch(() => {});
      }
      this.warmUp(3);
    }
    this.play();
  }

  stop() {
    this.pause();
  }

  play() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(this.speed), TICK_MS);
    this.emit();
  }

  pause() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.emit();
  }

  setSpeed(speed: number) {
    this.speed = speed;
    this.emit();
  }

  setMode(mode: InvestigationMode) {
    this.mode = mode;
    this.emit();
  }

  setAiStatus(available: boolean, model?: string) {
    this.aiAvailable = available;
    this.model = model;
    if (available) this.mode = "ai";
    this.emit();
  }

  /** Run the stream forward without rendering every step (used once at start). */
  warmUp(hours: number) {
    const steps = Math.round((hours * HOUR) / (5 * 60_000));
    for (let i = 0; i < steps; i++) this.step(false);
    this.emit();
  }

  /** Advance the stream by `steps` five-minute steps. */
  tick(steps = 1) {
    for (let i = 0; i < steps; i++) this.step(i === steps - 1);
  }

  plant(kind: ScenarioKind): Planted {
    const p = this.sim.plant(kind);
    this.planted = [{ ...p, at: this.sim.now }, ...this.planted].slice(0, 12);
    this.emit();
    return p;
  }

  rule(signalId: string, decision: Decision, note = "") {
    const c = this.cases.find((x) => x.signal.signalId === signalId);
    if (!c || c.status !== "done") return;
    c.ruling = { decision, note: note.trim().slice(0, 200), at: this.sim.now };
    this.cases = [...this.cases];
    this.emit();
  }

  /** Resolves when no investigation is queued or running. */
  idle(): Promise<void> {
    if (!this.queue.length && !this.inFlight) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  // ------------------------------------------------------------------ the stream

  private step(render: boolean) {
    const txs = this.sim.step();
    const now = this.sim.now;
    for (const tx of txs) {
      const { hits } = this.detector.ingest(tx);
      this.log.push(tx);
      const v = this.registry.vehicle(tx.qrId);
      const owner = v ? this.registry.owner(v.ownerId) : undefined;
      const station = this.registry.station(tx.stationId);
      const flags = [...new Set(hits.map((h) => h.flag))];
      this.feed.unshift({
        tx, flags,
        ownerId: owner?.id ?? "?",
        ownerName: owner?.name ?? "?",
        plate: v?.plate ?? "?",
        vehicleLabel: v ? `${CLASS_LABEL[v.vclass]} · ${v.model}` : "?",
        town: station?.town ?? tx.stationId,
      });
      const act = this.stations[tx.stationId] ?? { lastTs: 0, lastFlaggedTs: 0, salesLastHour: 0 };
      act.lastTs = tx.ts;
      if (flags.length) act.lastFlaggedTs = tx.ts;
      this.stations[tx.stationId] = act;
      const travel = hits.find((h) => h.flag === "IMPOSSIBLE_TRAVEL");
      if (travel) {
        const prev = [...this.log].reverse().find((t) => t.qrId === tx.qrId && t.txId !== tx.txId);
        if (prev) this.travel.push({ from: prev.stationId, to: tx.stationId, ts: tx.ts, qrId: tx.qrId });
      }
    }
    if (this.feed.length > FEED_SIZE) this.feed.length = FEED_SIZE;
    this.log = this.log.filter((t) => now - t.ts <= LOG_RETENTION_MS);
    this.travel = this.travel.filter((t) => now - t.ts <= 6 * HOUR);
    for (const [id, act] of Object.entries(this.stations)) {
      act.salesLastHour = this.log.filter((t) => t.stationId === id && now - t.ts <= HOUR).length;
    }

    for (const signal of this.detector.advance(now)) {
      this.cases.unshift({ signal, status: "investigating" });
      this.queue.push(signal);
    }
    this.pump();
    if (render) this.emit();
  }

  private snapshotFor(signal: Signal): Snapshot {
    const now = this.sim.now;
    const qrs = new Set(this.registry.vehiclesOf(signal.ownerId).map((v) => v.qrId));
    const stations = new Set(signal.stationIds);
    const transactions = this.log
      .filter((t) => (qrs.has(t.qrId) && now - t.ts <= 2 * DAY) || (stations.has(t.stationId) && now - t.ts < DAY))
      .slice(-3000);
    const pastCases = this.cases
      .map(toPastCase)
      .filter((c): c is PastCase => c !== null && c.signalId !== signal.signalId)
      .slice(0, 300);
    return { now, transactions, pastCases };
  }

  private pump() {
    while (this.inFlight < CONCURRENCY && this.queue.length) {
      const signal = this.queue.shift()!;
      this.inFlight += 1;
      const body: InvestigateRequestBody = { seed: this.seed, mode: this.mode, signal, snapshot: this.snapshotFor(signal) };
      this.investigator(body)
        .then((result) => this.finish(signal.signalId, { status: "done", result }))
        .catch((err: unknown) => this.finish(signal.signalId, { status: "error", error: err instanceof Error ? err.message : String(err) }))
        .finally(() => {
          this.inFlight -= 1;
          this.pump();
          if (!this.queue.length && !this.inFlight) {
            const waiters = this.idleWaiters.splice(0);
            for (const w of waiters) w();
          }
          this.emit();
        });
    }
  }

  private finish(signalId: string, patch: Partial<CaseRecord>) {
    const c = this.cases.find((x) => x.signal.signalId === signalId);
    if (!c) return;
    Object.assign(c, patch);
    if (patch.result) this.latencies.push(patch.result.latencyMs);
    this.cases = [...this.cases];
  }

  // ------------------------------------------------------------------ state

  private buildState(): EngineState {
    const done = this.cases.filter((c) => c.status === "done" && c.result);
    const actions: Record<Action, number> = { ALLOW: 0, VERIFY: 0, BLOCK_QR: 0 };
    for (const c of done) actions[c.result!.verdict.action] += 1;
    const recentLat = this.latencies.slice(-20);
    const pastCases = this.cases.map(toPastCase).filter((c): c is PastCase => c !== null);
    const d = this.detector.stats;
    return {
      now: this.sim.now,
      running: this.timer !== null,
      speed: this.speed,
      mode: this.mode,
      aiAvailable: this.aiAvailable,
      model: this.model,
      feed: [...this.feed],
      cases: [...this.cases],
      memory: foldRiskMemory(pastCases).sort((a, b) => b.maxRisk - a.maxRisk),
      stats: {
        transactions: d.transactions,
        flaggedTransactions: d.flaggedTransactions,
        signals: d.signals,
        suppressed: d.suppressed,
        openWindows: d.openWindows,
        queued: this.queue.length,
        investigating: this.inFlight,
        investigated: done.length,
        avgLatencyMs: recentLat.length ? Math.round(recentLat.reduce((a, b) => a + b, 0) / recentLat.length) : 0,
        actions,
        alerts: done.filter((c) => c.result!.alert).length,
        confirmed: this.cases.filter((c) => c.ruling?.decision === "CONFIRMED").length,
        dismissed: this.cases.filter((c) => c.ruling?.decision === "DISMISSED").length,
      },
      stations: Object.fromEntries(Object.entries(this.stations).map(([k, v]) => [k, { ...v }])),
      travel: [...this.travel],
      planted: [...this.planted],
    };
  }
}
