import { runInvestigation } from "@/lib/fw/investigate.ts";
import { InvestigateRequestSchema } from "@/lib/fw/schema.ts";

export const maxDuration = 60;

// A small per-instance budget so a public demo cannot run up the model bill.
const WINDOW_MS = 10 * 60_000;
const MAX_AI_RUNS = Number(process.env.FUELWARDEN_AI_RUNS_PER_10_MIN || 30);
const runs = new Map<string, number[]>();

function allowAi(ip: string): boolean {
  const now = Date.now();
  const recent = (runs.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_AI_RUNS) {
    runs.set(ip, recent);
    return false;
  }
  recent.push(now);
  runs.set(ip, recent);
  return true;
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Body harus JSON." }, { status: 400 });
  }
  const parsed = InvestigateRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Permintaan tidak valid.", issues: parsed.error.issues.slice(0, 5) }, { status: 400 });
  }

  const { seed, mode, signal, snapshot } = parsed.data;
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const denyReason = mode === "ai" && !allowAi(ip) ? "Batas investigasi AI tercapai; coba lagi beberapa menit lagi" : undefined;

  const result = await runInvestigation({
    seed,
    mode,
    signal,
    snapshot,
    denyReason,
    abortSignal: AbortSignal.timeout(50_000),
  });
  return Response.json(result);
}
