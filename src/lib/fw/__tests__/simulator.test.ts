import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { Detector, RULES } from "../detector.ts";
import { SIM_START, STEP_MS, Simulator } from "../simulator.ts";
import type { Flag, Transaction } from "../types.ts";
import { DAY, HOUR, MINUTE, distanceKm } from "../util.ts";
import { DAILY_LIMIT_L, Registry, type ScenarioKind } from "../world.ts";
import { vehicleOf } from "./helpers.ts";

const HONEST_MAX_KMH = 70;

describe("honest background traffic over 2.5 simulated days", () => {
  const registry = new Registry();
  const sim = new Simulator(registry);
  const sales: Transaction[] = [];
  const steps: { from: number; to: number; out: Transaction[] }[] = [];

  before(() => {
    for (let i = 0; i < 60 * 12; i++) {
      const from = sim.now;
      const out = sim.step();
      steps.push({ from, to: sim.now, out });
      sales.push(...out);
    }
  });

  const byQr = () => {
    const m = new Map<string, Transaction[]>();
    for (const t of sales) m.set(t.qrId, [...(m.get(t.qrId) ?? []), t]);
    for (const list of m.values()) list.sort((a, b) => a.ts - b.ts);
    return m;
  };

  test("the clock starts at 05.00 WIB on 3 December 2026 and moves in five-minute steps", () => {
    assert.equal(SIM_START, Date.UTC(2026, 11, 2, 22, 0));
    assert.equal(STEP_MS, 5 * MINUTE);
    assert.equal(steps[0].from, SIM_START);
    assert.equal(sim.now, SIM_START + 60 * HOUR);
    assert.ok(sales.length > 200, `only ${sales.length} sales in 60 hours`);
  });

  test("each step returns its own sales, in time order", () => {
    for (const { from, to, out } of steps) {
      for (let i = 0; i < out.length; i++) {
        assert.ok(out[i].ts > from && out[i].ts <= to, `${out[i].txId} is outside its step`);
        if (i) assert.ok(out[i - 1].ts <= out[i].ts, "a step's sales are sorted by time");
      }
    }
    assert.equal(new Set(sales.map((t) => t.txId)).size, sales.length, "transaction IDs are unique");
  });

  test("every sale is at a known station, by one of its operators, for a registered QR", () => {
    for (const t of sales) {
      const st = registry.station(t.stationId);
      assert.ok(st, t.stationId);
      assert.ok(st.operators.includes(t.operatorId), `${t.operatorId} does not work at ${t.stationId}`);
      assert.ok(registry.vehicle(t.qrId), t.qrId);
      assert.ok(t.volumeL > 0);
    }
  });

  test("no QR ever buys more than its pump quota in any rolling 24 hours", () => {
    for (const [qrId, list] of byQr()) {
      const v = vehicleOf(registry, qrId);
      const quota = v.vclass === "BOAT" ? registry.letterFor(qrId)?.dailyQuotaL ?? 0 : DAILY_LIMIT_L[v.vclass];
      for (let i = 0; i < list.length; i++) {
        // Every half-open 24-hour window that ends at a sale.
        const used = list.filter((p, j) => j <= i && list[i].ts - p.ts < DAY).reduce((s, p) => s + p.volumeL, 0);
        assert.ok(used <= quota + 1e-6, `${qrId} bought ${used} L in 24 h against a ${quota} L quota`);
      }
    }
  });

  test(`honest vehicles never move between stations faster than ${HONEST_MAX_KMH} km/h`, () => {
    let legs = 0;
    for (const [qrId, list] of byQr()) {
      for (let i = 1; i < list.length; i++) {
        const a = registry.station(list[i - 1].stationId);
        const b = registry.station(list[i].stationId);
        assert.ok(a && b);
        const hours = (list[i].ts - list[i - 1].ts) / HOUR;
        assert.ok(hours > 0, `${qrId} bought twice at the same instant`);
        const kmh = distanceKm(a, b) / hours;
        assert.ok(kmh <= HONEST_MAX_KMH + 1e-9, `${qrId} drove ${a.town} → ${b.town} at ${kmh} km/h`);
        legs += 1;
      }
    }
    assert.ok(legs > 50, "enough repeat purchases to make the check meaningful");
  });

  test("fishing boats buy in jerry cans against their letter; everyone else at the pump", () => {
    let boats = 0;
    for (const t of sales) {
      const v = vehicleOf(registry, t.qrId);
      if (v.vclass === "BOAT") {
        boats += 1;
        assert.equal(t.jerrycan, true);
        assert.equal(t.plateRead, "—");
        assert.equal(t.plateConfidence, 0);
        assert.equal(t.letterId, registry.letterFor(t.qrId)?.id);
      } else {
        assert.equal(t.jerrycan, false);
        assert.equal(t.letterId, undefined);
      }
    }
    assert.ok(boats > 0, "the background fishermen bought fuel");
  });

  test("camera misreads are rare, low-confidence and one character off", () => {
    const pump = sales.filter((t) => !t.jerrycan);
    const misreads = pump.filter((t) => t.plateRead !== vehicleOf(registry, t.qrId).plate);
    assert.ok(misreads.length / pump.length < 0.05, `${misreads.length} of ${pump.length} reads are wrong`);
    for (const t of misreads) {
      const plate = vehicleOf(registry, t.qrId).plate;
      assert.equal(t.plateRead.length, plate.length);
      const diff = [...plate].filter((ch, i) => t.plateRead[i] !== ch).length;
      assert.equal(diff, 1, `${t.plateRead} vs ${plate}`);
      assert.ok(t.plateConfidence < 0.7, `misread at ${t.plateConfidence}`);
    }
    for (const t of pump.filter((x) => !misreads.includes(x))) assert.ok(t.plateConfidence >= 0.85);
  });

  test("honest traffic only trips the deliberately noisy rules", () => {
    const det = new Detector(registry);
    const counts: Partial<Record<Flag, number>> = {};
    const { modifiedTank, auxTank } = registry.background.quirks;
    for (const t of sales) {
      for (const h of det.ingest(t).hits) {
        counts[h.flag] = (counts[h.flag] ?? 0) + 1;
        if (h.flag === "TANK_OVERFILL") assert.ok([modifiedTank, auxTank].includes(h.qrId), `${h.qrId} overfilled`);
        if (h.flag === "MULTI_QR_OWNER") assert.ok(registry.vehiclesOf(vehicleOf(registry, h.qrId).ownerId).length >= RULES.multiQrMin);
      }
    }
    assert.equal(counts.QUOTA_BREACH, undefined, "the pump enforces the quota");
    assert.equal(counts.RAPID_REFILL, undefined);
    assert.equal(counts.IMPOSSIBLE_TRAVEL, undefined, "honest vehicles never teleport");
    assert.ok((counts.TANK_OVERFILL ?? 0) > 0, "the modified-tank pickup and the aux-tank truck show up");
    assert.ok((counts.JERRYCAN ?? 0) > 0);
    assert.ok((counts.MULTI_QR_OWNER ?? 0) > 0, "the background fleet shows up");
  });

  test("the stream is deterministic for a seed and changes with the seed", () => {
    const run = (seed: number) => {
      const s = new Simulator(new Registry(seed));
      const out: Transaction[] = [];
      for (let i = 0; i < 12 * 24; i++) out.push(...s.step());
      return out;
    };
    const again = run(registry.seed);
    assert.deepEqual(again, sales.slice(0, again.length));
    assert.equal(again.length, sales.filter((t) => t.ts <= SIM_START + DAY).length);
    assert.notDeepEqual(run(7).map((t) => t.qrId), again.map((t) => t.qrId));
  });
});

