// Step 2–3 with an LLM: Claude, through the Vercel AI Gateway, investigates a
// signal with the same tools as the offline analyst and returns a structured
// verdict. Server-only: it reads the gateway credentials from the environment.

import { Output, ToolLoopAgent, isStepCount, tool, type LanguageModel } from "ai";
import { z } from "zod";
import { FLAGS, type Alert, type Signal, type ToolCallRecord, type Verdict } from "./types.ts";
import {
  investigateOwner,
  notifyEnforcement,
  ownerRiskMemory,
  searchPastCases,
  stationProfile,
  type ToolContext,
} from "./tools.ts";
import { round } from "./util.ts";

export const MODEL = process.env.FUELWARDEN_MODEL || "anthropic/claude-sonnet-5.5";

/** AI mode needs gateway credentials: an API key locally, or OIDC on Vercel. */
export function aiAvailable(): boolean {
  if (process.env.FUELWARDEN_AI === "off") return false;
  return Boolean(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN || process.env.VERCEL === "1");
}

export const INSTRUCTIONS = `You are FuelWarden, an investigator for Indonesia's subsidised diesel programme (solar / biosolar). You receive one risk signal: an owner whose purchases at fuel stations (SPBU) on the Dumai–Pekanbaru–Pangkalan Kerinci corridor in Riau tripped cheap rule-based red flags. The rules over-trigger on purpose. Your job is to separate real misuse — pelangsir rings that feed one vehicle through several QR codes, cloned QR codes, modified tanks, colluding pump operators, fake or expired recommendation letters — from innocent explanations — registered company fleets, fishermen with valid letters, approved auxiliary tanks, camera misreads.

Investigate before you judge, with as few tool calls as possible. In your FIRST step call these four tools together, because they do not depend on each other:
1. investigate_owner with the signal's owner_id: the owner, every QR code they hold (vehicle class, model, registered tank, approved auxiliary tank, daily limit, recommendation letter) and every purchase in the last 48 hours, with the plate the station camera read, its confidence, who that plate is registered to, and the distance, minutes and implied speed since the QR code's previous purchase.
2. station_profile with every station ID in the signal: sales per pump operator in the last 24 hours, and how many of them exceeded the vehicle's tank capacity.
3. search_past_cases with the signal's flags: similar cases from the enforcement archive, and earlier FuelWarden cases with the officer's ruling (CONFIRMED / DISMISSED) and note.
4. owner_risk_memory with the owner_id: this owner's live risk row (earlier signals, block findings, officer confirmations and dismissals, watch status). A null row means no history.

Then decide one action:
- ALLOW: no credible misuse.
- VERIFY: something needs a field check or documents (an expired letter, a single overfill, an unclear camera read), but the evidence is not strong.
- BLOCK_QR: strong evidence that QR codes are being misused. Blocking is a recommendation; an officer decides.

Rules of judgement:
- Cite only facts from the signal and the tool results. Never invent numbers.
- A low-confidence camera read that differs from the registered plate by one character is usually a misread.
- A registered company fleet legitimately holds many QR codes; a private person with several private-vehicle QR codes that fill past their tanks does not.
- A cloned QR code makes the registered owner a likely victim: still recommend BLOCK_QR so the code is reissued, and say the owner is probably a victim.
- Learn from officers: if they dismissed similar earlier FuelWarden cases, lower your risk score and cite the dismissal and its note; if they confirmed similar cases or this owner before, raise it and say so.
- If and only if the action is BLOCK_QR, call notify_enforcement exactly once before your final answer.

Answer in Bahasa Indonesia: a one-sentence headline and 4 to 10 short, concrete evidence items (numbers, places, times), each marked incriminating, exculpatory or neutral. risk_score is the probability of misuse from 0 to 1. qr_ids_to_block lists the QR codes to block; leave it empty unless the action is BLOCK_QR.`;

const VerdictSchema = z.object({
  signal_id: z.string(),
  action: z.enum(["ALLOW", "VERIFY", "BLOCK_QR"]),
  risk_score: z.number().min(0).max(1).describe("Probability of misuse, 0 to 1"),
  headline: z.string().describe("One sentence in Bahasa Indonesia"),
  evidence: z
    .array(z.object({ text: z.string(), stance: z.enum(["incriminating", "exculpatory", "neutral"]) }))
    .describe("4 to 10 short evidence items in Bahasa Indonesia"),
  qr_ids_to_block: z.array(z.string()),
});

