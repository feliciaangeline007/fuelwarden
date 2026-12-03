import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Detector, FLAG_LABEL, RULES } from "../detector.ts";
import { FLAGS, type Flag, type Transaction, type Vehicle } from "../types.ts";
import { DAY, HOUR, MINUTE, distanceKm, round } from "../util.ts";
import { Registry } from "../world.ts";
import { T0, plainVehicle, sale } from "./helpers.ts";

const registry = new Registry();
/** Tank 80 L, so a fill can break the 60 L car quota without overflowing the tank. */
const car = plainVehicle(registry, "PRIVATE_CAR", 80);
/** Tank 100 L, quota 200 L: room to overflow the tank without breaking the quota. */
const truck = plainVehicle(registry, "TRUCK", 100);
const boat = registry.vehiclesOf("O-0951")[0];
const fleet = registry.vehiclesOf("O-0900");
const auxTruck = registry.vehicle(registry.background.quirks.auxTank);

/** Feed sales to a fresh detector and return the flags raised by each. */
function flagsOf(...txs: Transaction[]): Flag[][] {
  const det = new Detector(registry);
  return txs.map((t) => det.ingest(t).hits.map((h) => h.flag));
}

/** Feed sales and return the hits of the last one. */
function lastHits(...txs: Transaction[]) {
  const det = new Detector(registry);
  let hits: ReturnType<Detector["ingest"]>["hits"] = [];
  for (const t of txs) hits = det.ingest(t).hits;
  return hits;
}

const detailOf = (flag: Flag, ...txs: Transaction[]) => {
  const h = lastHits(...txs).find((x) => x.flag === flag);
  assert.ok(h, `${flag} did not fire`);
  return h.detail;
};

const station = (id: string) => {
  const s = registry.station(id);
  assert.ok(s, id);
  return s;
};

test("the seven rules have Indonesian labels", () => {
  assert.equal(FLAGS.length, 7);
  for (const f of FLAGS) assert.ok(FLAG_LABEL[f].length > 0, f);
});

describe("QUOTA_BREACH", () => {
  test("fires on a single fill above the daily limit", () => {
    const flags = flagsOf(sale(car, T0, car.homeStationId, 65))[0];
    assert.ok(flags.includes("QUOTA_BREACH"));
    assert.ok(!flags.includes("TANK_OVERFILL"), "65 L still fits an 80 L tank");
    assert.equal(detailOf("QUOTA_BREACH", sale(car, T0, car.homeStationId, 65)), "65 L dalam 24 jam; batas 60 L");
  });

  test("adds up every fill of the last 24 hours", () => {
    const txs = [sale(car, T0, car.homeStationId, 30), sale(car, T0 + 5 * HOUR, car.homeStationId, 31)];
    assert.ok(flagsOf(...txs)[1].includes("QUOTA_BREACH"));
    assert.equal(detailOf("QUOTA_BREACH", ...txs), "61 L dalam 24 jam; batas 60 L");
  });

  test("stays quiet up to the limit and once the earlier fill is 24 hours old", () => {
    const atLimit = flagsOf(sale(car, T0, car.homeStationId, 30), sale(car, T0 + 5 * HOUR, car.homeStationId, 30));
    assert.ok(!atLimit[1].includes("QUOTA_BREACH"), "exactly the limit is allowed");
    const nextDay = flagsOf(sale(car, T0, car.homeStationId, 50), sale(car, T0 + DAY, car.homeStationId, 50));
    assert.ok(!nextDay[1].includes("QUOTA_BREACH"), "a fill exactly 24 hours earlier no longer counts");
    const sameDay = flagsOf(sale(car, T0, car.homeStationId, 50), sale(car, T0 + DAY - MINUTE, car.homeStationId, 50));
    assert.ok(sameDay[1].includes("QUOTA_BREACH"));
  });

  test("jerry cans are held to the recommendation letter's quota", () => {
    const over = [sale(boat, T0, "DMI-01", 100, { jerrycan: true, plateRead: "—", plateConfidence: 0 }),
      sale(boat, T0 + 6 * HOUR, "DMI-01", 60, { jerrycan: true, plateRead: "—", plateConfidence: 0 })];
    assert.ok(flagsOf(...over)[1].includes("QUOTA_BREACH"));
    assert.equal(detailOf("QUOTA_BREACH", ...over), "160 L dalam 24 jam; batas 150 L");
    const within = [sale(boat, T0, "DMI-01", 100, { jerrycan: true, plateRead: "—", plateConfidence: 0 }),
      sale(boat, T0 + 6 * HOUR, "DMI-01", 50, { jerrycan: true, plateRead: "—", plateConfidence: 0 })];
    assert.ok(!flagsOf(...within)[1].includes("QUOTA_BREACH"));
  });
});

