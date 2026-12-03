// Headless replay: two simulated days on the corridor, the four scenarios
// planted, officers ruling on a few cases, and the agent learning from them.
//
//   npm run replay            # offline analyst
//   AI_GATEWAY_API_KEY=... npm run replay   # Claude through the AI Gateway
//
// Prints every case as a Markdown table, plus the before/after of the
// learning loop.

import { Engine } from "../src/lib/fw/engine.ts";
import { aiAvailable, MODEL } from "../src/lib/fw/agent.ts";
import { runInvestigation } from "../src/lib/fw/investigate.ts";
import type { CaseRecord } from "../src/lib/fw/types.ts";
import { dayClock } from "../src/lib/fw/util.ts";

const useAi = aiAvailable() && process.env.FUELWARDEN_AI !== "off";
const engine = new Engine({ investigator: (body) => runInvestigation(body) });
engine.setMode(useAi ? "ai" : "offline");

const run = async (hours: number) => {
  for (let i = 0; i < hours * 12; i++) {
    engine.tick();
    if (i % 6 === 0) await engine.idle();
  }
  await engine.idle();
};

const find = (pred: (c: CaseRecord) => boolean) => engine.getState().cases.find(pred);
const byOwner = (prefix: string) => (c: CaseRecord) => c.signal.ownerId.startsWith(prefix) && c.status === "done";

console.log(`# FuelWarden replay · ${useAi ? `Claude (${MODEL})` : "offline analyst"}\n`);

await run(3);
for (const kind of ["RING", "CLONE", "FISHER", "FLEET"] as const) engine.plant(kind);
await run(5);

// Field officers check every finished case and rule on it. In the simulation
// we know the ground truth, so the "officer" rules the way a real check would.
const quietCheat = engine.registry.vehicle(engine.registry.background.quirks.modifiedTank)!.ownerId;
const officers = () => {
  for (const c of engine.getState().cases) {
    if (c.status !== "done" || c.ruling) continue;
    const id = c.signal.ownerId;
    if (/^O-(RING|CLN)-/.test(id)) engine.rule(c.signal.signalId, "CONFIRMED", id.startsWith("O-RING") ? "Ditemukan drum 1.000 L di gudang pemilik" : "QR disalin dari foto struk; QR diterbitkan ulang");
    else if (id.startsWith("O-NLY")) engine.rule(c.signal.signalId, "DISMISSED", "Surat rekomendasi asli, dicek ke Dinas Perikanan Dumai");
    else if (id.startsWith("O-FLT") || id === "O-0900") engine.rule(c.signal.signalId, "DISMISSED", "Armada terdaftar, KIR dan plat sesuai");
    else if (id === quietCheat) engine.rule(c.signal.signalId, "CONFIRMED", "Tangki pikap diperbesar tanpa izin");
    else if (id === "O-0952") engine.rule(c.signal.signalId, "DISMISSED", "Nelayan asli; surat sedang diperpanjang");
    else engine.rule(c.signal.signalId, "DISMISSED", "Tidak ada pelanggaran di lapangan");
  }
};

officers();
// The same kinds of situations again, after the rulings.
engine.plant("FISHER");
engine.plant("FLEET");
engine.plant("RING");
for (let i = 0; i < 13; i++) {
  await run(4);
  officers();
}

const cases = [...engine.getState().cases].reverse();
console.log("| Sinyal | Waktu | Pemilik | Bendera | Keputusan | Risiko | Temuan | Putusan petugas |");
console.log("|---|---|---|---|---|---|---|---|");
for (const c of cases) {
  const v = c.result?.verdict;
  console.log(
    `| ${c.signal.signalId} | ${dayClock(c.signal.closedAt)} | ${c.signal.ownerName} (${c.signal.ownerId}) | ${c.signal.flags.join(", ")} | ${v?.action ?? c.status} | ${v?.riskScore ?? ""} | ${(v?.headline ?? c.error ?? "").replace(/\|/g, "/")} | ${c.ruling ? `${c.ruling.decision}: ${c.ruling.note}` : ""} |`,
  );
}

const pair = (prefix1: string, prefix2: string) => {
  const a = find(byOwner(prefix1));
  const b = find(byOwner(prefix2));
  return a?.result && b?.result ? `${a.result.verdict.riskScore} → ${b.result.verdict.riskScore} (${a.result.verdict.action} → ${b.result.verdict.action})` : "n/a";
};
console.log("\n## Learning loop");
console.log(`- Fisherman after a dismissal: ${pair("O-NLY-1", "O-NLY-2")}`);
console.log(`- Registered fleet after a dismissal: ${pair("O-FLT-1", "O-FLT-2")}`);
console.log(`- Pelangsir ring after a confirmation: ${pair("O-RING-1", "O-RING-2")}`);
const cheat = cases.filter((c) => c.signal.ownerId === quietCheat && c.result);
if (cheat.length > 1) {
  const [a, b] = cheat;
  console.log(`- Modified-tank pickup (${quietCheat}) after a confirmation: ${a.result!.verdict.riskScore} → ${b.result!.verdict.riskScore} (${a.result!.verdict.action} → ${b.result!.verdict.action})`);
}
const misreads = cases.filter((c) => c.signal.flags.join() === "PLATE_MISMATCH" && c.result);
if (misreads.length > 1) console.log(`- Camera misreads, in order: ${misreads.map((c) => c.result!.verdict.riskScore).join(" → ")}`);

if (process.argv.includes("--evidence")) {
  for (const c of cases) {
    if (!c.result) continue;
    console.log(`\n### ${c.signal.signalId} ${c.signal.ownerName} · ${c.result.verdict.action} ${c.result.verdict.riskScore}`);
    for (const e of c.result.verdict.evidence) console.log(`- (${e.stance}) ${e.text}`);
  }
}

const s = engine.getState().stats;
const lat = cases.filter((c) => c.result).map((c) => c.result!.latencyMs);
console.log(`\n## Stream\n- ${s.transactions} transactions, ${s.flaggedTransactions} flagged, ${s.signals} signals (${s.suppressed} suppressed by cooldown)`);
console.log(`- Actions: ALLOW ${s.actions.ALLOW}, VERIFY ${s.actions.VERIFY}, BLOCK_QR ${s.actions.BLOCK_QR}; alerts ${s.alerts}`);
console.log(`- Investigation latency: median ${lat.sort((a, b) => a - b)[Math.floor(lat.length / 2)] ?? 0} ms`);