// ---------------------------------------------------------------- planted scenarios

interface Script {
  min: number;
  stationId: string;
  /** The pump operator, when the script fixes it. */
  op?: "A" | "B" | "C";
  /** Index into the cast's vehicles. */
  qr: number;
  volumeL?: number;
}

/** The scripted sales of each scenario, as offsets in minutes from five minutes after planting. */
const SCRIPTS: Record<ScenarioKind, Script[]> = {
  RING: [
    { min: 0, stationId: "DRI-01", op: "C", qr: 0, volumeL: 92.4 },
    { min: 18, stationId: "DRI-01", op: "C", qr: 1, volumeL: 88 },
    { min: 31, stationId: "DRI-01", op: "C", qr: 2, volumeL: 90.5 },
    { min: 47, stationId: "KDS-01", op: "B", qr: 0, volumeL: 60 },
    { min: 55, stationId: "PKU-01", op: "A", qr: 3, volumeL: 85.2 },
    { min: 70, stationId: "DMI-01", op: "B", qr: 3, volumeL: 80 },
  ],
  CLONE: [
    { min: 0, stationId: "PKC-01", op: "A", qr: 0, volumeL: 84.6 },
    { min: 24, stationId: "DRI-01", op: "B", qr: 0, volumeL: 130 },
    { min: 65, stationId: "DMI-01", op: "A", qr: 0, volumeL: 118.5 },
  ],
  FISHER: [{ min: 0, stationId: "DMI-01", op: "A", qr: 0, volumeL: 120 }],
  FLEET: [
    { min: 0, stationId: "PKU-01", qr: 0 },
    { min: 17, stationId: "PKU-02", qr: 1 },
    { min: 34, stationId: "MNS-01", qr: 2 },
    { min: 51, stationId: "PKU-01", qr: 3 },
    { min: 68, stationId: "PKU-02", qr: 4 },
  ],
};