describe("TANK_OVERFILL", () => {
  test("fires above the registered tank plus 5% tolerance", () => {
    assert.ok(flagsOf(sale(truck, T0, truck.homeStationId, 106))[0].includes("TANK_OVERFILL"));
    assert.equal(detailOf("TANK_OVERFILL", sale(truck, T0, truck.homeStationId, 106)), "106 L masuk tangki terdaftar 100 L");
  });

  test("stays quiet within the tolerance and for jerry cans", () => {
    assert.ok(!flagsOf(sale(truck, T0, truck.homeStationId, 105))[0].includes("TANK_OVERFILL"));
    const jerry = flagsOf(sale(truck, T0, truck.homeStationId, 300, { jerrycan: true, plateRead: "—", plateConfidence: 0 }))[0];
    assert.ok(!jerry.includes("TANK_OVERFILL"));
  });

  test("over-triggers on an approved auxiliary tank on purpose (the investigator explains it)", () => {
    assert.ok(auxTruck && auxTruck.auxTankL);
    assert.ok(flagsOf(sale(auxTruck, T0, auxTruck.homeStationId, 150))[0].includes("TANK_OVERFILL"));
  });
});

describe("RAPID_REFILL", () => {
  test("fires when fills within three hours add up to more than a tank", () => {
    const txs = [sale(truck, T0, truck.homeStationId, 60), sale(truck, T0 + 2 * HOUR, truck.homeStationId, 50)];
    const flags = flagsOf(...txs);
    assert.ok(!flags[0].includes("RAPID_REFILL"), "the first fill has nothing to add up");
    assert.deepEqual(flags[1], ["RAPID_REFILL"], "each fill fits the tank and the quota");
    assert.equal(detailOf("RAPID_REFILL", ...txs), "110 L dalam 2 pengisian; terakhir 120 menit sebelumnya");
  });

  test("counts every fill in the window and the three-hour edge", () => {
    const three = [sale(truck, T0, truck.homeStationId, 40), sale(truck, T0 + HOUR, truck.homeStationId, 40),
      sale(truck, T0 + 90 * MINUTE, truck.homeStationId, 40)];
    assert.equal(detailOf("RAPID_REFILL", ...three), "120 L dalam 3 pengisian; terakhir 30 menit sebelumnya");
    const edge = [sale(truck, T0, truck.homeStationId, 60), sale(truck, T0 + RULES.rapidRefillMs, truck.homeStationId, 50)];
    assert.ok(flagsOf(...edge)[1].includes("RAPID_REFILL"));
  });

  test("stays quiet when the fills are spread out or fit one tank", () => {
    const later = [sale(truck, T0, truck.homeStationId, 60), sale(truck, T0 + 3 * HOUR + MINUTE, truck.homeStationId, 50)];
    assert.ok(!flagsOf(...later)[1].includes("RAPID_REFILL"));
    const fits = [sale(truck, T0, truck.homeStationId, 50), sale(truck, T0 + HOUR, truck.homeStationId, 50)];
    assert.ok(!flagsOf(...fits)[1].includes("RAPID_REFILL"));
  });
});

