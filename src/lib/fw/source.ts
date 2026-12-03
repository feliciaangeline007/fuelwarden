// What the dashboard reads from. The in-browser simulation (Engine) is one
// source; a live source (for example one fed by a Kafka topic) can implement
// the same interface and the dashboard components stay unchanged.

import type { EngineState } from "./engine.ts";
import type { Planted } from "./simulator.ts";
import type { Decision, InvestigationMode } from "./types.ts";
import type { ScenarioKind } from "./world.ts";

export interface DashboardSource {
  /** "simulation" runs in the browser; "live" mirrors an external stream. */
  readonly kind: "simulation" | "live";
  subscribe(listener: () => void): () => void;
  getState(): EngineState;
  /** Begin producing state (idempotent; React may call it twice in development). */
  start(): void;
  stop(): void;
  play(): void;
  pause(): void;
  setSpeed(speed: number): void;
  setMode(mode: InvestigationMode): void;
  /** Inject a demo scenario; the Try-it panel shows who was planted. */
  plant(kind: ScenarioKind): Planted;
  rule(signalId: string, decision: Decision, note?: string): void;
}
