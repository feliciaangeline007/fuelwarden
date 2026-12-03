import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { SIM_START } from "../simulator.ts";
import {
  DAY,
  HOUR,
  MINUTE,
  between,
  clamp,
  clock,
  dayClock,
  distanceKm,
  hashSeed,
  litres,
  pick,
  rng,
  round,
  wibHour,
} from "../util.ts";
import { STATIONS } from "../world.ts";

const station = (id: string) => {
  const s = STATIONS.find((x) => x.id === id);
  assert.ok(s, `station ${id}`);
  return s;
};

describe("rng", () => {
  test("the same seed always yields the same sequence", () => {
    const a = rng(20261203);
    const b = rng(20261203);
    const seqA = Array.from({ length: 50 }, () => a());
    const seqB = Array.from({ length: 50 }, () => b());
    assert.deepEqual(seqA, seqB);
  });

  test("different seeds yield different sequences", () => {
    const a = rng(1);
    const b = rng(2);
    const seqA = Array.from({ length: 10 }, () => a());
    const seqB = Array.from({ length: 10 }, () => b());
    assert.notDeepEqual(seqA, seqB);
  });

  test("values stay in [0, 1) and are roughly uniform", () => {
    const r = rng(42);
    let sum = 0;
    const n = 20_000;
    for (let i = 0; i < n; i++) {
      const x = r();
      assert.ok(x >= 0 && x < 1, `out of range: ${x}`);
      sum += x;
    }
    assert.ok(Math.abs(sum / n - 0.5) < 0.01, `mean ${sum / n}`);
  });

  test("pick and between draw from the given range", () => {
    const r = rng(7);
    const items = ["A", "B", "C"] as const;
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      seen.add(pick(r, items));
      const x = between(r, 90, 140);
      assert.ok(x >= 90 && x < 140);
    }
    assert.deepEqual([...seen].sort(), ["A", "B", "C"]);
  });
});

describe("hashSeed", () => {
  test("is deterministic, order sensitive and an unsigned 32-bit integer", () => {
    assert.equal(hashSeed(20261203, "RING", 1), hashSeed(20261203, "RING", 1));
    assert.notEqual(hashSeed(20261203, "RING", 1), hashSeed(20261203, "RING", 2));
    assert.notEqual(hashSeed("a", "b"), hashSeed("b", "a"));
    const h = hashSeed(20261203, "stream");
    assert.ok(Number.isInteger(h) && h >= 0 && h <= 0xffffffff);
  });
});

describe("distanceKm", () => {
  test("Dumai to Pekanbaru is about 130 km as the crow flies", () => {
    const km = distanceKm(station("DMI-01"), station("PKU-01"));
    assert.ok(km > 125 && km < 135, `${km} km`);
  });

  test("is symmetric, zero for the same place and obeys the triangle inequality", () => {
    const dmi = station("DMI-01");
    const dri = station("DRI-01");
    const pku = station("PKU-01");
    assert.equal(distanceKm(dmi, dmi), 0);
    assert.equal(distanceKm(dmi, pku), distanceKm(pku, dmi));
    assert.ok(distanceKm(dmi, pku) <= distanceKm(dmi, dri) + distanceKm(dri, pku) + 1e-9);
  });

  test("the two Pekanbaru stations are close but not the same place", () => {
    const km = distanceKm(station("PKU-01"), station("PKU-02"));
    assert.ok(km > 5 && km < 20, `${km} km`);
  });
});

describe("time helpers", () => {
  test("the unit constants line up", () => {
    assert.equal(HOUR, 60 * MINUTE);
    assert.equal(DAY, 24 * HOUR);
  });

  test("wibHour is UTC+7 without daylight saving", () => {
    assert.equal(wibHour(SIM_START), 5);
    assert.equal(wibHour(Date.UTC(2026, 11, 2, 17, 0)), 0);
    assert.equal(wibHour(Date.UTC(2026, 11, 2, 16, 59)), 23);
    assert.equal(wibHour(Date.UTC(2026, 5, 15, 12, 30)), 19);
  });

  test("clock and dayClock format WIB times in Bahasa Indonesia", () => {
    assert.equal(clock(SIM_START), "05.00");
    assert.equal(clock(SIM_START + 16 * HOUR + 40 * MINUTE), "21.40");
    assert.equal(dayClock(SIM_START), "Kam, 3 Des · 05.00 WIB");
  });
});

describe("number helpers", () => {
  test("round, clamp and litres", () => {
    assert.equal(round(92.44, 1), 92.4);
    assert.equal(round(130.47), 130);
    assert.equal(clamp(1.4, 0.01, 0.99), 0.99);
    assert.equal(clamp(-1, 0.01, 0.99), 0.01);
    assert.equal(clamp(0.5, 0.01, 0.99), 0.5);
    assert.equal(litres(92.4), "92 L");
    assert.equal(litres(1234.5), "1.235 L");
  });
});
