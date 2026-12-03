import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  ARCHIVE,
  investigateOwner,
  notifyEnforcement,
  ownerRiskMemory,
  searchPastCases,
  stationProfile,
  type PurchaseRow,
  type ToolContext,
} from "../tools.ts";
import { FLAGS, type Ruling, type Transaction } from "../types.ts";
import { HOUR, MINUTE, clock, dayClock, distanceKm, round } from "../util.ts";
import { Registry } from "../world.ts";
import { T0, pastCase, plainVehicle, sale, vehicleOf } from "./helpers.ts";

const registry = new Registry();
const ring = registry.cast("RING", 1).vehicles;
const clone = registry.cast("CLONE", 1).vehicles[0];
const otherCar = plainVehicle(registry, "PRIVATE_CAR", 80);
const NOW = T0 + 2 * HOUR;

const station = (id: string) => {
  const s = registry.station(id);
  assert.ok(s, id);
  return s;
};

// The ring's morning, as the stream would record it.
const r1 = sale(ring[0], T0, "DRI-01", 92.4, { operatorId: "DRI-01/C" });
const r2 = sale(ring[1], T0 + 18 * MINUTE, "DRI-01", 88, { operatorId: "DRI-01/C" });
const r3 = sale(ring[2], T0 + 31 * MINUTE, "DRI-01", 90.5, { operatorId: "DRI-01/C", plateRead: ring[0].plate });
const r4 = sale(ring[0], T0 + 47 * MINUTE, "KDS-01", 60, { operatorId: "KDS-01/B" });
const r5 = sale(ring[3], T0 + 55 * MINUTE, "PKU-01", 85.2);
const r6 = sale(ring[3], T0 + 70 * MINUTE, "DMI-01", 80, { operatorId: "DMI-01/B", plateRead: ring[1].plate, plateConfidence: 0.94 });
const rOld = sale(ring[0], NOW - 49 * HOUR, "DRI-01", 40);
// A cloned truck: once at home, then two foreign plates far away.
const c1 = sale(clone, T0, "PKC-01", 84.6);
const c2 = sale(clone, T0 + 10 * MINUTE, "PKC-01", 10);
const c3 = sale(clone, T0 + 34 * MINUTE, "DRI-01", 130, { plateRead: "BM 9999 ZQ" });
const c4 = sale(clone, T0 + 75 * MINUTE, "DMI-01", 118.5, { plateRead: otherCar.plate });
const stranger = sale(otherCar, T0 + 5 * MINUTE, "DRI-01", 40);

const ctx: ToolContext = {
  registry,
  snapshot: { now: NOW, transactions: [r6, r1, r2, r3, r4, r5, rOld, c1, c2, c3, c4, stranger], pastCases: [] },
};

function owner(ownerId: string) {
  const out = investigateOwner(ctx, ownerId);
  assert.ok(!("error" in out), `investigate_owner(${ownerId}) failed`);
  return out;
}

function rowFor(rows: PurchaseRow[], tx: Transaction): PurchaseRow {
  const row = rows.find((r) => r.tx_id === tx.txId);
  assert.ok(row, `no purchase row for ${tx.txId}`);
  return row;
}

