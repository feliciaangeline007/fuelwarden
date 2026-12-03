// The transaction stream: every subsidised-diesel sale at the corridor's pumps.
// Background traffic is honest (with realistic noise such as camera misreads);
// scenarios planted from the dashboard add scripted sales on top.

import type { Transaction, Vehicle, VehicleClass } from "./types.ts";
import { DAILY_LIMIT_L, ROADS, STATIONS, type Registry, type ScenarioKind } from "./world.ts";
import { DAY, HOUR, MINUTE, between, distanceKm, hashSeed, pick, rng, round, wibHour } from "./util.ts";

/** Kamis, 3 Desember 2026, 05.00 WIB. */
export const SIM_START = Date.UTC(2026, 11, 2, 22, 0);
export const STEP_MS = 5 * MINUTE;

const MEAN_INTERVAL_H: Record<VehicleClass, number> = {
  PRIVATE_CAR: 40,
  PUBLIC_TRANSPORT: 20,
  TRUCK: 22,
  BOAT: 36,
};

const ALPR_MISREAD_RATE = 0.012;

interface Scripted {
  ts: number;
  stationId: string;
  operator: "A" | "B" | "C";
  qrId: string;
  volumeL: number;
  plateRead?: string;
  plateConfidence?: number;
  jerrycan?: boolean;
}

export interface Planted {
  kind: ScenarioKind;
  n: number;
  ownerId: string;
  ownerName: string;
}

function neighbours(stationId: string): string[] {
  return ROADS.flatMap(([a, b]) => (a === stationId ? [b] : b === stationId ? [a] : []));
}

/** Swap one digit, the way a camera misreads a dirty plate. */
function misread(r: () => number, plate: string): string {
  const chars = plate.split("");
  const digits = chars.map((c, i) => (/\d/.test(c) ? i : -1)).filter((i) => i >= 0);
  const i = pick(r, digits);
  const swaps: Record<string, string> = { "0": "8", "1": "7", "3": "8", "5": "6", "6": "8", "8": "3", "2": "7", "4": "1", "7": "1", "9": "8" };
  chars[i] = swaps[chars[i]] ?? "8";
  return chars.join("");
}

export class Simulator {
  readonly registry: Registry;
  now: number;
  private r: () => number;
  private next = new Map<string, number>();
  private last = new Map<string, { stationId: string; ts: number }>();
  private recent = new Map<string, { ts: number; volumeL: number }[]>();
  private scripted: Scripted[] = [];
  private planted = new Map<ScenarioKind, number>();
  private seq = 0;

  constructor(registry: Registry, startTs = SIM_START) {
    this.registry = registry;
    this.now = startTs;
    this.r = rng(hashSeed(registry.seed, "stream"));
    for (const v of registry.background.vehicles) {
      const mean = this.meanIntervalH(v);
      this.next.set(v.qrId, startTs + this.r() * mean * HOUR);
    }
  }

  private meanIntervalH(v: Vehicle): number {
    if (v.qrId === this.registry.background.quirks.modifiedTank) return 26;
    if (v.ownerId === "O-0900") return 18;
    return MEAN_INTERVAL_H[v.vclass];
  }

  /** Advance the clock one step and return the sales that happened in it. */
  step(stepMs = STEP_MS): Transaction[] {
    const from = this.now;
    this.now += stepMs;
    const out: Transaction[] = [];

    for (const v of this.registry.background.vehicles) {
      let due = this.next.get(v.qrId)!;
      if (due > this.now) continue;
      const hour = wibHour(due);
      if ((hour >= 22 || hour < 5) && this.r() < 0.8) {
        this.next.set(v.qrId, due + between(this.r, 2, 6) * HOUR);
        continue;
      }
      due = Math.max(due, from + 1);
      if (this.quotaLeft(v, due) < 10) {
        this.next.set(v.qrId, due + between(this.r, 4, 8) * HOUR);
        continue;
      }
      out.push(this.background(v, due));
      this.next.set(v.qrId, due + this.meanIntervalH(v) * between(this.r, 0.7, 1.3) * HOUR);
    }

    while (this.scripted.length && this.scripted[0].ts <= this.now) {
      const s = this.scripted.shift()!;
      const v = this.registry.vehicle(s.qrId)!;
      out.push(this.emit({
        ts: s.ts,
        stationId: s.stationId,
        operatorId: `${s.stationId}/${s.operator}`,
        qrId: s.qrId,
        plateRead: s.jerrycan ? "—" : s.plateRead ?? v.plate,
        plateConfidence: s.jerrycan ? 0 : s.plateConfidence ?? round(between(this.r, 0.9, 0.99), 2),
        volumeL: s.volumeL,
        jerrycan: !!s.jerrycan,
        letterId: s.jerrycan ? this.registry.letterFor(s.qrId)?.id : undefined,
      }));
    }

    return out.sort((a, b) => a.ts - b.ts);
  }

  private emit(tx: Omit<Transaction, "txId">): Transaction {
    this.seq += 1;
    const t = { txId: `TX-${String(this.seq).padStart(6, "0")}`, ...tx };
    this.last.set(t.qrId, { stationId: t.stationId, ts: t.ts });
    const recent = (this.recent.get(t.qrId) ?? []).filter((p) => t.ts - p.ts < DAY);
    recent.push({ ts: t.ts, volumeL: t.volumeL });
    this.recent.set(t.qrId, recent);
    return t;
  }

  private quotaLeft(v: Vehicle, ts: number): number {
    const quota = v.vclass === "BOAT" ? this.registry.letterFor(v.qrId)?.dailyQuotaL ?? 0 : DAILY_LIMIT_L[v.vclass];
    const used = (this.recent.get(v.qrId) ?? []).filter((p) => ts - p.ts < DAY).reduce((a, p) => a + p.volumeL, 0);
    return quota - used;
  }