describe("IMPOSSIBLE_TRAVEL", () => {
  test("fires when one QR is scanned 130 km apart within 15 minutes, with a readable detail", () => {
    const txs = [sale(truck, T0, "PKU-01", 30), sale(truck, T0 + 15 * MINUTE, "DMI-01", 30)];
    assert.deepEqual(flagsOf(...txs)[1], ["IMPOSSIBLE_TRAVEL"]);
    const km = distanceKm(station("PKU-01"), station("DMI-01"));
    const detail = detailOf("IMPOSSIBLE_TRAVEL", ...txs);
    assert.equal(detail, `${station("PKU-01").town} → ${station("DMI-01").town}: ${round(km)} km dalam 15 menit (${round(km / 0.25)} km/jam)`);
    assert.equal(detail, "Pekanbaru (Soekarno-Hatta) → Dumai: 130 km dalam 15 menit (522 km/jam)");
  });

  test("uses the 110 km/h line between two cities", () => {
    // Dumai to Pekanbaru is ~130.5 km: 71 minutes is ~110.3 km/h, 72 minutes ~108.7 km/h.
    const fast = flagsOf(sale(truck, T0, "DMI-01", 30), sale(truck, T0 + 71 * MINUTE, "PKU-01", 30));
    assert.ok(fast[1].includes("IMPOSSIBLE_TRAVEL"));
    const ok = flagsOf(sale(truck, T0, "DMI-01", 30), sale(truck, T0 + 72 * MINUTE, "PKU-01", 30));
    assert.ok(!ok[1].includes("IMPOSSIBLE_TRAVEL"));
  });

  test("counts at least one minute between scans", () => {
    const detail = detailOf("IMPOSSIBLE_TRAVEL", sale(truck, T0, "PKU-01", 30), sale(truck, T0, "PKU-02", 30));
    const km = distanceKm(station("PKU-01"), station("PKU-02"));
    assert.equal(detail, `${station("PKU-01").town} → ${station("PKU-02").town}: ${round(km)} km dalam 1 menit (${round(km * 60)} km/jam)`);
  });

  test("stays quiet for plausible trips, the same station, or a different QR", () => {
    assert.ok(!flagsOf(sale(truck, T0, "PKU-01", 30), sale(truck, T0 + 30 * MINUTE, "PKU-02", 30))[1].includes("IMPOSSIBLE_TRAVEL"));
    assert.ok(!flagsOf(sale(truck, T0, "PKU-01", 30), sale(truck, T0 + MINUTE, "PKU-01", 30))[1].includes("IMPOSSIBLE_TRAVEL"));
    assert.ok(!flagsOf(sale(truck, T0, "PKU-01", 30), sale(car, T0 + 15 * MINUTE, "DMI-01", 30))[1].includes("IMPOSSIBLE_TRAVEL"));
  });
});

describe("PLATE_MISMATCH", () => {
  test("fires when the camera reads another plate", () => {
    const tx = sale(car, T0, car.homeStationId, 20, { plateRead: "BM 0000 ZQ", plateConfidence: 0.55 });
    assert.deepEqual(flagsOf(tx)[0], ["PLATE_MISMATCH"]);
    assert.equal(detailOf("PLATE_MISMATCH", tx), `CCTV membaca BM 0000 ZQ (yakin 55%), terdaftar ${car.plate}`);
  });

  test("stays quiet when the plate matches and for jerry cans", () => {
    assert.deepEqual(flagsOf(sale(car, T0, car.homeStationId, 20))[0], []);
    const jerry = sale(boat, T0, "DMI-01", 100, { jerrycan: true, plateRead: "—", plateConfidence: 0 });
    assert.ok(!flagsOf(jerry)[0].includes("PLATE_MISMATCH"));
  });
});

describe("MULTI_QR_OWNER", () => {
  const [f1, f2, f3, f4] = fleet;

  test("fires from the third QR of one owner within 24 hours", () => {
    const flags = flagsOf(
      sale(f1, T0, f1.homeStationId, 100),
      sale(f2, T0 + HOUR, f2.homeStationId, 100),
      sale(f3, T0 + 2 * HOUR, f3.homeStationId, 100),
      sale(f4, T0 + 3 * HOUR, f4.homeStationId, 100),
    );
    assert.deepEqual(flags.map((f) => f.includes("MULTI_QR_OWNER")), [false, false, true, true]);
    const detail = detailOf(
      "MULTI_QR_OWNER",
      sale(f1, T0, f1.homeStationId, 100),
      sale(f2, T0 + HOUR, f2.homeStationId, 100),
      sale(f3, T0 + 2 * HOUR, f3.homeStationId, 100),
      sale(f4, T0 + 3 * HOUR, f4.homeStationId, 100),
    );
    assert.equal(detail, "4 QR milik pemilik yang sama dipakai dalam 24 jam");
  });

  test("forgets QR codes last used more than 24 hours ago", () => {
    const flags = flagsOf(
      sale(f1, T0, f1.homeStationId, 100),
      sale(f2, T0 + 13 * HOUR, f2.homeStationId, 100),
      sale(f3, T0 + 25 * HOUR, f3.homeStationId, 100),
    );
    assert.ok(!flags[2].includes("MULTI_QR_OWNER"));
  });

  test("one QR used again and again is not several QR codes", () => {
    const flags = flagsOf(
      sale(f1, T0, f1.homeStationId, 50),
      sale(f1, T0 + 8 * HOUR, f1.homeStationId, 50),
      sale(f1, T0 + 16 * HOUR, f1.homeStationId, 50),
    );
    assert.ok(flags.every((f) => !f.includes("MULTI_QR_OWNER")));
  });
});

