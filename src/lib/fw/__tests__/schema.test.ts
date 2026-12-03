import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { Engine, type InvestigateRequestBody } from "../engine.ts";
import { InvestigateRequestSchema } from "../schema.ts";
import { FLAGS } from "../types.ts";
import { doneCases, localInvestigator, runHours } from "./helpers.ts";

/** What actually travels over the wire: undefined fields disappear. */
const wire = (body: InvestigateRequestBody): InvestigateRequestBody => JSON.parse(JSON.stringify(body));

/** The same body with every sale timestamp rounded to a whole millisecond. */
const wholeMs = (body: InvestigateRequestBody): InvestigateRequestBody => ({
  ...body,
  snapshot: { ...body.snapshot, transactions: body.snapshot.transactions.map((t) => ({ ...t, ts: Math.round(t.ts) })) },
});

const bodies: InvestigateRequestBody[] = [];

before(async () => {
  const inner = localInvestigator();
  const engine = new Engine({
    investigator: (body) => {
      bodies.push(wire(body));
      return inner(body);
    },
  });
  await runHours(engine, 3);
  for (const kind of ["RING", "CLONE", "FISHER", "FLEET"] as const) engine.plant(kind);
  await runHours(engine, 4);
  doneCases(engine).forEach((c, i) =>
    engine.rule(c.signal.signalId, i % 2 ? "DISMISSED" : "CONFIRMED", `Catatan petugas ${i}`),
  );
  engine.plant("RING");
  engine.plant("FISHER");
  await runHours(engine, 3);
});

describe("InvestigateRequestSchema and the bodies the Engine builds", () => {
  test("the captured bodies cover the interesting shapes", () => {
    assert.ok(bodies.length >= 6, `${bodies.length} bodies`);
    assert.ok(bodies.some((b) => b.signal.flags.length >= 5), "a ring or clone signal with many flags");
    assert.ok(bodies.some((b) => b.snapshot.transactions.some((t) => t.jerrycan && t.letterId)), "a jerry-can sale with a letter");
    assert.ok(bodies.some((b) => b.snapshot.pastCases.some((c) => c.ruling)), "an earlier case with an officer ruling");
    for (const b of bodies) {
      assert.ok(b.snapshot.transactions.length <= 3000);
      assert.ok(b.snapshot.pastCases.length <= 300);
    }
  });

  test(
    "accepts every request body the Engine actually builds",
    () => {
      for (const b of bodies) {
        const parsed = InvestigateRequestSchema.safeParse(b);
        assert.ok(parsed.success, `${b.signal.signalId}: ${parsed.error?.issues[0]?.path.join(".")} ${parsed.error?.issues[0]?.message}`);
      }
    },
  );

  test("accepts the Engine's bodies once sale timestamps are whole milliseconds, without dropping anything", () => {
    for (const b of bodies.map(wholeMs)) {
      const parsed = InvestigateRequestSchema.safeParse(b);
      assert.ok(parsed.success, `${b.signal.signalId}: ${JSON.stringify(parsed.error?.issues[0])}`);
      assert.deepEqual(parsed.data, b, "the server sees exactly what the browser sent");
    }
  });
});

