// Shared domain types. Everything here is plain data so it can travel between
// the browser (stream processor) and the Vercel Function (investigation agent).

export type VehicleClass = "PRIVATE_CAR" | "PUBLIC_TRANSPORT" | "TRUCK" | "BOAT";

export type OwnerKind = "PERSON" | "COMPANY";

export interface Station {
  id: string;
  name: string;
  town: string;
  lat: number;
  lng: number;
  operators: string[];
}

export interface Owner {
  id: string;
  name: string;
  kind: OwnerKind;
  /** Masked national ID (persons) or business ID (companies). */
  idNumber: string;
  phoneMasked: string;
  /** Days since the owner registered for subsidised fuel. */
  registeredDaysAgo: number;
  /** Companies only: registered as a logistics fleet with the regulator. */
  registeredFleet?: boolean;
  occupation: string;
}

export interface Vehicle {
  qrId: string;
  plate: string;
  ownerId: string;
  vclass: VehicleClass;
  model: string;
  tankL: number;
  /** An extra tank approved in the roadworthiness test (uji KIR). */
  auxTankL?: number;
  kirValidUntil?: string;
  homeStationId: string;
}

export interface Letter {
  id: string;
  holderId: string;
  /** The QR code the letter's purchases are recorded against. */
  qrId: string;
  issuer: string;
  purpose: "NELAYAN" | "PETANI";
  dailyQuotaL: number;
  validUntil: string;
  note: string;
}

export interface Transaction {
  txId: string;
  ts: number;
  stationId: string;
  operatorId: string;
  qrId: string;
  /** Plate read by the station's ALPR camera. */
  plateRead: string;
  plateConfidence: number;
  volumeL: number;
  jerrycan: boolean;
  letterId?: string;
}

export const FLAGS = [
  "QUOTA_BREACH",
  "TANK_OVERFILL",
  "RAPID_REFILL",
  "IMPOSSIBLE_TRAVEL",
  "PLATE_MISMATCH",
  "MULTI_QR_OWNER",
  "JERRYCAN",
] as const;

export type Flag = (typeof FLAGS)[number];

export interface FlagHit {
  flag: Flag;
  qrId: string;
  txId: string;
  detail: string;
}

export interface Signal {
  signalId: string;
  ownerId: string;
  ownerName: string;
  qrIds: string[];
  txIds: string[];
  stationIds: string[];
  flags: Flag[];
  hits: FlagHit[];
  totalVolumeL: number;
  windowStart: number;
  windowEnd: number;
  closedAt: number;
  summary: string;
}

export type Action = "ALLOW" | "VERIFY" | "BLOCK_QR";

export type Stance = "incriminating" | "exculpatory" | "neutral";

export interface EvidenceItem {
  text: string;
  stance: Stance;
}

export interface Verdict {
  signalId: string;
  ownerId: string;
  action: Action;
  riskScore: number;
  headline: string;
  evidence: EvidenceItem[];
  qrIdsToBlock: string[];
}

export interface ToolCallRecord {
  tool: string;
  input: unknown;
  ms: number;
}

export interface Alert {
  alertId: string;
  signalId: string;
  action: Action;
  riskScore: number;
  headline: string;
  sentAt: number;
}

export type Decision = "CONFIRMED" | "DISMISSED";

export interface Ruling {
  decision: Decision;
  note: string;
  at: number;
}

export type InvestigationMode = "ai" | "offline";

export interface InvestigationResult {
  verdict: Verdict;
  mode: InvestigationMode;
  model?: string;
  toolTrail: ToolCallRecord[];
  alert?: Alert;
  latencyMs: number;
  /** Why the server answered with the offline analyst when AI was requested. */
  fallbackReason?: string;
}

/** A finished (or pending) investigation as the dashboard keeps it. */
export interface CaseRecord {
  signal: Signal;
  status: "investigating" | "done" | "error";
  result?: InvestigationResult;
  ruling?: Ruling;
  error?: string;
}

/** What a past case looks like to the agent's tools. */
export interface PastCase {
  signalId: string;
  ownerId: string;
  ownerName: string;
  flags: Flag[];
  action: Action;
  riskScore: number;
  headline: string;
  closedAt: number;
  ruling?: Ruling;
}