describe("JERRYCAN", () => {
  test("fires on every jerry-can sale and names the letter", () => {
    const tx = sale(boat, T0, "DMI-01", 100, { jerrycan: true, plateRead: "—", plateConfidence: 0 });
    assert.deepEqual(flagsOf(tx)[0], ["JERRYCAN"]);
    assert.equal(detailOf("JERRYCAN", tx), "100 L ke jeriken, surat SR-DMI-20261");
  });

  test("a jerry can on a QR without a letter has no quota at all", () => {
    const tx = sale(car, T0, car.homeStationId, 20, { jerrycan: true, plateRead: "—", plateConfidence: 0 });
    const flags = flagsOf(tx)[0];
    assert.ok(flags.includes("JERRYCAN") && flags.includes("QUOTA_BREACH"));
    assert.equal(detailOf("JERRYCAN", tx), "20 L ke jeriken tanpa surat rekomendasi");
  });

  test("stays quiet at the pump", () => {
    assert.ok(!flagsOf(sale(truck, T0, truck.homeStationId, 50))[0].includes("JERRYCAN"));
  });
});

describe("ingest", () => {
  test("every hit points at the sale that raised it", () => {
    const tx = sale(car, T0, car.homeStationId, 70, { plateRead: "BM 0000 ZQ", plateConfidence: 0.9 });
    const hits = lastHits(tx);
    assert.ok(hits.length >= 2);
    for (const h of hits) {
      assert.equal(h.qrId, car.qrId);
      assert.equal(h.txId, tx.txId);
    }
  });

  test("a QR code the registry does not know raises nothing but is counted", () => {
    const det = new Detector(registry);
    const ghost: Vehicle = { ...car, qrId: "QR-GHOST" };
    assert.deepEqual(det.ingest(sale(ghost, T0, "DMI-01", 500)).hits, []);
    assert.deepEqual(det.stats, { transactions: 1, flaggedTransactions: 0, signals: 0, suppressed: 0, openWindows: 0 });
  });
});

// ---------------------------------------------------------------- session windows

/** A background trader who owns one car and one 100 L truck. */
function findTrader() {
  const truckOf = registry.background.vehicles.find(
    (v) => v.vclass === "TRUCK" && v.tankL === 100 && registry.vehiclesOf(v.ownerId).length === 2,
  );
  assert.ok(truckOf, "a background owner with a car and a 100 L truck");
  const owner = registry.owner(truckOf.ownerId);
  const carOf = registry.vehiclesOf(truckOf.ownerId).find((v) => v.vclass === "PRIVATE_CAR");
  assert.ok(owner && carOf, "the trader owns a car too");
  return { owner, car: carOf, truck: truckOf };
}
const { owner: traderOwner, car: traderCar, truck: traderTruck } = findTrader();

const misread = (v: Vehicle, ts: number, volumeL = 10) =>
  sale(v, ts, v.homeStationId, volumeL, { plateRead: "BM 0000 ZQ", plateConfidence: 0.5 });