function plantAndRun(kind: ScenarioKind, times = 1) {
  const registry = new Registry();
  const sim = new Simulator(registry);
  for (let i = 0; i < 24; i++) sim.step();
  const plantedAt = sim.now;
  const planted = Array.from({ length: times }, () => sim.plant(kind));
  const last = planted[planted.length - 1];
  const cast = registry.cast(kind, last.n);
  const qrs = new Set(cast.vehicles.map((v) => v.qrId));
  const sales: Transaction[] = [];
  for (let i = 0; i < 24; i++) {
    const from = sim.now;
    for (const t of sim.step()) {
      if (!qrs.has(t.qrId)) continue;
      assert.ok(t.ts > from && t.ts <= sim.now, "a scripted sale is emitted in the step that contains it");
      sales.push(t);
    }
  }
  return { registry, planted, last, cast, sales, t0: plantedAt + 5 * MINUTE };
}

describe("plant()", () => {
  for (const kind of Object.keys(SCRIPTS) as ScenarioKind[]) {
    test(`${kind} produces its scripted sales`, () => {
      const { registry, last, cast, sales, t0 } = plantAndRun(kind);
      assert.deepEqual(last, { kind, n: 1, ownerId: cast.owner.id, ownerName: cast.owner.name });
      const script = SCRIPTS[kind];
      assert.equal(sales.length, script.length, `${kind} sales`);
      sales.forEach((t, i) => {
        const s = script[i];
        assert.equal(t.ts, t0 + s.min * MINUTE, `sale ${i} time`);
        assert.equal(t.stationId, s.stationId, `sale ${i} station`);
        assert.equal(t.qrId, cast.vehicles[s.qr].qrId, `sale ${i} QR`);
        if (s.op) assert.equal(t.operatorId, `${s.stationId}/${s.op}`, `sale ${i} operator`);
        else assert.ok(registry.station(s.stationId)?.operators.includes(t.operatorId), `sale ${i} operator`);
        if (s.volumeL !== undefined) assert.equal(t.volumeL, s.volumeL, `sale ${i} volume`);
      });
    });
  }

  test("RING: one pickup, four QR codes, overfilled tanks, a borrowed plate and a QR in two cities", () => {
    const { registry, cast, sales } = plantAndRun("RING");
    const [v1, v2] = cast.vehicles;
    assert.equal(new Set(sales.map((t) => t.qrId)).size, 4);
    for (const t of sales) assert.ok(t.volumeL > vehicleOf(registry, t.qrId).tankL * RULES.tankTolerance, "every fill overflows a 47 L tank");
    assert.equal(sales[2].plateRead, v1.plate, "the camera sees QR 1's pickup on QR 3");
    assert.ok(sales[2].plateConfidence >= 0.9);
    assert.equal(sales[5].plateRead, v2.plate, "QR 4's copy is used by QR 2's pickup");
    for (const i of [0, 1, 3, 4]) assert.equal(sales[i].plateRead, vehicleOf(registry, sales[i].qrId).plate);
    const a = registry.station(sales[4].stationId);
    const b = registry.station(sales[5].stationId);
    assert.ok(a && b);
    const kmh = distanceKm(a, b) / ((sales[5].ts - sales[4].ts) / HOUR);
    assert.ok(kmh > RULES.maxSpeedKmh, `${kmh} km/h is not impossible`);
  });

  test("CLONE: a foreign, unregistered vehicle fills up on the truck's QR far away", () => {
    const { registry, cast, sales } = plantAndRun("CLONE");
    const truck = cast.vehicles[0];
    assert.equal(sales[0].plateRead, truck.plate, "the owner fills up at home first");
    const foreign = sales[1].plateRead;
    assert.notEqual(foreign, truck.plate);
    assert.equal(sales[2].plateRead, foreign, "the same clone strikes twice");
    assert.equal(registry.vehicleByPlate(foreign), undefined);
    assert.ok(sales[1].plateConfidence >= 0.85 && sales[2].plateConfidence >= 0.85, "the camera is sure");
    const a = registry.station("PKC-01");
    const b = registry.station("DRI-01");
    assert.ok(a && b);
    assert.ok(distanceKm(a, b) / ((sales[1].ts - sales[0].ts) / HOUR) > RULES.maxSpeedKmh);
  });

  test("FISHER: a jerry-can purchase against a valid letter", () => {
    const { sales } = plantAndRun("FISHER");
    assert.equal(sales[0].jerrycan, true);
    assert.equal(sales[0].plateRead, "—");
    assert.equal(sales[0].plateConfidence, 0);
    assert.equal(sales[0].letterId, "SR-DMI-N1");
  });

  test("FLEET: five different trucks, within tank and quota, plates read correctly", () => {
    const { registry, cast, sales } = plantAndRun("FLEET");
    assert.deepEqual(
      sales.map((t) => t.qrId),
      cast.vehicles.slice(0, 5).map((v) => v.qrId),
    );
    for (const t of sales) {
      const v = vehicleOf(registry, t.qrId);
      assert.ok(t.volumeL >= 155 && t.volumeL <= 192, `${t.volumeL} L`);
      assert.ok(t.volumeL <= v.tankL && t.volumeL <= DAILY_LIMIT_L.TRUCK);
      assert.equal(t.plateRead, v.plate);
    }
  });

  test("planting the same kind again brings in a new cast", () => {
    const { planted, sales } = plantAndRun("RING", 2);
    assert.deepEqual(
      planted.map((p) => [p.n, p.ownerId]),
      [[1, "O-RING-1"], [2, "O-RING-2"]],
    );
    assert.equal(sales.length, SCRIPTS.RING.length);
    assert.ok(sales.every((t) => t.qrId.startsWith("QR-R2-")));
  });

  test("a scenario starts five minutes after it is planted", () => {
    const registry = new Registry();
    const sim = new Simulator(registry);
    const plantedAt = sim.now;
    sim.plant("CLONE");
    assert.deepEqual(sim.step(4 * MINUTE).filter((t) => t.qrId === "QR-C1"), []);
    const first = sim.step(MINUTE).filter((t) => t.qrId === "QR-C1");
    assert.equal(first.length, 1);
    assert.equal(first[0].ts, plantedAt + 5 * MINUTE);
  });
});
