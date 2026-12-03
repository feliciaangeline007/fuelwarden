// The records FuelWarden writes to Kafka. A pump's QR scan returns the
// registered vehicle, so every sale is enriched at the source with the
// registry fields the Flink rules need (tank, daily limit, owner, station
// coordinates). Flink then needs no lookup join to evaluate the rules.

import type { Transaction } from "../fw/types.ts";
import { DAILY_LIMIT_L, type Registry, type ScenarioKind } from "../fw/world.ts";

/** Value of a record on the `fuel_transactions` topic (Avro: schemas/fuel_transaction.avsc). */
export interface FuelTransactionEvent {
  tx_id: string;
  qr_id: string;
  owner_id: string;
  owner_name: string;
  owner_kind: string;
  registered_plate: string;
  vehicle_class: string;
  tank_l: number;
  aux_tank_l: number;
  daily_limit_l: number;
  station_id: string;
  station_town: string;
  station_lat: number;
  station_lng: number;
  operator_id: string;
  plate_read: string;
  plate_confidence: number;
  volume_l: number;
  jerrycan: boolean;
  letter_id: string | null;
  event_time: number;
}

/** Value of a record on the `simulate_requests` topic. */
export interface SimulateRequestEvent {
  request_id: string;
  kind: ScenarioKind;
  requested_at: number;
}

/** Value of a record on the `officer_decisions` topic. */
export interface OfficerDecisionEvent {
  signal_id: string;
  owner_id: string;
  decision: "CONFIRMED" | "DISMISSED";
  note: string;
  decided_at: number;
}

export const TOPICS = {
  transactions: "fuel_transactions",
  simulate: "simulate_requests",
  rulings: "officer_rulings",
  cases: "cases",
} as const;

/** Enrich one simulated sale with what the pump's QR lookup knows. */
export function toEvent(registry: Registry, tx: Transaction): FuelTransactionEvent {
  const v = registry.vehicle(tx.qrId);
  if (!v) throw new Error(`Unknown QR ${tx.qrId}`);
  const owner = registry.owner(v.ownerId);
  const station = registry.station(tx.stationId);
  if (!owner || !station) throw new Error(`Registry is missing owner or station for ${tx.txId}`);
  const letter = registry.letterFor(tx.qrId);
  const dailyLimit = tx.jerrycan ? letter?.dailyQuotaL ?? 0 : DAILY_LIMIT_L[v.vclass];
  return {
    tx_id: tx.txId,
    qr_id: tx.qrId,
    owner_id: owner.id,
    owner_name: owner.name,
    owner_kind: owner.kind,
    registered_plate: v.plate,
    vehicle_class: v.vclass,
    tank_l: v.tankL,
    aux_tank_l: v.auxTankL ?? 0,
    daily_limit_l: dailyLimit,
    station_id: station.id,
    station_town: station.town,
    station_lat: station.lat,
    station_lng: station.lng,
    operator_id: tx.operatorId,
    plate_read: tx.plateRead,
    plate_confidence: tx.plateConfidence,
    volume_l: tx.volumeL,
    jerrycan: tx.jerrycan,
    letter_id: tx.letterId ?? null,
    // Avro long: the simulator's timestamps carry fractional milliseconds.
    event_time: Math.round(tx.ts),
  };
}

/** The reverse mapping, used when the live dashboard and the MCP tools read the topic back. */
export function fromEvent(e: FuelTransactionEvent): Transaction {
  return {
    txId: e.tx_id,
    ts: e.event_time,
    stationId: e.station_id,
    operatorId: e.operator_id,
    qrId: e.qr_id,
    plateRead: e.plate_read,
    plateConfidence: e.plate_confidence,
    volumeL: e.volume_l,
    jerrycan: e.jerrycan,
    letterId: e.letter_id ?? undefined,
  };
}
