// Step 1 · Detect. Seven cheap, noisy red-flag rules run on every sale, joined
// with the vehicle registry. Flags are grouped per owner in a session window:
// the window closes after an hour with no new flag, and its signal goes to the
// investigating agent. The rules over-trigger on purpose; the agent separates
// real misuse from innocent explanations.

import type { Flag, FlagHit, Signal, Transaction } from "./types.ts";
import { DAILY_LIMIT_L, type Registry } from "./world.ts";
import { DAY, HOUR, MINUTE, distanceKm, litres, round } from "./util.ts";

export const RULES = {
  /** A single sale above the registered tank, with 5% tolerance. */
  tankTolerance: 1.05,
  /** Refills this close together that add up to more than a tank. */
  rapidRefillMs: 3 * HOUR,
  /** Faster than this between two stations means two vehicles share one QR code. */
  maxSpeedKmh: 110,
  minTravelKm: 5,
  /** One owner using this many QR codes within 24 hours. */
  multiQrMin: 3,
  /** A window closes after this long without a new flag. */
  sessionGapMs: HOUR,
  /** No new signal for the same owner within this time of the last one. */
  ownerCooldownMs: 18 * HOUR,
  historyMs: 2 * DAY,
};

export const FLAG_LABEL: Record<Flag, string> = {
  QUOTA_BREACH: "Melebihi kuota harian",
  TANK_OVERFILL: "Melebihi kapasitas tangki",
  RAPID_REFILL: "Isi ulang beruntun",
  IMPOSSIBLE_TRAVEL: "Perjalanan mustahil",
  PLATE_MISMATCH: "Plat CCTV tidak cocok",
  MULTI_QR_OWNER: "Banyak QR satu pemilik",
  JERRYCAN: "Pembelian jeriken",
};

export interface Ingested {
  tx: Transaction;
  hits: FlagHit[];
}

interface Window {
  ownerId: string;
  start: number;
  last: number;
  hits: FlagHit[];
  txIds: Set<string>;
  qrIds: Set<string>;
  stationIds: Set<string>;
  volume: Map<string, number>;
}

export interface DetectorStats {
  transactions: number;
  flaggedTransactions: number;
  signals: number;
  suppressed: number;
  openWindows: number;
}

export class Detector {
  readonly registry: Registry;
  private byQr = new Map<string, Transaction[]>();
  private ownerQrs = new Map<string, Map<string, number>>();
  private windows = new Map<string, Window>();
  private lastSignal = new Map<string, number>();
  private seq = 0;
  stats: DetectorStats = { transactions: 0, flaggedTransactions: 0, signals: 0, suppressed: 0, openWindows: 0 };

  constructor(registry: Registry) {
    this.registry = registry;
  }