  private background(v: Vehicle, ts: number): Transaction {
    const r = this.r;
    const prev = this.last.get(v.qrId);
    let stationId = v.homeStationId;
    const roam = v.vclass === "TRUCK" ? 0.45 : v.vclass === "BOAT" ? 0 : 0.15;
    if (r() < roam) {
      const options = neighbours(prev?.stationId ?? v.homeStationId);
      if (options.length) stationId = pick(r, options);
    }
    if (prev) {
      // Honest vehicles never teleport: stay put if the trip would be too fast.
      const km = distanceKm(this.registry.station(prev.stationId)!, this.registry.station(stationId)!);
      const hours = (ts - prev.ts) / HOUR;
      if (km > 0 && km / hours > 70) stationId = prev.stationId;
    }

    const letter = this.registry.letterFor(v.qrId);
    const quirks = this.registry.background.quirks;
    let volumeL: number;
    if (v.vclass === "BOAT") volumeL = between(r, 90, 140);
    else if (v.qrId === quirks.modifiedTank) volumeL = between(r, 57, 60);
    else if (v.qrId === quirks.auxTank) volumeL = between(r, 120, 165);
    else volumeL = v.tankL * between(r, 0.45, 0.9);
    // The pump enforces each QR's daily quota, so honest sales never exceed it.
    const quota = v.vclass === "BOAT" ? letter?.dailyQuotaL ?? 0 : DAILY_LIMIT_L[v.vclass];
    const used = (this.recent.get(v.qrId) ?? []).filter((p) => ts - p.ts < DAY).reduce((a, p) => a + p.volumeL, 0);
    volumeL = round(Math.max(5, Math.min(volumeL, quota - used)), 1);

    const jerrycan = v.vclass === "BOAT";
    let plateRead = v.plate;
    let plateConfidence = round(between(r, 0.88, 0.99), 2);
    if (jerrycan) {
      plateRead = "—";
      plateConfidence = 0;
    } else if (r() < ALPR_MISREAD_RATE) {
      plateRead = misread(r, v.plate);
      plateConfidence = round(between(r, 0.45, 0.68), 2);
    }

    const station = STATIONS.find((s) => s.id === stationId)!;
    return this.emit({
      ts, stationId, operatorId: pick(r, station.operators), qrId: v.qrId,
      plateRead, plateConfidence, volumeL, jerrycan, letterId: jerrycan ? letter?.id : undefined,
    });
  }

  /** Schedule a scenario starting a few minutes from now. */
  plant(kind: ScenarioKind): Planted {
    const n = (this.planted.get(kind) ?? 0) + 1;
    this.planted.set(kind, n);
    const cast = this.registry.cast(kind, n);
    const t0 = this.now + 5 * MINUTE;
    const at = (min: number) => t0 + min * MINUTE;
    const q = cast.vehicles.map((v) => v.qrId);
    const r = rng(hashSeed(this.registry.seed, "plant", kind, n));
    const conf = () => round(between(r, 0.93, 0.99), 2);
    let script: Scripted[] = [];

    if (kind === "RING") {
      const plateOf1 = cast.vehicles[0].plate;
      script = [
        { ts: at(0), stationId: "DRI-01", operator: "C", qrId: q[0], volumeL: 92.4 },
        { ts: at(18), stationId: "DRI-01", operator: "C", qrId: q[1], volumeL: 88.0 },
        // The same pickup comes back under a second QR code; the camera sees through it.
        { ts: at(31), stationId: "DRI-01", operator: "C", qrId: q[2], volumeL: 90.5, plateRead: plateOf1, plateConfidence: conf() },
        { ts: at(47), stationId: "KDS-01", operator: "B", qrId: q[0], volumeL: 60.0 },
        { ts: at(55), stationId: "PKU-01", operator: "A", qrId: q[3], volumeL: 85.2 },
        // A copy of QR 4 is scanned in Dumai, 130 km away, 15 minutes later.
        { ts: at(70), stationId: "DMI-01", operator: "B", qrId: q[3], volumeL: 80.0, plateRead: cast.vehicles[1].plate, plateConfidence: conf() },
      ];
    } else if (kind === "CLONE") {
      const foreign = `BM ${8000 + Math.floor(r() * 1999)} ${pick(r, ["ZQ", "XR", "VK"])}`;
      script = [
        { ts: at(0), stationId: "PKC-01", operator: "A", qrId: q[0], volumeL: 84.6 },
        { ts: at(24), stationId: "DRI-01", operator: "B", qrId: q[0], volumeL: 130.0, plateRead: foreign, plateConfidence: conf() },
        { ts: at(65), stationId: "DMI-01", operator: "A", qrId: q[0], volumeL: 118.5, plateRead: foreign, plateConfidence: conf() },
      ];
    } else if (kind === "FISHER") {
      script = [{ ts: at(0), stationId: "DMI-01", operator: "A", qrId: q[0], volumeL: 120.0, jerrycan: true }];
    } else {
      const stations = ["PKU-01", "PKU-02", "MNS-01", "PKU-01", "PKU-02"];
      script = [0, 1, 2, 3, 4].map((i) => ({
        ts: at(i * 17),
        stationId: stations[i],
        operator: pick(r, ["A", "B", "C"] as const),
        qrId: q[i],
        volumeL: round(between(r, 155, 192), 1),
      }));
    }

    this.scripted.push(...script);
    this.scripted.sort((a, b) => a.ts - b.ts);
    return { kind, n, ownerId: cast.owner.id, ownerName: cast.owner.name };
  }
}