describe("session window", () => {
  test("closes only after an hour without a new flag and merges the owner's flags and QR codes", () => {
    const det = new Detector(registry);
    const first = misread(traderCar, T0, 20);
    const clean = sale(traderCar, T0 + 30 * MINUTE, traderCar.homeStationId, 10);
    // The trader's other QR, overfilling its 100 L tank.
    const second = sale(traderTruck, T0 + 50 * MINUTE, traderTruck.homeStationId, 110);

    assert.deepEqual(det.ingest(first).hits.map((h) => h.flag), ["PLATE_MISMATCH"]);
    assert.equal(det.stats.openWindows, 1);
    assert.deepEqual(det.ingest(clean).hits, []);
    assert.deepEqual(det.advance(T0 + 59 * MINUTE), [], "a clean sale does not close or extend the window");
    assert.deepEqual(det.ingest(second).hits.map((h) => h.flag), ["TANK_OVERFILL"]);
    assert.deepEqual(det.advance(T0 + 50 * MINUTE + RULES.sessionGapMs - MINUTE), [], "the second flag keeps it open");

    const [sig, ...rest] = det.advance(T0 + 50 * MINUTE + RULES.sessionGapMs);
    assert.ok(sig);
    assert.deepEqual(rest, []);
    assert.equal(sig.signalId, "SIG-0001");
    assert.equal(sig.ownerId, traderOwner.id);
    assert.equal(sig.ownerName, traderOwner.name);
    assert.deepEqual(sig.qrIds, [traderCar.qrId, traderTruck.qrId]);
    assert.deepEqual(sig.txIds, [first.txId, second.txId], "only flagged sales join the signal");
    assert.deepEqual(sig.flags, ["PLATE_MISMATCH", "TANK_OVERFILL"]);
    assert.deepEqual(sig.hits.map((h) => [h.flag, h.qrId]), [["PLATE_MISMATCH", traderCar.qrId], ["TANK_OVERFILL", traderTruck.qrId]]);
    assert.deepEqual(sig.stationIds, [...new Set([traderCar.homeStationId, traderTruck.homeStationId])]);
    assert.equal(sig.totalVolumeL, 130, "the flagged litres only");
    assert.equal(sig.windowStart, T0);
    assert.equal(sig.windowEnd, T0 + 50 * MINUTE);
    assert.equal(sig.closedAt, T0 + 110 * MINUTE);
    assert.match(sig.summary, new RegExp(`^Pemilik ${traderOwner.id} \\(`));
    assert.ok(sig.summary.includes("2 QR, 2 transaksi ditandai"), sig.summary);
    assert.ok(sig.summary.includes("dalam 50 menit"), sig.summary);
    assert.ok(sig.summary.includes("Bendera: PLATE_MISMATCH, TANK_OVERFILL."), sig.summary);
    assert.ok(sig.summary.includes(`[TANK_OVERFILL ${traderTruck.qrId}] 110 L masuk tangki terdaftar 100 L`), sig.summary);
    assert.deepEqual(det.stats, { transactions: 3, flaggedTransactions: 2, signals: 1, suppressed: 0, openWindows: 0 });
  });

  test("keeps one window per owner", () => {
    const det = new Detector(registry);
    det.ingest(misread(traderCar, T0));
    det.ingest(misread(car, T0 + 10 * MINUTE));
    assert.equal(det.stats.openWindows, 2);
    const signals = det.advance(T0 + 10 * MINUTE + HOUR);
    assert.deepEqual(signals.map((s) => s.ownerId).sort(), [car.ownerId, traderOwner.id].sort());
    assert.deepEqual(signals.map((s) => s.signalId).sort(), ["SIG-0001", "SIG-0002"]);
    assert.ok(signals.every((s) => s.qrIds.length === 1));
  });

  test("a flag after the window closed starts a new one", () => {
    const det = new Detector(registry);
    det.ingest(misread(traderCar, T0));
    assert.equal(det.advance(T0 + HOUR).length, 1);
    det.ingest(misread(traderCar, T0 + HOUR + MINUTE));
    assert.equal(det.stats.openWindows, 1);
  });
});

describe("owner cooldown", () => {
  test("suppresses a new signal for the same owner within 18 hours of the last one", () => {
    const det = new Detector(registry);
    det.ingest(misread(traderCar, T0));
    const [firstSignal] = det.advance(T0 + HOUR);
    assert.ok(firstSignal);
    const closed = firstSignal.closedAt;

    det.ingest(misread(traderCar, closed + 17 * HOUR));
    assert.deepEqual(det.advance(closed + 18 * HOUR), []);
    assert.equal(det.stats.suppressed, 1);
    assert.equal(det.stats.openWindows, 0, "the suppressed window is dropped, not kept open");

    det.ingest(misread(traderCar, closed + RULES.ownerCooldownMs));
    const again = det.advance(closed + RULES.ownerCooldownMs + HOUR);
    assert.equal(again.length, 1, "a window starting 18 hours after the last signal is reported");
    assert.equal(again[0].signalId, "SIG-0002");
    assert.deepEqual(det.stats, { transactions: 3, flaggedTransactions: 3, signals: 2, suppressed: 1, openWindows: 0 });
  });

  test("does not hold back other owners", () => {
    const det = new Detector(registry);
    det.ingest(misread(traderCar, T0));
    det.advance(T0 + HOUR);
    det.ingest(misread(traderCar, T0 + 2 * HOUR));
    det.ingest(misread(car, T0 + 2 * HOUR));
    const signals = det.advance(T0 + 3 * HOUR);
    assert.deepEqual(signals.map((s) => s.ownerId), [car.ownerId]);
    assert.equal(det.stats.suppressed, 1);
  });
});
