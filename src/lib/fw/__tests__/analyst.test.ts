// The offline investigator, end to end: the Engine streams the simulator through
// the detector and hands every signal to runInvestigation (offline), exactly as
// the replay script and the API route do.

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { THRESHOLDS, actionFor, analyse } from "../analyst.ts";
import { Detector } from "../detector.ts";
import { Engine, type InvestigateRequestBody, type Investigator } from "../engine.ts";
import { stationProfile } from "../tools.ts";
import type { CaseRecord, InvestigationResult, PastCase, Signal, Transaction, Verdict } from "../types.ts";
import { HOUR, MINUTE } from "../util.ts";
import { Registry } from "../world.ts";
import { T0, doneCases, firstCaseOf, plainVehicle, runHours, sale, vehicleOf } from "./helpers.ts";

// Never reach for the AI Gateway from a test, whatever the environment holds.
process.env.FUELWARDEN_AI = "off";
const { registryFor, runInvestigation } = await import("../investigate.ts");

const INVESTIGATION_TOOLS = ["investigate_owner", "station_profile", "search_past_cases", "owner_risk_memory"];

/** An Engine whose investigator is runInvestigation, remembering every request body. */
function offlineEngine() {
  const bodies = new Map<string, InvestigateRequestBody>();
  const investigator: Investigator = (body) => {
    bodies.set(body.signal.signalId, body);
    return runInvestigation(body);
  };
  return { engine: new Engine({ investigator }), bodies };
}

function resultOf(c: CaseRecord): InvestigationResult {
  assert.equal(c.status, "done", `${c.signal.signalId} is ${c.status}: ${c.error ?? ""}`);
  assert.ok(c.result);
  return c.result;
}

const texts = (v: Verdict, stance?: "incriminating" | "exculpatory" | "neutral") =>
  v.evidence.filter((e) => !stance || e.stance === stance).map((e) => e.text);

/** Operators named by an operator-collusion evidence item. */
const collusionOperators = (v: Verdict) =>
  texts(v, "incriminating")
    .map((t) => /^Operator (\S+) di /.exec(t)?.[1])
    .filter((x): x is string => !!x);

