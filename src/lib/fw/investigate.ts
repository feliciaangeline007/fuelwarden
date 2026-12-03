// One entry point for an investigation, used by the API route and the replay
// script: the Claude agent when it is available and asked for, otherwise (or
// when it fails) the offline analyst over the same tools.

import { analyse } from "./analyst.ts";
import { aiAvailable, runAgent } from "./agent.ts";
import type { InvestigationMode, InvestigationResult, Signal } from "./types.ts";
import type { Snapshot } from "./tools.ts";
import { Registry } from "./world.ts";

const registries = new Map<number, Registry>();

export function registryFor(seed: number): Registry {
  let r = registries.get(seed);
  if (!r) {
    r = new Registry(seed);
    registries.set(seed, r);
  }
  return r;
}

export async function runInvestigation(args: {
  seed: number;
  signal: Signal;
  snapshot: Snapshot;
  mode: InvestigationMode;
  abortSignal?: AbortSignal;
  /** Set when the caller already decided AI must not run (e.g. rate limit). */
  denyReason?: string;
}): Promise<InvestigationResult> {
  const ctx = { registry: registryFor(args.seed), snapshot: args.snapshot };
  const t0 = performance.now();
  let fallbackReason: string | undefined = args.denyReason;

  if (args.mode === "ai" && !fallbackReason) {
    if (!aiAvailable()) {
      fallbackReason = "AI Gateway belum dikonfigurasi (AI_GATEWAY_API_KEY kosong)";
    } else {
      try {
        const run = await runAgent(ctx, args.signal, args.abortSignal);
        return {
          verdict: run.verdict,
          mode: "ai",
          model: run.model,
          toolTrail: run.toolTrail,
          alert: run.alert,
          latencyMs: Math.round(performance.now() - t0),
        };
      } catch (err) {
        fallbackReason = `Agen AI gagal: ${err instanceof Error ? err.message.slice(0, 160) : "galat tak dikenal"}`;
      }
    }
  }

  const out = analyse(ctx, args.signal);
  return {
    verdict: out.verdict,
    mode: "offline",
    toolTrail: out.toolTrail,
    alert: out.alert,
    latencyMs: Math.round(performance.now() - t0),
    fallbackReason: args.mode === "ai" ? fallbackReason : undefined,
  };
}
