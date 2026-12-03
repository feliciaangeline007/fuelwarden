// Shared fixtures for the FuelWarden test suite. Not a test file itself: the
// runner only picks up *.test.ts.

import assert from "node:assert/strict";
import { analyse } from "../analyst.ts";
import type { Engine, Investigator } from "../engine.ts";
import { SIM_START } from "../simulator.ts";
import type { CaseRecord, PastCase, Transaction, Vehicle, VehicleClass } from "../types.ts";
import { HOUR } from "../util.ts";
import { Registry } from "../world.ts";

/** A quiet daytime moment on the first simulated day: Kamis 3 Des, 07.00 WIB. */
export const T0 = SIM_START + 2 * HOUR;

let txSeq = 0;

/** One sale on vehicle `v`, read cleanly by the camera unless `over` says otherwise. */
export function sale(
  v: Vehicle,
  ts: number,
  stationId: string,
  volumeL: number,
  over: Partial<Transaction> = {},
): Transaction {
  txSeq += 1;
  return {
    txId: `TX-T${String(txSeq).padStart(5, "0")}`,
    ts,
    stationId,
    operatorId: `${stationId}/A`,
    qrId: v.qrId,
    plateRead: v.plate,
    plateConfidence: 0.95,
    volumeL,
    jerrycan: false,
    ...over,
  };
}

/** A background vehicle with no deliberate quirk whose owner holds no other QR code. */
export function plainVehicle(registry: Registry, vclass: VehicleClass, tankL?: number): Vehicle {
  const { quirks } = registry.background;
  const v = registry.background.vehicles.find(
    (x) =>
      x.vclass === vclass &&
      (tankL === undefined || x.tankL === tankL) &&
      x.qrId !== quirks.modifiedTank &&
      x.qrId !== quirks.auxTank &&
      !x.auxTankL &&
      registry.vehiclesOf(x.ownerId).length === 1,
  );
  assert.ok(v, `no plain ${vclass} with a ${tankL ?? "any"} L tank in the registry`);
  return v;
}

/** The registry vehicle for a QR code, failing the test if it is missing. */
export function vehicleOf(registry: Registry, qrId: string): Vehicle {
  const v = registry.vehicle(qrId);
  assert.ok(v, `vehicle ${qrId} is not in the registry`);
  return v;
}

/**
 * Advance the engine one five-minute step at a time and let every queued
 * investigation finish before the next step, so cases resolve in stream order.
 */
export async function runHours(engine: Engine, hours: number, afterStep?: () => void): Promise<void> {
  for (let i = 0; i < Math.round(hours * 12); i++) {
    engine.tick();
    await engine.idle();
    afterStep?.();
  }
}

/** Finished cases, oldest first. */
export function doneCases(engine: Engine, pred: (c: CaseRecord) => boolean = () => true): CaseRecord[] {
  return [...engine.getState().cases].reverse().filter((c) => c.status === "done" && pred(c));
}

/** The first finished case for an owner, failing the test if there is none. */
export function firstCaseOf(engine: Engine, ownerId: string): CaseRecord {
  const c = doneCases(engine, (x) => x.signal.ownerId === ownerId)[0];
  assert.ok(c, `no finished case for ${ownerId}`);
  return c;
}

/** Investigates in-process with the offline analyst, like runInvestigation, without loading the AI SDK. */
export function localInvestigator(): Investigator {
  const registries = new Map<number, Registry>();
  return async (body) => {
    let registry = registries.get(body.seed);
    if (!registry) {
      registry = new Registry(body.seed);
      registries.set(body.seed, registry);
    }
    const out = analyse({ registry, snapshot: body.snapshot }, body.signal);
    return { verdict: out.verdict, mode: "offline", toolTrail: out.toolTrail, alert: out.alert, latencyMs: 0 };
  };
}

/** A past case for the learning tools, with sensible defaults. */
export function pastCase(
  over: Partial<PastCase> & Pick<PastCase, "signalId" | "ownerId" | "action" | "closedAt">,
): PastCase {
  return {
    ownerName: `Pemilik ${over.ownerId}`,
    flags: ["TANK_OVERFILL"],
    riskScore: over.action === "BLOCK_QR" ? 0.8 : over.action === "VERIFY" ? 0.45 : 0.1,
    headline: `Temuan ${over.signalId}`,
    ...over,
  };
}