describe("investigate_owner", () => {
  test("profiles the owner and every QR code they hold", () => {
    const out = owner("O-RING-1");
    assert.equal(out.owner.owner_id, "O-RING-1");
    assert.equal(out.owner.kind, "Perorangan");
    assert.equal(out.owner.registered_fleet, false);
    assert.equal(out.owner.qr_codes, 4);
    assert.deepEqual(out.vehicles.map((v) => v.qr_id), ring.map((v) => v.qrId));
    for (const v of out.vehicles) {
      assert.equal(v.tank_l, 47);
      assert.equal(v.daily_limit_l, 60);
      assert.equal(v.approved_aux_tank_l, 0);
      assert.equal(v.recommendation_letter, null);
    }
    assert.deepEqual(out.vehicles.map((v) => v.litres_last_24h), [152.4, 88, 90.5, 165.2]);
  });

  test("lists the last 48 hours of this owner's purchases in time order", () => {
    const rows = owner("O-RING-1").purchases_48h;
    assert.deepEqual(rows.map((r) => r.tx_id), [r1, r2, r3, r4, r5, r6].map((t) => t.txId));
    const first = rowFor(rows, r1);
    assert.equal(first.time, dayClock(r1.ts));
    assert.equal(first.town, "Duri");
    assert.equal(first.operator, "DRI-01/C");
    assert.equal(first.volume_l, 92.4);
    assert.equal(first.cctv_plate_matches, true);
    assert.equal(first.cctv_plate_registered_to, null);
    assert.equal(first.km_from_previous, null, "a QR's first purchase has no previous stop");
    assert.equal(first.minutes_from_previous, null);
    assert.equal(first.implied_speed_kmh, null);
  });

  test("works out distance, minutes and implied speed since the QR's previous purchase", () => {
    const rows = owner("O-RING-1").purchases_48h;
    const toKandis = rowFor(rows, r4);
    const km = round(distanceKm(station("DRI-01"), station("KDS-01")), 1);
    assert.equal(toKandis.km_from_previous, km);
    assert.equal(toKandis.minutes_from_previous, 47);
    assert.equal(toKandis.implied_speed_kmh, round(km / (47 / 60)));

    const toDumai = rowFor(rows, r6);
    assert.equal(toDumai.km_from_previous, round(distanceKm(station("PKU-01"), station("DMI-01")), 1));
    assert.equal(toDumai.minutes_from_previous, 15);
    assert.equal(toDumai.implied_speed_kmh, 522);

    const sameStation = rowFor(owner("O-CLN-1").purchases_48h, c2);
    assert.equal(sameStation.km_from_previous, 0);
    assert.equal(sameStation.implied_speed_kmh, 0);
  });

  test("says whose vehicle the camera saw", () => {
    const rows = owner("O-RING-1").purchases_48h;
    const swapped = rowFor(rows, r3);
    assert.equal(swapped.cctv_plate_matches, false);
    assert.equal(swapped.cctv_plate, ring[0].plate);
    assert.equal(swapped.cctv_plate_registered_to, "QR-R1-1 (pemilik O-RING-1, pemilik yang sama)");
    assert.equal(rowFor(rows, r6).cctv_plate_registered_to, "QR-R1-2 (pemilik O-RING-1, pemilik yang sama)");
    assert.equal(rowFor(rows, r6).cctv_confidence, 0.94);

    const cloneRows = owner("O-CLN-1").purchases_48h;
    assert.equal(rowFor(cloneRows, c3).cctv_plate_registered_to, "tidak terdaftar untuk solar subsidi");
    assert.equal(rowFor(cloneRows, c4).cctv_plate_registered_to, `${otherCar.qrId} (pemilik ${otherCar.ownerId})`);
  });

  test("leaves out other owners and purchases older than 48 hours", () => {
    const rows = owner("O-RING-1").purchases_48h;
    assert.ok(!rows.some((r) => r.tx_id === rOld.txId));
    assert.ok(!rows.some((r) => r.tx_id === stranger.txId || r.tx_id === c1.txId));
  });

  test("checks a fisherman's recommendation letter against the snapshot time", () => {
    const valid = owner("O-NLY-1").vehicles[0].recommendation_letter;
    assert.ok(valid);
    assert.equal(valid.letter_id, "SR-DMI-N1");
    assert.equal(valid.valid_now, true);
    assert.equal(valid.daily_quota_l, 150);
    const expired = owner("O-0952").vehicles[0].recommendation_letter;
    assert.ok(expired);
    assert.equal(expired.valid_now, false);
    assert.equal(owner("O-0952").vehicles[0].daily_limit_l, 150, "a boat's limit is its letter's quota");
  });

  test("reports an unknown owner instead of throwing", () => {
    const out = investigateOwner(ctx, "O-XYZ-9");
    assert.ok(out.error, "an error message instead of a profile");
    assert.match(String(out.error), /O-XYZ-9/);
    assert.equal(out.owner, undefined);
  });
});