/** The shape every verdict must have, whatever the scenario. */
function assertWellFormed(c: CaseRecord, body?: InvestigateRequestBody) {
  const r = resultOf(c);
  const v = r.verdict;
  assert.equal(r.mode, "offline");
  assert.equal(r.fallbackReason, undefined);
  assert.equal(v.signalId, c.signal.signalId);
  assert.equal(v.ownerId, c.signal.ownerId);
  assert.ok(v.riskScore >= 0.01 && v.riskScore <= 0.99, `${v.signalId} risk ${v.riskScore}`);
  assert.equal(v.action, actionFor(v.riskScore), `${v.signalId} action follows its risk`);
  assert.ok(v.evidence.length >= 1 && v.evidence.length <= 10, `${v.signalId} has ${v.evidence.length} evidence items`);
  for (const text of [v.headline, ...texts(v)]) {
    assert.ok(text.trim().length > 0);
    assert.ok(!/undefined|NaN|\[object /.test(text), `${v.signalId}: "${text}"`);
  }
  assert.deepEqual(r.toolTrail.slice(0, 4).map((t) => t.tool), INVESTIGATION_TOOLS);
  const notified = r.toolTrail.some((t) => t.tool === "notify_enforcement");
  if (v.action === "BLOCK_QR") {
    assert.ok(r.alert, `${v.signalId} BLOCK_QR alerts enforcement`);
    assert.ok(notified);
    assert.equal(r.alert.alertId, `ALR-${v.signalId.replace("SIG-", "")}`);
    assert.equal(r.alert.riskScore, v.riskScore);
    assert.equal(r.alert.signalId, v.signalId);
    assert.ok(v.qrIdsToBlock.length > 0, `${v.signalId} BLOCK_QR names the QR codes to block`);
  } else {
    assert.equal(r.alert, undefined, `${v.signalId} ${v.action} alerts nobody`);
    assert.ok(!notified);
    assert.deepEqual(v.qrIdsToBlock, []);
  }
  if (body) {
    // Operator collusion is only cited for an operator who served this owner's own overfills.
    const own = new Set(c.signal.hits.filter((h) => h.flag === "TANK_OVERFILL").map((h) => h.txId));
    const ops = new Set(body.snapshot.transactions.filter((t) => own.has(t.txId)).map((t) => t.operatorId));
    for (const op of collusionOperators(v)) assert.ok(ops.has(op), `${v.signalId} blames ${op}, who served none of its overfills`);
  }
}

// ---------------------------------------------------------------- planted scenarios

describe("planted scenarios through the Engine", () => {
  const { engine, bodies } = offlineEngine();

  before(async () => {
    await runHours(engine, 3);
    for (const kind of ["RING", "CLONE", "FISHER", "FLEET"] as const) engine.plant(kind);
    await runHours(engine, 4);
  });

  test("RING → BLOCK_QR with a high risk score and all four ring QR codes blocked", () => {
    const r = resultOf(firstCaseOf(engine, "O-RING-1"));
    const v = r.verdict;
    assert.equal(v.action, "BLOCK_QR");
    assert.ok(v.riskScore >= 0.9, `risk ${v.riskScore}`);
    for (const qr of ["QR-R1-1", "QR-R1-2", "QR-R1-3", "QR-R1-4"]) assert.ok(v.qrIdsToBlock.includes(qr), `${qr} is not blocked`);
    assert.match(v.headline, /pelangsir/i);
    const inc = texts(v, "incriminating");
    assert.ok(inc.some((t) => t.includes("pemilik yang sama")), "one pickup seen under several QR codes");
    assert.ok(inc.some((t) => t.includes("km/jam")), "one QR in two cities");
    assert.ok(inc.some((t) => t.startsWith("Operator DRI-01/C")), "the operator who overfilled the ring's tanks");
    assert.ok(r.alert);
  });

  test("CLONE → BLOCK_QR that calls the owner a likely victim and blocks only the cloned QR", () => {
    const v = resultOf(firstCaseOf(engine, "O-CLN-1")).verdict;
    assert.equal(v.action, "BLOCK_QR");
    assert.deepEqual(v.qrIdsToBlock, ["QR-C1"]);
    assert.ok(texts(v, "exculpatory").some((t) => t.includes("korban")), "an exculpatory victim item");
    assert.match(v.headline, /dikloning/);
    assert.match(v.headline, /korban/);
  });

  test("FISHER → ALLOW on a valid recommendation letter", () => {
    const v = resultOf(firstCaseOf(engine, "O-NLY-1")).verdict;
    assert.equal(v.action, "ALLOW");
    assert.ok(v.riskScore < THRESHOLDS.verify);
    assert.ok(texts(v, "exculpatory").some((t) => t.includes("SR-DMI-N1")));
    assert.deepEqual(v.qrIdsToBlock, []);
  });

  test("FLEET → ALLOW for a registered company fleet", () => {
    const v = resultOf(firstCaseOf(engine, "O-FLT-1")).verdict;
    assert.equal(v.action, "ALLOW");
    assert.ok(texts(v, "exculpatory").some((t) => t.includes("armada perusahaan terdaftar")));
    assert.deepEqual(collusionOperators(v), []);
  });

  test("each planted owner is investigated exactly once", () => {
    for (const id of ["O-RING-1", "O-CLN-1", "O-NLY-1", "O-FLT-1"]) {
      assert.equal(doneCases(engine, (c) => c.signal.ownerId === id).length, 1, id);
    }
  });

  test("every verdict in the run is well-formed", () => {
    const cases = doneCases(engine);
    assert.ok(cases.length >= 4);
    for (const c of cases) assertWellFormed(c, bodies.get(c.signal.signalId));
  });
});

// ---------------------------------------------------------------- background actors

describe("background actors through the Engine", () => {
  const { engine, bodies } = offlineEngine();
  const { quirks } = engine.registry.background;

  before(() => runHours(engine, 48));

  test("the fisherman with an expired letter (O-0952) → VERIFY", () => {
    const v = resultOf(firstCaseOf(engine, "O-0952")).verdict;
    assert.equal(v.action, "VERIFY");
    assert.ok(texts(v, "incriminating").some((t) => t.includes("kedaluwarsa") && t.includes("SR-DMI-20262")));
    assert.match(v.headline, /kedaluwarsa/);
  });

  test("the fisherman with a valid letter (O-0951) → ALLOW", () => {
    assert.equal(resultOf(firstCaseOf(engine, "O-0951")).verdict.action, "ALLOW");
  });

  test("the truck with an approved auxiliary tank → ALLOW", () => {
    const owner = vehicleOf(engine.registry, quirks.auxTank).ownerId;
    const c = firstCaseOf(engine, owner);
    assert.ok(c.signal.flags.includes("TANK_OVERFILL"));
    const v = resultOf(c).verdict;
    assert.equal(v.action, "ALLOW");
    assert.ok(texts(v, "exculpatory").some((t) => t.includes("tangki tambahan")));
    assert.match(v.headline, /Tangki tambahan resmi/);
  });

  test("a low-confidence, one-character camera misread → ALLOW", () => {
    const misreads = doneCases(engine, (c) => c.signal.flags.join() === "PLATE_MISMATCH");
    assert.ok(misreads.length > 0, "the camera misread at least one plate in two days");
    for (const c of misreads) {
      const v = resultOf(c).verdict;
      assert.equal(v.action, "ALLOW", c.signal.summary);
      assert.ok(texts(v, "exculpatory").some((t) => t.includes("salah baca kamera")));
      assert.match(v.headline, /salah baca CCTV/);
    }
  });

  test("the background logistics fleet (O-0900) is always allowed", () => {
    const cases = doneCases(engine, (c) => c.signal.ownerId === "O-0900");
    assert.ok(cases.length > 0);
    for (const c of cases) assert.equal(resultOf(c).verdict.action, "ALLOW");
  });

  test("the modified-tank pickup is sent for a field check, not blocked, on first sight", () => {
    const c = firstCaseOf(engine, vehicleOf(engine.registry, quirks.modifiedTank).ownerId);
    assert.deepEqual(c.signal.flags, ["TANK_OVERFILL"]);
    assert.equal(resultOf(c).verdict.action, "VERIFY");
  });

  test("no honest background actor is blocked and every verdict is well-formed", () => {
    for (const c of doneCases(engine)) {
      assertWellFormed(c, bodies.get(c.signal.signalId));
      assert.notEqual(resultOf(c).verdict.action, "BLOCK_QR", c.signal.summary);
    }
  });
});

// ---------------------------------------------------------------- learning

describe("learning from officers", () => {
  test("a DISMISSED fisherman case lowers the next fisherman's risk", async () => {
    const { engine } = offlineEngine();
    await runHours(engine, 1);
    engine.plant("FISHER");
    await runHours(engine, 2);
    const first = firstCaseOf(engine, "O-NLY-1");
    engine.rule(first.signal.signalId, "DISMISSED", "Surat rekomendasi asli, dicek ke Dinas Perikanan");
    engine.plant("FISHER");
    await runHours(engine, 2);
    const before = resultOf(first).verdict;
    const after = resultOf(firstCaseOf(engine, "O-NLY-2")).verdict;
    assert.ok(after.riskScore < before.riskScore, `${before.riskScore} → ${after.riskScore}`);
    const cited = texts(after, "exculpatory").find((t) => t.includes(first.signal.signalId));
    assert.ok(cited, "the dismissal is cited");
    assert.ok(cited.includes("Surat rekomendasi asli"), "with the officer's note");
  });

  test("a DISMISSED fleet case lowers the next fleet's risk", async () => {
    const { engine } = offlineEngine();
    await runHours(engine, 1);
    engine.plant("FLEET");
    await runHours(engine, 3);
    const first = firstCaseOf(engine, "O-FLT-1");
    engine.rule(first.signal.signalId, "DISMISSED", "Armada terdaftar, KIR dan plat sesuai");
    engine.plant("FLEET");
    await runHours(engine, 3);
    const after = resultOf(firstCaseOf(engine, "O-FLT-2")).verdict;
    assert.ok(after.riskScore < resultOf(first).verdict.riskScore);
    assert.equal(after.action, "ALLOW");
  });

  test("a CONFIRMED ruling on the modified-tank pickup turns its next TANK_OVERFILL signal into BLOCK_QR", async () => {
    const { engine, bodies } = offlineEngine();
    const cheatQr = engine.registry.background.quirks.modifiedTank;
    const cheat = vehicleOf(engine.registry, cheatQr).ownerId;
    const overfills = () => doneCases(engine, (c) => c.signal.ownerId === cheat && c.signal.flags.includes("TANK_OVERFILL"));
    let first: CaseRecord | undefined;
    for (let h = 0; h < 120 && overfills().length < 2; h++) {
      await runHours(engine, 1);
      if (!first && overfills().length) {
        first = overfills()[0];
        assert.equal(resultOf(first).verdict.action, "VERIFY", "first sighting is a field check");
        engine.rule(first.signal.signalId, "CONFIRMED", "Tangki pikap diperbesar tanpa izin");
      }
    }
    assert.ok(first, "the pickup overfilled within five days");
    const next = overfills()[1];
    assert.ok(next, "and overfilled again");
    const v = resultOf(next).verdict;
    assert.equal(v.action, "BLOCK_QR");
    assert.ok(v.riskScore > resultOf(first).verdict.riskScore);
    assert.deepEqual(v.qrIdsToBlock, [cheatQr]);
    const inc = texts(v, "incriminating");
    assert.ok(inc.some((t) => t.includes("mengonfirmasi pelanggaran")), "cites the owner's confirmed record");
    assert.ok(inc.some((t) => t.includes("pelanggar berulang")), "and calls it a repeat offence");
    assertWellFormed(next, bodies.get(next.signal.signalId));
    const memory = engine.getState().memory.find((m) => m.ownerId === cheat);
    assert.equal(memory?.watchStatus, "CONFIRMED_RISK");
  });

  test("the same signal scores lower next to a dismissed similar case and higher next to a confirmed one", () => {
    const reg = new Registry();
    const truck = vehicleOf(reg, reg.background.quirks.auxTank);
    const transactions = [sale(truck, T0, truck.homeStationId, 150)];
    const det = new Detector(reg);
    det.ingest(transactions[0]);
    const [signal] = det.advance(T0 + HOUR);
    assert.ok(signal);
    const similar = (decision: "CONFIRMED" | "DISMISSED"): PastCase => ({
      signalId: "SIG-0900", ownerId: "O-0001", ownerName: "Lain", flags: ["TANK_OVERFILL"], action: "VERIFY",
      riskScore: 0.4, headline: "Serupa", closedAt: T0 - HOUR, ruling: { decision, note: "Dicek di lapangan", at: T0 - HOUR },
    });
    const risk = (pastCases: PastCase[]) =>
      analyse({ registry: reg, snapshot: { now: T0 + HOUR, transactions, pastCases } }, signal).verdict.riskScore;
    const base = risk([]);
    assert.ok(risk([similar("DISMISSED")]) < base);
    assert.ok(risk([similar("CONFIRMED")]) > base);
  });
});

// ---------------------------------------------------------------- operator collusion

/** Stream crafted sales through a detector and analyse every signal with the snapshot at its close. */
function investigateCrafted(reg: Registry, txs: Transaction[]) {
  const det = new Detector(reg);
  const signals: Signal[] = [];
  for (const t of txs) {
    signals.push(...det.advance(t.ts));
    det.ingest(t);
  }
  signals.push(...det.advance(txs[txs.length - 1].ts + 2 * HOUR));
  return signals.map((signal) => ({
    signal,
    verdict: analyse(
      { registry: reg, snapshot: { now: signal.closedAt, transactions: txs.filter((t) => t.ts <= signal.closedAt), pastCases: [] } },
      signal,
    ).verdict,
  }));
}

describe("operator collusion evidence", () => {
  const reg = new Registry();
  const ring = reg.cast("RING", 1).vehicles;
  const fleet = reg.cast("FLEET", 1).vehicles;
  const ringMorning = () => [
    sale(ring[0], T0, "DRI-01", 92.4, { operatorId: "DRI-01/C" }),
    sale(ring[1], T0 + 18 * MINUTE, "DRI-01", 88, { operatorId: "DRI-01/C" }),
    sale(ring[2], T0 + 31 * MINUTE, "DRI-01", 90.5, { operatorId: "DRI-01/C", plateRead: ring[0].plate }),
  ];
  const fleetRun = (firstVolume: number, firstOperator: string) => [
    sale(fleet[0], T0 + 3 * HOUR, "DRI-01", firstVolume, { operatorId: firstOperator }),
    sale(fleet[1], T0 + 3 * HOUR + 10 * MINUTE, "DRI-01", 175, { operatorId: "DRI-01/C" }),
    sale(fleet[2], T0 + 3 * HOUR + 20 * MINUTE, "DRI-01", 180, { operatorId: "DRI-01/C" }),
  ];
  const verdictFor = (results: ReturnType<typeof investigateCrafted>, ownerId: string) => {
    const r = results.find((x) => x.signal.ownerId === ownerId);
    assert.ok(r, `no signal for ${ownerId}`);
    return r.verdict;
  };

  test("is cited against the ring whose overfills the operator served", () => {
    const v = verdictFor(investigateCrafted(reg, [...ringMorning(), ...fleetRun(170, "DRI-01/C")]), "O-RING-1");
    assert.deepEqual(collusionOperators(v), ["DRI-01/C"]);
    assert.ok(texts(v, "incriminating").some((t) => t.includes("3 pengisian melebihi kapasitas tangki")));
  });

  test("regression: is not cited against a registered fleet just because the same operator served a ring earlier", () => {
    const v = verdictFor(investigateCrafted(reg, [...ringMorning(), ...fleetRun(170, "DRI-01/C")]), "O-FLT-1");
    assert.deepEqual(collusionOperators(v), []);
    assert.equal(v.action, "ALLOW");
  });

  test("is cited against the fleet once that operator overfilled the fleet's own truck", () => {
    const v = verdictFor(investigateCrafted(reg, [...ringMorning(), ...fleetRun(230, "DRI-01/C")]), "O-FLT-1");
    assert.deepEqual(collusionOperators(v), ["DRI-01/C"]);
  });

  test("is not cited when the fleet's overfill was served by a different operator", () => {
    const v = verdictFor(investigateCrafted(reg, [...ringMorning(), ...fleetRun(230, "DRI-01/A")]), "O-FLT-1");
    assert.deepEqual(collusionOperators(v), [], "DRI-01/A served one overfill; DRI-01/C served none of the fleet's");
  });

  test("regression, end to end: a fleet filling at the pump where two rings overfilled gets no collusion item", async (t) => {
    const { engine, bodies } = offlineEngine();
    await runHours(engine, 2);
    engine.plant("RING");
    engine.plant("RING");
    await runHours(engine, 3);
    engine.plant("FLEET");
    await runHours(engine, 3);
    const fleetCase = firstCaseOf(engine, "O-FLT-1");
    const body = bodies.get(fleetCase.signal.signalId);
    assert.ok(body);

    // Only meaningful while some operator who served the fleet also served >= 2 of the rings' overfills.
    const fleetOps = new Set(body.snapshot.transactions.filter((x) => x.qrId.startsWith("QR-F1-")).map((x) => x.operatorId));
    const busy = stationProfile({ registry: engine.registry, snapshot: body.snapshot }, fleetCase.signal.stationIds)
      .stations.flatMap((s) => ("operators" in s && s.operators ? s.operators : []))
      .filter((o) => fleetOps.has(o.operator) && o.sales_above_tank_capacity >= 2);
    if (!busy.length) {
      t.skip("the planted fleet no longer shares a pump operator with the rings; the crafted regression test still covers this");
      return;
    }
    const v = resultOf(fleetCase).verdict;
    assert.deepEqual(collusionOperators(v), []);
    assert.equal(v.action, "ALLOW");
    for (const c of doneCases(engine)) assertWellFormed(c, bodies.get(c.signal.signalId));
    for (const id of ["O-RING-1", "O-RING-2"]) assert.ok(collusionOperators(resultOf(firstCaseOf(engine, id)).verdict).length > 0, id);
  });
});

// ---------------------------------------------------------------- defects found by this suite

describe("known defects", () => {
  test(
    "a QR clone caught on camera only (no impossible trip) still gets a complete headline",
    { todo: "bug: analyst.ts builds the clone headline from facts.qr/km/min, which are only set by an IMPOSSIBLE_TRAVEL hit; it prints 'QR undefined ... undefined km ... undefined menit'" },
    () => {
      const reg = new Registry();
      const truck = reg.background.vehicles.find((v) => {
        const o = reg.owner(v.ownerId);
        return v.vclass === "TRUCK" && v.tankL === 100 && !v.auxTankL && o?.kind === "PERSON" && o.registeredDaysAgo > 180 && reg.vehiclesOf(v.ownerId).length === 1;
      });
      assert.ok(truck);
      const home = truck.homeStationId;
      const results = investigateCrafted(reg, [
        sale(truck, T0, home, 60),
        // A foreign vehicle on the same QR code at the same station, half an hour later.
        sale(truck, T0 + 30 * MINUTE, home, 150, { operatorId: `${home}/B`, plateRead: "BM 9999 ZQ", plateConfidence: 0.95 }),
      ]);
      const v = results[0].verdict;
      assert.ok(texts(v, "exculpatory").some((t) => t.includes("korban")), "the owner is treated as a clone victim");
      assert.doesNotMatch(v.headline, /undefined/);
    },
  );

  test(
    "an expired-letter fisherman escalated to BLOCK_QR names the boat's QR code to block",
    { todo: "bug: analyst.ts drops JERRYCAN hits when listing qrIdsToBlock, so a jerry-can-only signal that reaches BLOCK_QR (after an officer confirmed the owner) blocks nothing" },
    () => {
      const reg = new Registry();
      const boat = reg.vehiclesOf("O-0952")[0];
      const confirmed: PastCase = {
        signalId: "SIG-0007", ownerId: "O-0952", ownerName: reg.owner("O-0952")?.name ?? "", flags: ["JERRYCAN"],
        action: "VERIFY", riskScore: 0.42, headline: "Surat kedaluwarsa", closedAt: T0 - 30 * HOUR,
        ruling: { decision: "CONFIRMED", note: "Pengepul memakai surat kedaluwarsa", at: T0 - 20 * HOUR },
      };
      const tx = sale(boat, T0, "DMI-01", 120, { jerrycan: true, plateRead: "—", plateConfidence: 0 });
      const det = new Detector(reg);
      det.ingest(tx);
      const [signal] = det.advance(T0 + HOUR);
      assert.ok(signal);
      const v = analyse({ registry: reg, snapshot: { now: T0 + HOUR, transactions: [tx], pastCases: [confirmed] } }, signal).verdict;
      assert.equal(v.action, "BLOCK_QR", "the confirmed record escalates the repeat purchase");
      assert.ok(v.qrIdsToBlock.includes(boat.qrId), `BLOCK_QR with qrIdsToBlock ${JSON.stringify(v.qrIdsToBlock)}`);
    },
  );
});

// ---------------------------------------------------------------- the analyst on its own

describe("analyse", () => {
  test("maps risk to an action at the documented thresholds", () => {
    assert.deepEqual(THRESHOLDS, { block: 0.7, verify: 0.3 });
    assert.equal(actionFor(0.99), "BLOCK_QR");
    assert.equal(actionFor(0.7), "BLOCK_QR");
    assert.equal(actionFor(0.69), "VERIFY");
    assert.equal(actionFor(0.3), "VERIFY");
    assert.equal(actionFor(0.29), "ALLOW");
    assert.equal(actionFor(0.01), "ALLOW");
  });

  test("asks for a manual check when the owner is not in the registry", () => {
    const reg = new Registry();
    const signal: Signal = {
      signalId: "SIG-0099", ownerId: "O-HANTU", ownerName: "?", qrIds: ["QR-X"], txIds: ["TX-X"], stationIds: ["DMI-01"],
      flags: ["QUOTA_BREACH"], hits: [], totalVolumeL: 0, windowStart: T0, windowEnd: T0, closedAt: T0 + HOUR, summary: "",
    };
    const out = analyse({ registry: reg, snapshot: { now: T0 + HOUR, transactions: [], pastCases: [] } }, signal);
    assert.equal(out.verdict.action, "VERIFY");
    assert.equal(out.verdict.riskScore, 0.5);
    assert.deepEqual(out.verdict.qrIdsToBlock, []);
    assert.equal(out.verdict.evidence[0].stance, "neutral");
    assert.equal(out.alert, undefined);
  });

  test("tells a one-character misread from a confident foreign plate", () => {
    const reg = new Registry();
    const car = plainVehicle(reg, "PRIVATE_CAR", 80);
    const digit = car.plate.search(/\d/);
    const misread = car.plate.slice(0, digit) + (car.plate[digit] === "8" ? "3" : "8") + car.plate.slice(digit + 1);
    const low = investigateCrafted(reg, [sale(car, T0, car.homeStationId, 30, { plateRead: misread, plateConfidence: 0.52 })])[0].verdict;
    assert.equal(low.action, "ALLOW");
    assert.match(low.headline, /salah baca CCTV/);

    const sure = investigateCrafted(reg, [sale(car, T0, car.homeStationId, 30, { plateRead: "BM 9999 ZQ", plateConfidence: 0.96 })])[0].verdict;
    assert.ok(sure.riskScore > low.riskScore);
    assert.ok(texts(sure, "incriminating").some((t) => t.includes("BM 9999 ZQ")));
  });
});

// ---------------------------------------------------------------- runInvestigation

describe("runInvestigation", () => {
  const reg = new Registry();
  const truck = vehicleOf(reg, reg.background.quirks.auxTank);
  const tx = sale(truck, T0, truck.homeStationId, 150);
  const det = new Detector(reg);
  det.ingest(tx);
  const [signal] = det.advance(T0 + HOUR);
  const snapshot = { now: T0 + HOUR, transactions: [tx], pastCases: [] };

  test("answers offline requests with the offline analyst", async () => {
    assert.ok(signal);
    const r = await runInvestigation({ seed: reg.seed, mode: "offline", signal, snapshot });
    assert.equal(r.mode, "offline");
    assert.equal(r.fallbackReason, undefined);
    assert.equal(r.model, undefined);
    assert.ok(r.latencyMs >= 0);
    assert.deepEqual(r.verdict, analyse({ registry: reg, snapshot }, signal).verdict);
  });

  test("falls back to the offline analyst, and says why, when AI is asked for but not configured", async () => {
    assert.ok(signal);
    const r = await runInvestigation({ seed: reg.seed, mode: "ai", signal, snapshot });
    assert.equal(r.mode, "offline");
    assert.match(r.fallbackReason ?? "", /AI Gateway/);
  });

  test("passes the caller's deny reason through without trying the model", async () => {
    assert.ok(signal);
    const r = await runInvestigation({ seed: reg.seed, mode: "ai", signal, snapshot, denyReason: "Batas investigasi AI tercapai" });
    assert.equal(r.mode, "offline");
    assert.equal(r.fallbackReason, "Batas investigasi AI tercapai");
  });

  test("keeps one registry per seed", () => {
    assert.equal(registryFor(123), registryFor(123));
    assert.notEqual(registryFor(123), registryFor(124));
    assert.equal(registryFor(123).seed, 123);
  });
});