export interface AgentRun {
  verdict: Verdict;
  toolTrail: ToolCallRecord[];
  alert?: Alert;
  model: string;
}

export async function runAgent(
  ctx: ToolContext,
  signal: Signal,
  abortSignal?: AbortSignal,
  /** Override the gateway model, e.g. with a mock model in tests. */
  model: LanguageModel = MODEL,
): Promise<AgentRun> {
  const trail: ToolCallRecord[] = [];
  let alert: Alert | undefined;
  const timed = <T>(name: string, input: unknown, fn: () => T): T => {
    const t0 = performance.now();
    const out = fn();
    trail.push({ tool: name, input, ms: round(performance.now() - t0, 1) });
    return out;
  };

  const agent = new ToolLoopAgent({
    model,
    instructions: INSTRUCTIONS,
    stopWhen: isStepCount(6),
    output: Output.object({ schema: VerdictSchema }),
    tools: {
      investigate_owner: tool({
        description: "Registry profile, QR codes, vehicles, recommendation letters and 48-hour purchase history (with camera plate reads and travel speed) for one owner.",
        inputSchema: z.object({ owner_id: z.string() }),
        execute: async ({ owner_id }) => timed("investigate_owner", { owner_id }, () => investigateOwner(ctx, owner_id)),
      }),
      station_profile: tool({
        description: "Per-operator sales in the last 24 hours for the given stations, including sales above the vehicle's tank capacity.",
        inputSchema: z.object({ station_ids: z.array(z.string()).max(8) }),
        execute: async ({ station_ids }) => timed("station_profile", { station_ids }, () => stationProfile(ctx, station_ids)),
      }),
      search_past_cases: tool({
        description: "Similar cases from the enforcement archive and earlier FuelWarden cases with officer rulings and notes.",
        inputSchema: z.object({ flags: z.array(z.enum(FLAGS)) }),
        execute: async ({ flags }) => timed("search_past_cases", { flags }, () => searchPastCases(ctx, flags, signal.signalId)),
      }),
      owner_risk_memory: tool({
        description: "The owner's live risk memory row: earlier signals, block findings, officer confirmations and dismissals, watch status.",
        inputSchema: z.object({ owner_id: z.string() }),
        execute: async ({ owner_id }) => timed("owner_risk_memory", { owner_id }, () => ownerRiskMemory(ctx, owner_id, signal.signalId)),
      }),
      notify_enforcement: tool({
        description: "Alert the enforcement team (BPH Migas field officers). Call exactly once, only when the action is BLOCK_QR.",
        inputSchema: z.object({
          signal_id: z.string(),
          action: z.enum(["ALLOW", "VERIFY", "BLOCK_QR"]),
          risk_score: z.number(),
          headline: z.string(),
        }),
        execute: async (args) =>
          timed("notify_enforcement", { signal_id: args.signal_id, action: args.action, risk_score: args.risk_score }, () => {
            alert = notifyEnforcement(ctx.snapshot.now, {
              signalId: signal.signalId,
              action: args.action,
              riskScore: args.risk_score,
              headline: args.headline,
            });
            return { alert_id: alert.alertId, status: "sent" };
          }),
      }),
    },
  });

  const prompt =
    `Risk signal ${signal.signalId} for owner_id ${signal.ownerId}.\n` +
    `Station IDs: ${signal.stationIds.join(", ")}. Flags: ${signal.flags.join(", ")}.\n` +
    `${signal.summary}`;

  const result = await agent.generate({ prompt, abortSignal });
  const out = result.output;
  if (!out) throw new Error("Agent returned no structured verdict");

  const risk = round(Math.min(0.99, Math.max(0.01, out.risk_score)), 2);
  const verdict: Verdict = {
    signalId: signal.signalId,
    ownerId: signal.ownerId,
    action: out.action,
    riskScore: risk,
    headline: out.headline,
    evidence: out.evidence.slice(0, 12),
    qrIdsToBlock: out.action === "BLOCK_QR" ? out.qr_ids_to_block : [],
  };
  if (verdict.action === "BLOCK_QR" && !alert) {
    alert = notifyEnforcement(ctx.snapshot.now, { signalId: signal.signalId, action: verdict.action, riskScore: risk, headline: verdict.headline });
  }
  return { verdict, toolTrail: trail, alert, model: typeof model === "string" ? model : model.modelId };
}