describe("station_profile", () => {
  const aux = vehicleOf(registry, registry.background.quirks.auxTank);
  const s = {
    a: sale(ring[0], T0, "DRI-01", 92.4, { operatorId: "DRI-01/C" }),
    b: sale(ring[1], T0 + 18 * MINUTE, "DRI-01", 88, { operatorId: "DRI-01/C" }),
    c: sale(ring[2], T0 + 31 * MINUTE, "DRI-01", 90.5, { operatorId: "DRI-01/C" }),
    d: sale(ring[3], T0 + 40 * MINUTE, "DRI-01", 95, { operatorId: "DRI-01/C" }),
    auxOk: sale(aux, T0 + HOUR, "DRI-01", 150, { operatorId: "DRI-01/A" }),
    auxOver: sale(aux, T0 + 70 * MINUTE, "DRI-01", 215, { operatorId: "DRI-01/B" }),
    jerry: sale(otherCar, T0 + 80 * MINUTE, "DRI-01", 30, { operatorId: "DRI-01/B", jerrycan: true, plateRead: "—", plateConfidence: 0 }),
    night: sale(otherCar, NOW - 6 * HOUR, "DRI-01", 20, { operatorId: "DRI-01/A" }),
    stale: sale(ring[0], NOW - 25 * HOUR, "DRI-01", 92, { operatorId: "DRI-01/C" }),
    elsewhere: sale(ring[3], T0, "PKU-01", 85.2),
  };
  const profile = stationProfile(
    { registry, snapshot: { now: NOW, transactions: Object.values(s), pastCases: [] } },
    ["DRI-01", "XXX-99"],
  );

  const dri = () => {
    const st = profile.stations[0];
    assert.ok("operators" in st && st.operators, "DRI-01 has a profile");
    return st;
  };
  const op = (id: string) => {
    const o = dri().operators.find((x) => x.operator === id);
    assert.ok(o, id);
    return o;
  };

  test("counts the last 24 hours of sales per station and operator", () => {
    const st = dri();
    assert.equal(st.town, "Duri");
    assert.equal(st.sales_24h, 8, "the stale sale and the other station are left out");
    assert.equal(st.litres_24h, round(92.4 + 88 + 90.5 + 95 + 150 + 215 + 30 + 20));
    assert.equal(st.night_sales_share, 0.13, "one of eight sales was at 03.00 WIB");
    assert.deepEqual(st.operators.map((o) => o.operator), ["DRI-01/A", "DRI-01/B", "DRI-01/C"]);
    assert.equal(op("DRI-01/C").sales_24h, 4);
    assert.equal(op("DRI-01/A").sales_24h, 2);
    assert.equal(op("DRI-01/B").sales_24h, 2);
  });

  test("counts sales above tank capacity, allowing approved auxiliary tanks and skipping jerry cans", () => {
    assert.equal(op("DRI-01/C").sales_above_tank_capacity, 4);
    assert.deepEqual(op("DRI-01/C").above_capacity_examples, [s.b, s.c, s.d].map((t) => `${clock(t.ts)} ${t.qrId} ${t.volumeL} L`));
    assert.equal(op("DRI-01/A").sales_above_tank_capacity, 0, "150 L fits a 100 L tank plus a 100 L approved aux tank");
    assert.equal(op("DRI-01/B").sales_above_tank_capacity, 1, "215 L is too much even with the aux tank; the jerry can does not count");
  });

  test("reports an unknown station instead of throwing", () => {
    assert.deepEqual(profile.stations[1], { station: "XXX-99", error: "SPBU tidak dikenal" });
  });
});

