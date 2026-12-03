import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { WATCH_LABEL, foldRiskMemory, type OwnerRiskRow, type WatchStatus } from "../memory.ts";
import type { PastCase, Ruling } from "../types.ts";
import { HOUR } from "../util.ts";
import { T0, pastCase } from "./helpers.ts";

const confirmed: Ruling = { decision: "CONFIRMED", note: "Drum ditemukan", at: T0 + 30 * HOUR };
const dismissed: Ruling = { decision: "DISMISSED", note: "Armada sah", at: T0 + 30 * HOUR };

function rowOf(rows: OwnerRiskRow[], ownerId: string): OwnerRiskRow {
  const row = rows.find((r) => r.ownerId === ownerId);
  assert.ok(row, `no row for ${ownerId}`);
  return row;
}

function statusOf(...cases: PastCase[]): WatchStatus {
  const rows = foldRiskMemory(cases);
  assert.equal(rows.length, 1);
  return rows[0].watchStatus;
}

describe("foldRiskMemory watch status", () => {
  test("LOW when the investigator only ever allowed", () => {
    assert.equal(statusOf(pastCase({ signalId: "SIG-0001", ownerId: "O-A", action: "ALLOW", closedAt: T0 })), "LOW");
  });

  test("WATCH after a VERIFY finding nobody has cleared", () => {
    assert.equal(statusOf(pastCase({ signalId: "SIG-0001", ownerId: "O-A", action: "VERIFY", closedAt: T0 })), "WATCH");
  });

  test("SUSPECTED while a BLOCK_QR finding awaits an officer", () => {
    assert.equal(statusOf(pastCase({ signalId: "SIG-0001", ownerId: "O-A", action: "BLOCK_QR", closedAt: T0 })), "SUSPECTED");
  });

  test("CONFIRMED_RISK once an officer confirms any finding", () => {
    assert.equal(
      statusOf(pastCase({ signalId: "SIG-0001", ownerId: "O-A", action: "BLOCK_QR", closedAt: T0, ruling: confirmed })),
      "CONFIRMED_RISK",
    );
    assert.equal(
      statusOf(pastCase({ signalId: "SIG-0001", ownerId: "O-A", action: "VERIFY", closedAt: T0, ruling: confirmed })),
      "CONFIRMED_RISK",
    );
  });

  test("CLEARED when an officer dismissed the findings", () => {
    assert.equal(
      statusOf(pastCase({ signalId: "SIG-0001", ownerId: "O-A", action: "BLOCK_QR", closedAt: T0, ruling: dismissed })),
      "CLEARED",
    );
    assert.equal(
      statusOf(
        pastCase({ signalId: "SIG-0001", ownerId: "O-A", action: "VERIFY", closedAt: T0, ruling: dismissed }),
        pastCase({ signalId: "SIG-0002", ownerId: "O-A", action: "VERIFY", closedAt: T0 + HOUR }),
      ),
      "CLEARED",
      "a dismissal outranks a later open VERIFY",
    );
  });

  test("priority: confirmed > open block > dismissed > verify > low", () => {
    const at = (h: number) => T0 + h * HOUR;
    assert.equal(
      statusOf(
        pastCase({ signalId: "SIG-0001", ownerId: "O-A", action: "BLOCK_QR", closedAt: at(1), ruling: confirmed }),
        pastCase({ signalId: "SIG-0002", ownerId: "O-A", action: "ALLOW", closedAt: at(2), ruling: dismissed }),
        pastCase({ signalId: "SIG-0003", ownerId: "O-A", action: "BLOCK_QR", closedAt: at(3) }),
      ),
      "CONFIRMED_RISK",
    );
    assert.equal(
      statusOf(
        pastCase({ signalId: "SIG-0001", ownerId: "O-A", action: "VERIFY", closedAt: at(1), ruling: dismissed }),
        pastCase({ signalId: "SIG-0002", ownerId: "O-A", action: "BLOCK_QR", closedAt: at(2) }),
      ),
      "SUSPECTED",
    );
  });

  test("every status has a label", () => {
    assert.deepEqual(Object.keys(WATCH_LABEL).sort(), ["CLEARED", "CONFIRMED_RISK", "LOW", "SUSPECTED", "WATCH"]);
  });
});

describe("foldRiskMemory rows", () => {
  const cases: PastCase[] = [
    // Deliberately out of order: the fold sorts by closedAt.
    pastCase({ signalId: "SIG-0005", ownerId: "O-A", action: "BLOCK_QR", closedAt: T0 + 5 * HOUR, riskScore: 0.75, flags: ["TANK_OVERFILL", "QUOTA_BREACH"] }),
    pastCase({ signalId: "SIG-0001", ownerId: "O-A", action: "VERIFY", closedAt: T0 + HOUR, riskScore: 0.4, ruling: confirmed }),
    pastCase({ signalId: "SIG-0003", ownerId: "O-A", action: "BLOCK_QR", closedAt: T0 + 3 * HOUR, riskScore: 0.92, ruling: dismissed }),
    pastCase({ signalId: "SIG-0004", ownerId: "O-A", action: "BLOCK_QR", closedAt: T0 + 4 * HOUR, riskScore: 0.8 }),
    pastCase({ signalId: "SIG-0002", ownerId: "O-B", action: "ALLOW", closedAt: T0 + 2 * HOUR, flags: ["MULTI_QR_OWNER"] }),
  ];

  test("count findings, rulings and open blocks per owner", () => {
    const rows = foldRiskMemory(cases);
    assert.equal(rows.length, 2);
    const a = rowOf(rows, "O-A");
    assert.equal(a.signals, 4);
    assert.equal(a.blockFindings, 3);
    assert.equal(a.verifyFindings, 1);
    assert.equal(a.allowFindings, 0);
    assert.equal(a.confirmed, 1);
    assert.equal(a.dismissed, 1);
    assert.equal(a.openBlocks, 2, "BLOCK_QR findings without a ruling");
    assert.equal(a.maxRisk, 0.92);
    assert.equal(a.watchStatus, "CONFIRMED_RISK");
    assert.equal(a.ownerName, "Pemilik O-A");

    const b = rowOf(rows, "O-B");
    assert.equal(b.signals, 1);
    assert.equal(b.allowFindings, 1);
    assert.equal(b.openBlocks, 0);
    assert.equal(b.watchStatus, "LOW");
  });

  test("remember the latest signal and its flags", () => {
    const a = rowOf(foldRiskMemory(cases), "O-A");
    assert.equal(a.lastSignalId, "SIG-0005");
    assert.deepEqual(a.lastFlags, ["TANK_OVERFILL", "QUOTA_BREACH"]);
  });

  test("a ruling closes an open block", () => {
    const open = rowOf(foldRiskMemory([pastCase({ signalId: "SIG-0009", ownerId: "O-C", action: "BLOCK_QR", closedAt: T0 })]), "O-C");
    assert.equal(open.openBlocks, 1);
    const ruled = rowOf(
      foldRiskMemory([pastCase({ signalId: "SIG-0009", ownerId: "O-C", action: "BLOCK_QR", closedAt: T0, ruling: confirmed })]),
      "O-C",
    );
    assert.equal(ruled.openBlocks, 0);
  });

  test("leave the input alone and handle an empty history", () => {
    const before = cases.map((c) => c.signalId);
    foldRiskMemory(cases);
    assert.deepEqual(cases.map((c) => c.signalId), before);
    assert.deepEqual(foldRiskMemory([]), []);
  });
});
