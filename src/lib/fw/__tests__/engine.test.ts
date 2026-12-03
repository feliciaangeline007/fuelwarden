import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { analyse } from "../analyst.ts";
import { Detector } from "../detector.ts";
import { Engine, httpInvestigator, toPastCase, type InvestigateRequestBody, type Investigator } from "../engine.ts";
import { SIM_START } from "../simulator.ts";
import type { InvestigationResult } from "../types.ts";
import { DAY, HOUR } from "../util.ts";
import { Registry } from "../world.ts";
import { T0, doneCases, firstCaseOf, localInvestigator, runHours, sale, vehicleOf } from "./helpers.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** An investigator that answers after a real timer tick, and records how many run at once. */
function slowInvestigator() {
  const inner = localInvestigator();
  const stats = { inFlight: 0, maxInFlight: 0, calls: 0 };
  const investigator: Investigator = async (body) => {
    stats.calls += 1;
    stats.inFlight += 1;
    stats.maxInFlight = Math.max(stats.maxInFlight, stats.inFlight);
    await new Promise((resolve) => setTimeout(resolve, 2));
    stats.inFlight -= 1;
    return inner(body);
  };
  return { investigator, stats };
}

describe("investigation queue", () => {
  test("idle() resolves at once when nothing is queued", { timeout: 2000 }, async () => {
    const engine = new Engine({ investigator: localInvestigator() });
    await engine.idle();
    engine.tick(3);
    await engine.idle();
  });

  test("idle() waits for every investigation, two at a time, and every case gets a result", { timeout: 10_000 }, async () => {
    const { investigator, stats } = slowInvestigator();
    const engine = new Engine({ investigator });
    engine.tick(36);
    for (const kind of ["RING", "CLONE", "FISHER", "FLEET"] as const) engine.plant(kind);
    engine.tick(36);

    const busy = engine.getState();
    assert.equal(busy.stats.investigating, 2, "two investigations run at once");
    assert.ok(busy.stats.queued >= 1, "the rest wait in the queue");
    assert.ok(busy.cases.some((c) => c.status === "investigating"));

    await engine.idle();
    const s = engine.getState();
    assert.ok(s.cases.length >= 4);
    assert.ok(s.cases.every((c) => c.status === "done" && c.result), "every case has a result");
    assert.equal(stats.maxInFlight, 2);
    assert.equal(stats.calls, s.cases.length);
    assert.equal(s.stats.queued, 0);
    assert.equal(s.stats.investigating, 0);
    assert.equal(s.stats.investigated, s.cases.length);
    assert.equal(s.stats.signals, s.cases.length);
    const actions = s.stats.actions.ALLOW + s.stats.actions.VERIFY + s.stats.actions.BLOCK_QR;
    assert.equal(actions, s.cases.length);
    assert.equal(s.stats.alerts, s.stats.actions.BLOCK_QR);
  });

  test("several idle() callers are all released", { timeout: 10_000 }, async () => {
    const { investigator } = slowInvestigator();
    const engine = new Engine({ investigator });
    engine.tick(36);
    engine.plant("RING");
    engine.tick(36);
    await Promise.all([engine.idle(), engine.idle(), engine.idle()]);
    assert.equal(engine.getState().stats.investigating, 0);
  });

  test("a failed investigation marks its case as an error without stalling the queue", { timeout: 10_000 }, async () => {
    const inner = localInvestigator();
    const engine = new Engine({
      investigator: async (body) => {
        if (body.signal.ownerId === "O-RING-1") throw new Error("Server investigasi mati");
        return inner(body);
      },
    });
    await runHours(engine, 3);
    engine.plant("RING");
    engine.plant("FISHER");
    await runHours(engine, 3);
    const s = engine.getState();
    const failed = s.cases.find((c) => c.signal.ownerId === "O-RING-1");
    assert.ok(failed);
    assert.equal(failed.status, "error");
    assert.equal(failed.error, "Server investigasi mati");
    assert.equal(failed.result, undefined);
    assert.equal(firstCaseOf(engine, "O-NLY-1").status, "done");
    assert.equal(s.stats.investigated, s.cases.length - 1);

    engine.rule(failed.signal.signalId, "CONFIRMED");
    assert.equal(engine.getState(), s, "a case without a verdict cannot be ruled on");
  });
});