describe("InvestigateRequestSchema rejects", () => {
  const base = () => {
    const ring = bodies.find((b) => b.signal.ownerId === "O-RING-1");
    assert.ok(ring);
    return structuredClone(wholeMs(ring));
  };
  const variant = (edit: (b: InvestigateRequestBody) => void): unknown => {
    const b = base();
    edit(b);
    return b;
  };
  const rejects = (what: string, body: unknown) => {
    assert.equal(InvestigateRequestSchema.safeParse(body).success, false, `${what} should be rejected`);
  };

  test("the base body is valid", () => {
    assert.ok(InvestigateRequestSchema.safeParse(base()).success);
  });

  test("anything that is not a request object", () => {
    rejects("null", null);
    rejects("a string", "investigate");
    rejects("an array", []);
    rejects("an empty object", {});
  });

  test("oversized collections", () => {
    rejects("3001 transactions", variant((b) => {
      const t = b.snapshot.transactions[0];
      b.snapshot.transactions = Array.from({ length: 3001 }, (_, i) => ({ ...t, txId: `TX-${i}` }));
    }));
    rejects("301 past cases", variant((b) => {
      b.snapshot.pastCases = Array.from({ length: 301 }, (_, i) => ({
        signalId: `SIG-${i}`, ownerId: "O-0001", ownerName: "A", flags: [], action: "ALLOW", riskScore: 0.1, headline: "", closedAt: 0,
      }));
    }));
    rejects("9 stations", variant((b) => {
      b.signal.stationIds = Array.from({ length: 9 }, (_, i) => `ST-${i}`);
    }));
    rejects("101 hits", variant((b) => {
      b.signal.hits = Array.from({ length: 101 }, () => ({ ...b.signal.hits[0] }));
    }));
    rejects("21 QR codes", variant((b) => {
      b.signal.qrIds = Array.from({ length: 21 }, (_, i) => `QR-${i}`);
    }));
    rejects("8 flags", variant((b) => {
      b.signal.flags = [...FLAGS, FLAGS[0]];
    }));
  });

  test("oversized text", () => {
    rejects("a 6001-character summary", variant((b) => {
      b.signal.summary = "x".repeat(6001);
    }));
    rejects("an 81-character owner name", variant((b) => {
      b.signal.ownerName = "x".repeat(81);
    }));
    rejects("a 41-character ID", variant((b) => {
      b.signal.signalId = "S".repeat(41);
    }));
    rejects("a 201-character hit detail", variant((b) => {
      b.signal.hits[0].detail = "x".repeat(201);
    }));
    rejects("a 25-character plate read", variant((b) => {
      b.snapshot.transactions[0].plateRead = "x".repeat(25);
    }));
  });

  test("invalid values", () => {
    rejects("an unknown mode", variant((b) => {
      b.mode = "turbo" as never;
    }));
    rejects("a fractional seed", variant((b) => {
      b.seed = 1.5;
    }));
    rejects("a missing seed", variant((b) => {
      delete (b as Partial<InvestigateRequestBody>).seed;
    }));
    rejects("an unknown flag", variant((b) => {
      b.signal.flags = ["FUEL_THEFT" as never];
    }));
    rejects("an empty transaction ID", variant((b) => {
      b.snapshot.transactions[0].txId = "";
    }));
    rejects("a camera confidence above 1", variant((b) => {
      b.snapshot.transactions[0].plateConfidence = 1.5;
    }));
    rejects("a negative volume", variant((b) => {
      b.snapshot.transactions[0].volumeL = -1;
    }));
    rejects("an absurd volume", variant((b) => {
      b.snapshot.transactions[0].volumeL = 2001;
    }));
    rejects("a jerry-can flag that is not a boolean", variant((b) => {
      b.snapshot.transactions[0].jerrycan = "ya" as never;
    }));
  });

  test("invalid past cases", () => {
    const withPast = (edit: (c: InvestigateRequestBody["snapshot"]["pastCases"][number]) => void) =>
      variant((b) => {
        const c = { signalId: "SIG-0001", ownerId: "O-0001", ownerName: "A", flags: ["JERRYCAN" as const], action: "ALLOW" as const,
          riskScore: 0.1, headline: "h", closedAt: 0, ruling: { decision: "DISMISSED" as const, note: "ok", at: 0 } };
        edit(c);
        b.snapshot.pastCases = [c];
      });
    assert.ok(InvestigateRequestSchema.safeParse(withPast(() => {})).success, "the past case template is valid");
    rejects("a risk score above 1", withPast((c) => {
      c.riskScore = 1.2;
    }));
    rejects("an unknown action", withPast((c) => {
      c.action = "ARREST" as never;
    }));
    rejects("an unknown ruling", withPast((c) => {
      if (c.ruling) c.ruling.decision = "MAYBE" as never;
    }));
    rejects("a 201-character officer note", withPast((c) => {
      if (c.ruling) c.ruling.note = "x".repeat(201);
    }));
    rejects("a 401-character headline", withPast((c) => {
      c.headline = "x".repeat(401);
    }));
  });
});
