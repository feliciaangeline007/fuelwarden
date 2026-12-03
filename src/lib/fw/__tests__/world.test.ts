import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { SIM_START } from "../simulator.ts";
import {
  CLASS_LABEL,
  DAILY_LIMIT_L,
  DEFAULT_SEED,
  ROADS,
  Registry,
  SCENARIOS,
  STATIONS,
  buildBackground,
  scenarioCast,
  type ScenarioKind,
} from "../world.ts";
import { vehicleOf } from "./helpers.ts";

const KINDS: ScenarioKind[] = ["RING", "CLONE", "FISHER", "FLEET"];

describe("stations and roads", () => {
  test("every station has three pump operators named after it", () => {
    assert.ok(STATIONS.length >= 2);
    assert.equal(new Set(STATIONS.map((s) => s.id)).size, STATIONS.length);
    for (const s of STATIONS) {
      assert.deepEqual(s.operators, [`${s.id}/A`, `${s.id}/B`, `${s.id}/C`]);
      // Riau, on the equator, between Dumai and Pangkalan Kerinci.
      assert.ok(s.lat > 0 && s.lat < 2 && s.lng > 100.5 && s.lng < 102.5, `${s.id} is off the corridor`);
    }
  });

  test("roads join known stations into one connected corridor", () => {
    const ids = new Set(STATIONS.map((s) => s.id));
    for (const [a, b] of ROADS) assert.ok(ids.has(a) && ids.has(b), `${a}–${b}`);
    const reached = new Set([STATIONS[0].id]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const [a, b] of ROADS) {
        if (reached.has(a) !== reached.has(b)) {
          reached.add(a);
          reached.add(b);
          grew = true;
        }
      }
    }
    assert.equal(reached.size, ids.size);
  });

  test("limits and labels cover every vehicle class", () => {
    assert.deepEqual(Object.keys(DAILY_LIMIT_L).sort(), Object.keys(CLASS_LABEL).sort());
    assert.equal(DAILY_LIMIT_L.BOAT, 0, "boats buy against a recommendation letter, not a class limit");
    assert.ok(DAILY_LIMIT_L.TRUCK > DAILY_LIMIT_L.PRIVATE_CAR);
  });

  test("the four scenarios carry their ground truth", () => {
    assert.deepEqual(SCENARIOS.map((s) => s.kind), KINDS);
    const truth = Object.fromEntries(SCENARIOS.map((s) => [s.kind, s.truth]));
    assert.deepEqual(truth, { RING: "fraud", CLONE: "fraud", FISHER: "innocent", FLEET: "innocent" });
  });
});

describe("Registry background population", () => {
  test("the same seed always builds the same registry", () => {
    const a = new Registry(DEFAULT_SEED);
    const b = new Registry(DEFAULT_SEED);
    assert.deepEqual(a.background, b.background);
    assert.deepEqual(buildBackground(DEFAULT_SEED), a.background);
    assert.equal(new Registry().seed, DEFAULT_SEED);
  });

  test("a different seed builds a different population", () => {
    const a = new Registry(1);
    const b = new Registry(2);
    assert.notDeepEqual(
      a.background.vehicles.map((v) => v.plate),
      b.background.vehicles.map((v) => v.plate),
    );
  });

  test("IDs and plates are unique and every reference resolves", () => {
    const reg = new Registry();
    const { owners, vehicles, letters } = reg.background;
    assert.equal(new Set(owners.map((o) => o.id)).size, owners.length);
    assert.equal(new Set(vehicles.map((v) => v.qrId)).size, vehicles.length);
    assert.equal(new Set(vehicles.map((v) => v.plate)).size, vehicles.length);
    for (const v of vehicles) {
      assert.ok(reg.owner(v.ownerId), `owner of ${v.qrId}`);
      assert.ok(reg.station(v.homeStationId), `home station of ${v.qrId}`);
      assert.equal(reg.vehicle(v.qrId), v);
      assert.ok(reg.vehiclesOf(v.ownerId).includes(v));
    }
    for (const l of letters) {
      assert.equal(vehicleOf(reg, l.qrId).vclass, "BOAT");
      assert.equal(reg.letterFor(l.qrId), l);
    }
  });

  test("the cast of background characters is there", () => {
    const reg = new Registry();
    const fleet = reg.owner("O-0900");
    assert.ok(fleet);
    assert.equal(fleet.kind, "COMPANY");
    assert.equal(fleet.registeredFleet, true);
    assert.ok(reg.vehiclesOf("O-0900").length >= 3);
    assert.ok(reg.vehiclesOf("O-0900").every((v) => v.vclass === "TRUCK"));

    const simDay = new Date(SIM_START).toISOString().slice(0, 10);
    const valid = reg.letterFor(reg.vehiclesOf("O-0951")[0].qrId);
    const expired = reg.letterFor(reg.vehiclesOf("O-0952")[0].qrId);
    assert.ok(valid && expired);
    assert.ok(valid.validUntil > simDay, "O-0951's letter is still valid");
    assert.ok(expired.validUntil < simDay, "O-0952's letter has expired");

    const { modifiedTank, auxTank } = reg.background.quirks;
    const cheat = vehicleOf(reg, modifiedTank);
    assert.equal(cheat.vclass, "PRIVATE_CAR");
    assert.equal(cheat.auxTankL, undefined, "the enlarged tank was never approved");
    const aux = vehicleOf(reg, auxTank);
    assert.equal(aux.vclass, "TRUCK");
    assert.ok((aux.auxTankL ?? 0) > 0, "the auxiliary tank is approved");
    assert.ok(aux.kirValidUntil);
  });

  test("unknown IDs resolve to nothing", () => {
    const reg = new Registry();
    assert.equal(reg.owner("O-XYZ-1"), undefined);
    assert.equal(reg.vehicle("QR-99999"), undefined);
    assert.equal(reg.vehicle("QR-R3-9"), undefined, "a ring has four QR codes, not nine");
    assert.equal(reg.station("XXX-01"), undefined);
    assert.deepEqual(reg.vehiclesOf("O-XYZ-1"), []);
    const car = reg.background.vehicles.find((v) => v.vclass === "PRIVATE_CAR");
    assert.ok(car);
    assert.equal(reg.letterFor(car.qrId), undefined);
  });
});