describe("rule()", () => {
  test("records the officer's decision and feeds stats and the risk memory", { timeout: 10_000 }, async () => {
    const engine = new Engine({ investigator: localInvestigator() });
    await runHours(engine, 3);
    engine.plant("RING");
    engine.plant("FLEET");
    await runHours(engine, 4);
    const ring = firstCaseOf(engine, "O-RING-1");
    const fleet = firstCaseOf(engine, "O-FLT-1");
    const memoryOf = (ownerId: string) => {
      const row = engine.getState().memory.find((m) => m.ownerId === ownerId);
      assert.ok(row, `no memory row for ${ownerId}`);
      return row;
    };
    assert.equal(memoryOf("O-RING-1").watchStatus, "SUSPECTED");
    assert.equal(memoryOf("O-RING-1").openBlocks, 1);

    let calls = 0;
    const unsubscribe = engine.subscribe(() => {
      calls += 1;
    });
    engine.rule(ring.signal.signalId, "CONFIRMED", "  Ditemukan drum 1.000 L di gudang  ");
    assert.equal(calls, 1, "subscribers hear about the ruling");
    const s = engine.getState();
    const ruled = s.cases.find((c) => c.signal.signalId === ring.signal.signalId);
    assert.deepEqual(ruled?.ruling, { decision: "CONFIRMED", note: "Ditemukan drum 1.000 L di gudang", at: s.now });
    assert.equal(s.stats.confirmed, 1);
    assert.equal(s.stats.dismissed, 0);
    assert.equal(memoryOf("O-RING-1").watchStatus, "CONFIRMED_RISK");
    assert.equal(memoryOf("O-RING-1").confirmed, 1);
    assert.equal(memoryOf("O-RING-1").openBlocks, 0);

    engine.rule(fleet.signal.signalId, "DISMISSED", "x".repeat(300));
    assert.equal(engine.getState().stats.dismissed, 1);
    assert.equal(memoryOf("O-FLT-1").watchStatus, "CLEARED");
    const fleetNow = engine.getState().cases.find((c) => c.signal.signalId === fleet.signal.signalId);
    assert.ok(fleetNow);
    assert.equal(fleetNow.ruling?.note.length, 200, "notes are capped at 200 characters");
    assert.equal(toPastCase(fleetNow)?.ruling?.decision, "DISMISSED", "rulings travel with the case into the learning tools");

    const before = engine.getState();
    engine.rule("SIG-9999", "CONFIRMED");
    assert.equal(engine.getState(), before, "an unknown signal is ignored");
    unsubscribe();
    engine.setSpeed(2);
    assert.equal(calls, 2, "no calls after unsubscribing");
  });

  test("memory is sorted by highest risk first", { timeout: 10_000 }, async () => {
    const engine = new Engine({ investigator: localInvestigator() });
    await runHours(engine, 3);
    engine.plant("RING");
    engine.plant("FISHER");
    await runHours(engine, 3);
    const risks = engine.getState().memory.map((m) => m.maxRisk);
    assert.ok(risks.length >= 2);
    assert.deepEqual(risks, [...risks].sort((a, b) => b - a));
  });
});

