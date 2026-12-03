"use client";

// The FuelWarden control room. One stream processor (Engine) runs in the
// browser per mount; every panel reads its state through useSyncExternalStore.

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Engine } from "@/lib/fw/engine.ts";
import type { CaseRecord, Decision, InvestigationMode } from "@/lib/fw/types.ts";
import { CLASS_LABEL, DAILY_LIMIT_L, type ScenarioKind } from "@/lib/fw/world.ts";
import { CASE_PAGE, isAwaiting, type CaseFilter } from "@/lib/ui/format.ts";
import { CasesPanel } from "./CasesPanel";
import { CorridorMap } from "./CorridorMap";
import { FlowStrip } from "./FlowStrip";
import { Header } from "./Header";
import { InfoIcon } from "./icons";
import { LiveFeed } from "./LiveFeed";
import { RiskMemory } from "./RiskMemory";
import { TryIt } from "./TryIt";

async function loadAiStatus(engine: Engine) {
  try {
    const res = await fetch("/api/status", { cache: "no-store" });
    if (!res.ok) return;
    const body = (await res.json()) as { ai?: unknown; model?: unknown };
    engine.setAiStatus(body.ai === true, typeof body.model === "string" ? body.model : undefined);
  } catch {
    // No status endpoint: the offline analyst keeps working.
  }
}

export default function Dashboard() {
  const [engine] = useState(() => new Engine());
  const state = useSyncExternalStore(engine.subscribe, engine.getState, engine.getState);

  // Strict Mode runs effects twice in development: warm up and ask for the AI
  // status once per engine, but play/pause on every (re)mount.
  const started = useRef(false);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      void loadAiStatus(engine);
      engine.warmUp(3);
    }
    engine.play();
    return () => engine.pause();
  }, [engine]);

  const [filter, setFilter] = useState<CaseFilter>("all");
  const [visible, setVisible] = useState(CASE_PAGE);
  const [focus, setFocus] = useState<{ signalId: string; n: number } | null>(null);

  const onToggleRun = useCallback(() => (engine.getState().running ? engine.pause() : engine.play()), [engine]);
  const onSpeed = useCallback((s: number) => engine.setSpeed(s), [engine]);
  const onMode = useCallback((m: InvestigationMode) => engine.setMode(m), [engine]);
  const onPlant = useCallback((k: ScenarioKind) => engine.plant(k), [engine]);
  const onRule = useCallback((id: string, d: Decision, note: string) => engine.rule(id, d, note), [engine]);
  const onFilter = useCallback((f: CaseFilter) => {
    setFilter(f);
    setVisible(CASE_PAGE);
  }, []);
  const onMore = useCallback(() => setVisible((v) => v + CASE_PAGE), []);

  /** Jump to a case card: clear the filter, page far enough, then scroll. */
  const onShowCase = useCallback(
    (signalId: string) => {
      const index = engine.getState().cases.findIndex((c) => c.signal.signalId === signalId);
      if (index < 0) return;
      setFilter("all");
      setVisible((v) => Math.max(v, Math.ceil((index + 1) / CASE_PAGE) * CASE_PAGE));
      setFocus((f) => ({ signalId, n: (f?.n ?? 0) + 1 }));
    },
    [engine],
  );

  useEffect(() => {
    if (!focus) return;
    const el = document.getElementById(`case-${focus.signalId}`);
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    el.focus({ preventScroll: true });
  }, [focus]);

  const { caseByOwner, closedAt, awaiting } = useMemo(() => {
    const byOwner = new Map<string, CaseRecord>();
    const closed = new Map<string, number>();
    let waiting = 0;
    for (const c of state.cases) {
      if (!byOwner.has(c.signal.ownerId)) byOwner.set(c.signal.ownerId, c);
      closed.set(c.signal.signalId, c.signal.closedAt);
      if (isAwaiting(c)) waiting += 1;
    }
    return { caseByOwner: byOwner, closedAt: closed, awaiting: waiting };
  }, [state.cases]);

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#cases"
        className="sr-only z-50 rounded-lg bg-fuel-500 px-3 py-2 text-sm font-semibold text-[#140b02] focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Lewati ke kasus
      </a>

      <Header
        now={state.now}
        running={state.running}
        speed={state.speed}
        mode={state.mode}
        aiAvailable={state.aiAvailable}
        model={state.model}
        onToggleRun={onToggleRun}
        onSpeed={onSpeed}
        onMode={onMode}
      />

      <div className="border-b border-line bg-amber-400/[0.035]">
        <p className="mx-auto flex max-w-[1600px] items-start gap-2 px-4 py-2 text-xs leading-relaxed text-muted sm:px-6 xl:px-8">
          <InfoIcon className="mt-px size-4 shrink-0 text-amber-300/80" />
          <span>
            <strong className="font-semibold text-amber-200/90">Simulasi:</strong> semua SPBU, kendaraan, orang dan perusahaan
            fiktif; kota dan jalan nyata. Agen hanya merekomendasikan — keputusan tetap di tangan petugas.
          </span>
        </p>
      </div>

      <main className="mx-auto w-full max-w-[1600px] flex-1 space-y-5 px-4 pb-12 pt-5 sm:px-6 xl:px-8">
        <FlowStrip stats={state.stats} awaiting={awaiting} mode={state.mode} model={state.model} />

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12 xl:items-start xl:gap-5">
          {/* Below xl the two column wrappers dissolve (display: contents) so
              the panels can be reordered: try-it, cases, map, feed. */}
          <div className="contents xl:sticky xl:top-[5.75rem] xl:col-span-5 xl:flex xl:max-h-[calc(100dvh-7rem)] xl:flex-col xl:gap-5 xl:self-start">
            <CorridorMap stations={state.stations} travel={state.travel} now={state.now} className="order-3 xl:order-none xl:shrink-0" />
            <LiveFeed feed={state.feed} className="order-4 xl:order-none xl:min-h-[16rem] xl:flex-1" />
          </div>
          <div className="contents xl:col-span-7 xl:flex xl:flex-col xl:gap-5">
            <TryIt
              planted={state.planted}
              caseByOwner={caseByOwner}
              onPlant={onPlant}
              onShowCase={onShowCase}
              className="order-1 xl:order-none"
            />
            <CasesPanel
              cases={state.cases}
              filter={filter}
              onFilter={onFilter}
              visible={visible}
              onMore={onMore}
              onRule={onRule}
              className="order-2 xl:order-none"
            />
          </div>
        </div>

        <RiskMemory memory={state.memory} closedAt={closedAt} onShowCase={onShowCase} />
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-5 text-xs text-faint sm:px-6 xl:px-8">
          <p>
            Batas demo per QR per hari: {CLASS_LABEL.PRIVATE_CAR} {DAILY_LIMIT_L.PRIVATE_CAR} L · {CLASS_LABEL.PUBLIC_TRANSPORT}{" "}
            {DAILY_LIMIT_L.PUBLIC_TRANSPORT} L · {CLASS_LABEL.TRUCK} {DAILY_LIMIT_L.TRUCK} L · nelayan sesuai kuota surat
            rekomendasi. Nilai demo, bukan aturan resmi.
          </p>
          <p>FuelWarden · simulasi koridor Dumai–Pekanbaru–Pangkalan Kerinci</p>
        </div>
      </footer>
    </div>
  );
}