describe("scenario casts resolve lazily by ID", () => {
  test("owner('O-RING-3') builds the third pelangsir ring", () => {
    const reg = new Registry();
    const owner = reg.owner("O-RING-3");
    assert.ok(owner);
    assert.equal(owner.id, "O-RING-3");
    assert.equal(owner.kind, "PERSON");
    assert.ok(owner.registeredDaysAgo < 60, "rings register shortly before they strike");
    const qrs = reg.vehiclesOf("O-RING-3").map((v) => v.qrId);
    assert.deepEqual(qrs, ["QR-R3-1", "QR-R3-2", "QR-R3-3", "QR-R3-4"]);
    for (const v of reg.vehiclesOf("O-RING-3")) {
      assert.equal(v.vclass, "PRIVATE_CAR");
      assert.equal(v.homeStationId, "DRI-01");
    }
  });

  test("vehicle('QR-R3-2') resolves on a fresh registry", () => {
    const v = new Registry().vehicle("QR-R3-2");
    assert.ok(v);
    assert.equal(v.ownerId, "O-RING-3");
    assert.equal(v.qrId, "QR-R3-2");
  });

  test("vehicle('QR-C2') is the second cloned truck", () => {
    const reg = new Registry();
    const v = reg.vehicle("QR-C2");
    assert.ok(v);
    assert.equal(v.ownerId, "O-CLN-2");
    assert.equal(v.vclass, "TRUCK");
    assert.equal(v.homeStationId, "PKC-01");
    assert.ok(reg.owner("O-CLN-2"));
  });

  test("vehicle('QR-N1') is a fishing boat and letterFor finds its letter", () => {
    const reg = new Registry();
    const v = reg.vehicle("QR-N1");
    assert.ok(v);
    assert.equal(v.vclass, "BOAT");
    assert.equal(v.ownerId, "O-NLY-1");
    const letter = new Registry().letterFor("QR-N1");
    assert.ok(letter, "letterFor alone must resolve the cast");
    assert.equal(letter.id, "SR-DMI-N1");
    assert.equal(letter.qrId, "QR-N1");
    assert.equal(letter.holderId, "O-NLY-1");
    assert.equal(letter.purpose, "NELAYAN");
    assert.ok(letter.validUntil > new Date(SIM_START).toISOString().slice(0, 10));
  });

  test("vehicle('QR-F1-6') is the sixth truck of a registered fleet", () => {
    const reg = new Registry();
    const v = reg.vehicle("QR-F1-6");
    assert.ok(v);
    assert.equal(v.ownerId, "O-FLT-1");
    assert.equal(v.vclass, "TRUCK");
    const owner = reg.owner("O-FLT-1");
    assert.ok(owner);
    assert.equal(owner.kind, "COMPANY");
    assert.equal(owner.registeredFleet, true);
    assert.equal(reg.vehiclesOf("O-FLT-1").length, 6);
  });

  test("casts are the same in every process that rebuilds them", () => {
    for (const kind of KINDS) {
      for (const n of [1, 2]) {
        const a = new Registry().cast(kind, n);
        const b = new Registry().cast(kind, n);
        assert.deepEqual(a, b);
        assert.deepEqual(a, scenarioCast(DEFAULT_SEED, kind, n));
      }
    }
    assert.notDeepEqual(scenarioCast(DEFAULT_SEED, "RING", 1), scenarioCast(DEFAULT_SEED, "RING", 2));
  });

  test("resolving a cast twice does not duplicate its vehicles", () => {
    const reg = new Registry();
    reg.cast("FLEET", 1);
    reg.cast("FLEET", 1);
    reg.vehicle("QR-F1-2");
    reg.owner("O-FLT-1");
    assert.equal(reg.vehiclesOf("O-FLT-1").length, 6);
  });

  test("cast plates never collide with background plates", () => {
    const reg = new Registry();
    const background = new Set(reg.background.vehicles.map((v) => v.plate));
    for (const kind of KINDS) {
      for (let n = 1; n <= 10; n++) {
        const plates = reg.cast(kind, n).vehicles.map((v) => v.plate);
        assert.equal(new Set(plates).size, plates.length, `${kind} ${n} reuses a plate`);
        for (const p of plates) assert.ok(!background.has(p), `${kind} ${n}: ${p} is also a background plate`);
      }
    }
  });
});

describe("vehicleByPlate", () => {
  test("finds background and resolved cast vehicles by plate", () => {
    const reg = new Registry();
    const truck = reg.background.vehicles.find((v) => v.vclass === "TRUCK");
    assert.ok(truck);
    assert.equal(reg.vehicleByPlate(truck.plate), truck);

    const ring = reg.cast("RING", 1);
    assert.equal(reg.vehicleByPlate(ring.vehicles[2].plate)?.qrId, "QR-R1-3");
    assert.equal(reg.vehicleByPlate("BM 0000 ZQ"), undefined);
  });
});