  ingest(tx: Transaction): Ingested {
    this.stats.transactions += 1;
    const v = this.registry.vehicle(tx.qrId);
    if (!v) return { tx, hits: [] };

    const history = (this.byQr.get(tx.qrId) ?? []).filter((t) => tx.ts - t.ts <= RULES.historyMs);
    const hits: FlagHit[] = [];
    const hit = (flag: Flag, detail: string) => hits.push({ flag, qrId: tx.qrId, txId: tx.txId, detail });

    const letter = tx.jerrycan ? this.registry.letterFor(tx.qrId) : undefined;
    const limit = tx.jerrycan ? letter?.dailyQuotaL ?? 0 : DAILY_LIMIT_L[v.vclass];
    const day = history.filter((t) => tx.ts - t.ts < DAY).reduce((s, t) => s + t.volumeL, 0) + tx.volumeL;
    if (day > limit) hit("QUOTA_BREACH", `${litres(day)} dalam 24 jam; batas ${litres(limit)}`);

    if (!tx.jerrycan && v.tankL > 0 && tx.volumeL > v.tankL * RULES.tankTolerance) {
      hit("TANK_OVERFILL", `${litres(tx.volumeL)} masuk tangki terdaftar ${litres(v.tankL)}`);
    }

    if (!tx.jerrycan && v.tankL > 0) {
      const recent = history.filter((t) => tx.ts - t.ts <= RULES.rapidRefillMs);
      const sum = recent.reduce((s, t) => s + t.volumeL, 0) + tx.volumeL;
      if (recent.length && sum > v.tankL * RULES.tankTolerance) {
        const mins = Math.round((tx.ts - recent[recent.length - 1].ts) / MINUTE);
        hit("RAPID_REFILL", `${litres(sum)} dalam ${recent.length + 1} pengisian; terakhir ${mins} menit sebelumnya`);
      }
    }

    const prev = history[history.length - 1];
    if (prev && prev.stationId !== tx.stationId) {
      const a = this.registry.station(prev.stationId)!;
      const b = this.registry.station(tx.stationId)!;
      const km = distanceKm(a, b);
      const hours = Math.max((tx.ts - prev.ts) / HOUR, 1 / 60);
      const speed = km / hours;
      if (km >= RULES.minTravelKm && speed > RULES.maxSpeedKmh) {
        hit("IMPOSSIBLE_TRAVEL", `${a.town} → ${b.town}: ${round(km)} km dalam ${Math.round(hours * 60)} menit (${round(speed)} km/jam)`);
      }
    }

    if (!tx.jerrycan && tx.plateRead !== v.plate) {
      hit("PLATE_MISMATCH", `CCTV membaca ${tx.plateRead} (yakin ${Math.round(tx.plateConfidence * 100)}%), terdaftar ${v.plate}`);
    }

    const seen = this.ownerQrs.get(v.ownerId) ?? new Map<string, number>();
    seen.set(tx.qrId, tx.ts);
    for (const [qr, ts] of seen) if (tx.ts - ts > DAY) seen.delete(qr);
    this.ownerQrs.set(v.ownerId, seen);
    if (seen.size >= RULES.multiQrMin) hit("MULTI_QR_OWNER", `${seen.size} QR milik pemilik yang sama dipakai dalam 24 jam`);

    if (tx.jerrycan) {
      hit("JERRYCAN", letter ? `${litres(tx.volumeL)} ke jeriken, surat ${letter.id}` : `${litres(tx.volumeL)} ke jeriken tanpa surat rekomendasi`);
    }

    history.push(tx);
    this.byQr.set(tx.qrId, history);

    if (hits.length) {
      this.stats.flaggedTransactions += 1;
      const w = this.windows.get(v.ownerId) ?? {
        ownerId: v.ownerId, start: tx.ts, last: tx.ts, hits: [], txIds: new Set<string>(),
        qrIds: new Set<string>(), stationIds: new Set<string>(), volume: new Map<string, number>(),
      };
      w.last = tx.ts;
      w.hits.push(...hits);
      w.txIds.add(tx.txId);
      w.qrIds.add(tx.qrId);
      w.stationIds.add(tx.stationId);
      w.volume.set(tx.txId, tx.volumeL);
      this.windows.set(v.ownerId, w);
    }
    this.stats.openWindows = this.windows.size;
    return { tx, hits };
  }

  /** Close every window that has been quiet for the session gap. */
  advance(now: number): Signal[] {
    const out: Signal[] = [];
    for (const [ownerId, w] of this.windows) {
      if (now - w.last < RULES.sessionGapMs) continue;
      this.windows.delete(ownerId);
      const prev = this.lastSignal.get(ownerId);
      if (prev !== undefined && w.start - prev < RULES.ownerCooldownMs) {
        this.stats.suppressed += 1;
        continue;
      }
      this.lastSignal.set(ownerId, now);
      out.push(this.toSignal(w, now));
    }
    this.stats.signals += out.length;
    this.stats.openWindows = this.windows.size;
    return out;
  }

  private toSignal(w: Window, now: number): Signal {
    this.seq += 1;
    const owner = this.registry.owner(w.ownerId);
    const flags = [...new Set(w.hits.map((h) => h.flag))];
    const total = [...w.volume.values()].reduce((a, b) => a + b, 0);
    const stations = [...w.stationIds].map((id) => this.registry.station(id)?.town ?? id);
    const mins = Math.max(1, Math.round((w.last - w.start) / MINUTE));
    const summary =
      `Pemilik ${w.ownerId} (${owner?.name ?? "?"}): ${w.qrIds.size} QR, ${w.txIds.size} transaksi ditandai di ` +
      `${stations.join(", ")} dalam ${mins} menit, total ${litres(total)}. Bendera: ${flags.join(", ")}. ` +
      w.hits.map((h) => `[${h.flag} ${h.qrId}] ${h.detail}`).join("; ");
    return {
      signalId: `SIG-${String(this.seq).padStart(4, "0")}`,
      ownerId: w.ownerId,
      ownerName: owner?.name ?? w.ownerId,
      qrIds: [...w.qrIds],
      txIds: [...w.txIds],
      stationIds: [...w.stationIds],
      flags,
      hits: w.hits,
      totalVolumeL: round(total, 1),
      windowStart: w.start,
      windowEnd: w.last,
      closedAt: now,
      summary,
    };
  }
}