describe("store and controls", () => {
  test("getState is stable between changes, as useSyncExternalStore requires", () => {
    const engine = new Engine({ investigator: localInvestigator() });
    const a = engine.getState();
    assert.equal(engine.getState(), a);
    let calls = 0;
    const unsubscribe = engine.subscribe(() => {
      calls += 1;
    });
    engine.tick();
    assert.notEqual(engine.getState(), a);
    assert.ok(calls >= 1);
    const b = engine.getState();
    assert.equal(engine.getState(), b);
    unsubscribe();
    const before = calls;
    engine.setSpeed(4);
    assert.equal(calls, before);
    assert.equal(engine.getState().speed, 4);
  });

  test("tick, warmUp and the clock", () => {
    const engine = new Engine({ investigator: localInvestigator() });
    assert.equal(engine.getState().now, SIM_START);
    engine.tick(12);
    assert.equal(engine.getState().now, SIM_START + HOUR);
    engine.warmUp(2);
    assert.equal(engine.getState().now, SIM_START + 3 * HOUR);
    assert.ok(engine.getState().stats.transactions > 0);
  });

  test("mode and AI status", () => {
    const engine = new Engine({ investigator: localInvestigator() });
    assert.equal(engine.getState().mode, "offline");
    assert.equal(engine.getState().aiAvailable, false);
    engine.setAiStatus(true, "anthropic/claude-sonnet-5.5");
    assert.equal(engine.getState().aiAvailable, true);
    assert.equal(engine.getState().model, "anthropic/claude-sonnet-5.5");
    assert.equal(engine.getState().mode, "ai", "AI becomes the default once it is available");
    engine.setMode("offline");
    assert.equal(engine.getState().mode, "offline");
    engine.setAiStatus(false);
    assert.equal(engine.getState().aiAvailable, false);
    assert.equal(engine.getState().mode, "offline");
  });

  test("play and pause", () => {
    const engine = new Engine({ investigator: localInvestigator() });
    engine.play();
    engine.play();
    assert.equal(engine.getState().running, true);
    engine.pause();
    assert.equal(engine.getState().running, false, "one pause stops it, even after two plays");
  });

  test("the feed, station activity, travel links and planted list", { timeout: 10_000 }, async () => {
    const engine = new Engine({ investigator: localInvestigator() });
    await runHours(engine, 2);
    const plantedAt = engine.getState().now;
    engine.plant("RING");
    const p = engine.getState().planted[0];
    assert.deepEqual(
      { kind: p.kind, n: p.n, ownerId: p.ownerId, at: p.at },
      { kind: "RING", n: 1, ownerId: "O-RING-1", at: plantedAt },
    );
    await runHours(engine, 2);
    const s = engine.getState();

    assert.ok(s.feed.length > 0 && s.feed.length <= 60);
    for (let i = 1; i < s.feed.length; i++) assert.ok(s.feed[i - 1].tx.ts >= s.feed[i].tx.ts, "newest first");
    const ringItem = s.feed.find((f) => f.tx.qrId === "QR-R1-4" && f.tx.stationId === "DMI-01");
    assert.ok(ringItem, "the ring's last sale is in the feed");
    assert.equal(ringItem.ownerId, "O-RING-1");
    assert.equal(ringItem.town, "Dumai");
    assert.equal(ringItem.plate, vehicleOf(engine.registry, "QR-R1-4").plate);
    assert.ok(ringItem.flags.includes("IMPOSSIBLE_TRAVEL") && ringItem.flags.includes("PLATE_MISMATCH"));
    assert.match(ringItem.vehicleLabel, /L300/);

    assert.ok(s.travel.some((t) => t.qrId === "QR-R1-4" && t.from === "PKU-01" && t.to === "DMI-01"));
    assert.ok(s.stations["DRI-01"].lastFlaggedTs > 0);
    assert.ok(s.stations["DRI-01"].lastTs >= s.stations["DRI-01"].lastFlaggedTs);
  });
});