describe("search_past_cases", () => {
  const dismissed: Ruling = { decision: "DISMISSED", note: "Surat asli", at: T0 };
  const confirmed: Ruling = { decision: "CONFIRMED", note: "", at: T0 };
  const past = [
    pastCase({ signalId: "SIG-0001", ownerId: "O-A", action: "ALLOW", closedAt: T0, flags: ["JERRYCAN"] }),
    pastCase({ signalId: "SIG-0002", ownerId: "O-B", action: "VERIFY", closedAt: T0 + HOUR, flags: ["JERRYCAN", "QUOTA_BREACH"], ruling: dismissed }),
    pastCase({ signalId: "SIG-0003", ownerId: "O-C", action: "VERIFY", closedAt: T0 + HOUR, flags: ["TANK_OVERFILL"] }),
    pastCase({ signalId: "SIG-0004", ownerId: "O-D", action: "BLOCK_QR", closedAt: T0 + HOUR, flags: ["JERRYCAN", "QUOTA_BREACH", "TANK_OVERFILL"] }),
    pastCase({ signalId: "SIG-0005", ownerId: "O-E", action: "ALLOW", closedAt: T0 + 2 * HOUR, flags: ["JERRYCAN"] }),
    pastCase({ signalId: "SIG-0006", ownerId: "O-F", action: "BLOCK_QR", closedAt: T0 + 2 * HOUR, flags: ["JERRYCAN"], ruling: confirmed }),
  ];
  const search = (flags: Parameters<typeof searchPastCases>[1], exclude?: string, pastCases = past) =>
    searchPastCases({ registry, snapshot: { now: NOW, transactions: [], pastCases } }, flags, exclude);

  test("returns at most three archive cases that share a flag, most similar first", () => {
    const out = search(["MULTI_QR_OWNER", "TANK_OVERFILL", "QUOTA_BREACH"]).archive_cases;
    assert.ok(out.length > 0 && out.length <= 3);
    assert.equal(out[0].case_id, "ARS-2025-014");
    assert.equal(out[0].similarity, 1);
    for (let i = 1; i < out.length; i++) assert.ok(out[i - 1].similarity >= out[i].similarity);
    assert.ok(out.every((c) => c.similarity > 0));
    assert.deepEqual(search(["JERRYCAN"]).archive_cases.map((c) => [c.case_id, c.similarity]), [["ARS-2025-047", 1], ["ARS-2025-052", 0.5]]);
  });

  test("keeps earlier FuelWarden cases with at least half the flags in common, ruled cases first", () => {
    const live = search(["JERRYCAN"], "SIG-0005").earlier_fuelwarden_cases;
    assert.deepEqual(live.map((c) => c.case_id), ["SIG-0006", "SIG-0002", "SIG-0001"]);
    const [conf, dism, open] = live;
    assert.equal(conf.officer_ruling, "CONFIRMED");
    assert.equal(conf.officer_note, null, "an empty note is reported as null");
    assert.equal(conf.similarity, 1);
    assert.equal(dism.officer_ruling, "DISMISSED");
    assert.equal(dism.officer_note, "Surat asli");
    assert.equal(dism.similarity, 0.5);
    assert.equal(dism.fuelwarden_action, "VERIFY");
    assert.equal(open.officer_ruling, "BELUM DIPUTUS");
    assert.equal(open.owner_id, "O-A");
  });

  test("excludes the signal under investigation and caps the list at six", () => {
    assert.ok(search(["JERRYCAN"]).earlier_fuelwarden_cases.some((c) => c.case_id === "SIG-0005"));
    assert.ok(!search(["JERRYCAN"], "SIG-0005").earlier_fuelwarden_cases.some((c) => c.case_id === "SIG-0005"));
    const many = Array.from({ length: 10 }, (_, i) =>
      pastCase({ signalId: `SIG-01${String(i).padStart(2, "0")}`, ownerId: "O-M", action: "ALLOW", closedAt: T0 + i * HOUR, flags: ["MULTI_QR_OWNER"] }),
    );
    const live = search(["MULTI_QR_OWNER"], undefined, many).earlier_fuelwarden_cases;
    assert.equal(live.length, 6);
    assert.equal(live[0].case_id, "SIG-0109", "newest first among equals");
  });
});

describe("owner_risk_memory", () => {
  const past = [
    pastCase({ signalId: "SIG-0001", ownerId: "O-A", action: "BLOCK_QR", closedAt: T0, ruling: { decision: "CONFIRMED", note: "", at: T0 } }),
    pastCase({ signalId: "SIG-0002", ownerId: "O-A", action: "BLOCK_QR", closedAt: T0 + HOUR }),
  ];
  const mem = (ownerId: string, exclude?: string) =>
    ownerRiskMemory({ registry, snapshot: { now: NOW, transactions: [], pastCases: past } }, ownerId, exclude);

  test("returns the owner's folded row, without the signal under investigation", () => {
    const row = mem("O-A").row;
    assert.ok(row);
    assert.equal(row.signals, 2);
    assert.equal(row.openBlocks, 1);
    const without = mem("O-A", "SIG-0002").row;
    assert.ok(without);
    assert.equal(without.signals, 1);
    assert.equal(without.openBlocks, 0);
    assert.equal(without.watchStatus, "CONFIRMED_RISK");
  });

  test("returns null for an owner with no history", () => {
    assert.deepEqual(mem("O-NEW"), { row: null });
  });
});

describe("notify_enforcement", () => {
  test("builds an alert whose ID follows the signal's number", () => {
    const alert = notifyEnforcement(NOW, { signalId: "SIG-0042", action: "BLOCK_QR", riskScore: 0.93, headline: "Blokir QR" });
    assert.deepEqual(alert, {
      alertId: "ALR-0042",
      signalId: "SIG-0042",
      action: "BLOCK_QR",
      riskScore: 0.93,
      headline: "Blokir QR",
      sentAt: NOW,
    });
    assert.match(notifyEnforcement(NOW, { signalId: "SIG-1234", action: "BLOCK_QR", riskScore: 0.9, headline: "" }).alertId, /^ALR-1234$/);
  });
});

describe("the enforcement archive", () => {
  test("has unique case IDs and only known flags", () => {
    assert.equal(new Set(ARCHIVE.map((c) => c.case_id)).size, ARCHIVE.length);
    for (const c of ARCHIVE) {
      assert.ok(c.flags.length > 0);
      for (const f of c.flags) assert.ok(FLAGS.includes(f), `${c.case_id}: ${f}`);
      assert.ok(c.outcome === "TERBUKTI" || c.outcome === "TIDAK TERBUKTI");
    }
  });
});