describe("request bodies", () => {
  test("carry the seed, the mode, the signal and a focused snapshot", { timeout: 10_000 }, async () => {
    const bodies: InvestigateRequestBody[] = [];
    const inner = localInvestigator();
    const engine = new Engine({
      investigator: (body) => {
        bodies.push(body);
        return inner(body);
      },
    });
    await runHours(engine, 3);
    engine.plant("FISHER");
    await runHours(engine, 2);
    engine.setMode("ai");
    engine.plant("RING");
    await runHours(engine, 3);

    const fisher = bodies.find((b) => b.signal.ownerId === "O-NLY-1");
    const ring = bodies.find((b) => b.signal.ownerId === "O-RING-1");
    assert.ok(fisher && ring);
    assert.equal(fisher.seed, engine.seed);
    assert.equal(fisher.mode, "offline");
    assert.equal(ring.mode, "ai", "the mode at the time of the request");
    assert.equal(ring.snapshot.now, ring.signal.closedAt, "investigated as soon as the window closes");

    const ringQrs = new Set(engine.registry.vehiclesOf("O-RING-1").map((v) => v.qrId));
    const own = ring.snapshot.transactions.filter((t) => ringQrs.has(t.qrId));
    assert.equal(own.length, 6, "every sale of the owner");
    for (const t of ring.snapshot.transactions) {
      const age = ring.snapshot.now - t.ts;
      assert.ok(age >= 0, "nothing from the future");
      assert.ok(ringQrs.has(t.qrId) ? age <= 2 * DAY : ring.signal.stationIds.includes(t.stationId) && age < DAY, `${t.txId} does not belong in the snapshot`);
    }
    assert.ok(ring.snapshot.pastCases.some((c) => c.signalId === fisher.signal.signalId), "earlier finished cases");
    assert.ok(!ring.snapshot.pastCases.some((c) => c.signalId === ring.signal.signalId), "not the case itself");
  });
});

describe("httpInvestigator", () => {
  const registry = new Registry();
  const truck = vehicleOf(registry, registry.background.quirks.auxTank);
  const tx = sale(truck, T0, truck.homeStationId, 150);
  const det = new Detector(registry);
  det.ingest(tx);
  const [signal] = det.advance(T0 + HOUR);
  const body: InvestigateRequestBody = { seed: registry.seed, mode: "ai", signal, snapshot: { now: T0 + HOUR, transactions: [tx], pastCases: [] } };

  test("falls back to the in-browser analyst when the request fails", async () => {
    globalThis.fetch = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    const r = await httpInvestigator(registry)(body);
    assert.equal(r.mode, "offline");
    assert.match(r.fallbackReason ?? "", /fetch failed/);
    assert.match(r.fallbackReason ?? "", /dianalisis di browser/);
    assert.deepEqual(r.verdict, analyse({ registry, snapshot: body.snapshot }, signal).verdict);
  });

  test("falls back when the server answers with an error status", async () => {
    globalThis.fetch = (async () => new Response("{}", { status: 503 })) as typeof fetch;
    const r = await httpInvestigator(registry)(body);
    assert.equal(r.mode, "offline");
    assert.match(r.fallbackReason ?? "", /HTTP 503/);
  });

  test("posts the body as JSON and returns the server's result as is", async () => {
    const server: InvestigationResult = {
      verdict: { signalId: signal.signalId, ownerId: signal.ownerId, action: "ALLOW", riskScore: 0.05, headline: "Dari server", evidence: [], qrIdsToBlock: [] },
      mode: "ai",
      model: "anthropic/claude-sonnet-5.5",
      toolTrail: [],
      latencyMs: 1234,
    };
    let seen: { url: string; init?: RequestInit } | undefined;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen = { url: String(input), init };
      return new Response(JSON.stringify(server), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const r = await httpInvestigator(registry)(body);
    assert.deepEqual(r, server);
    assert.ok(seen);
    assert.equal(seen.url, "/api/investigate");
    assert.equal(seen.init?.method, "POST");
    assert.deepEqual(seen.init?.headers, { "content-type": "application/json" });
    assert.deepEqual(JSON.parse(String(seen.init?.body)), JSON.parse(JSON.stringify(body)));
  });

  test("is the Engine's default investigator, so a dead server still yields verdicts", { timeout: 10_000 }, async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    const engine = new Engine();
    await runHours(engine, 3);
    engine.plant("CLONE");
    await runHours(engine, 3);
    const c = firstCaseOf(engine, "O-CLN-1");
    assert.equal(c.result?.mode, "offline");
    assert.match(c.result?.fallbackReason ?? "", /dianalisis di browser/);
    assert.equal(c.result?.verdict.action, "BLOCK_QR");
    assert.equal(calls, doneCases(engine).length);
  });
});
