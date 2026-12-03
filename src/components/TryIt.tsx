import { useState } from "react";
import type { EngineState } from "@/lib/fw/engine.ts";
import type { Planted } from "@/lib/fw/simulator.ts";
import type { CaseRecord } from "@/lib/fw/types.ts";
import { clock } from "@/lib/fw/util.ts";
import { SCENARIOS, type ScenarioInfo, type ScenarioKind } from "@/lib/fw/world.ts";
import { cx, riskText } from "@/lib/ui/format.ts";
import { ArrowRightIcon, BeakerIcon, CheckIcon, PlusIcon } from "./icons";
import { ActionBadge, InvestigatingBadge, Panel } from "./ui";

const EXPECTED: Record<ScenarioInfo["truth"], { tag: string; expect: string; action: "BLOCK_QR" | "ALLOW" }> = {
  fraud: { tag: "Penyalahgunaan", expect: "seharusnya Blokir QR", action: "BLOCK_QR" },
  innocent: { tag: "Pembelian sah", expect: "seharusnya Lolos", action: "ALLOW" },
};

export function TryIt({
  planted,
  caseByOwner,
  onPlant,
  onShowCase,
  className,
}: {
  planted: EngineState["planted"];
  caseByOwner: Map<string, CaseRecord>;
  onPlant: (kind: ScenarioKind) => Planted;
  onShowCase: (signalId: string) => void;
  className?: string;
}) {
  const [message, setMessage] = useState<string | null>(null);

  const plant = (s: ScenarioInfo) => {
    const p = onPlant(s.kind);
    setMessage(
      `Ditanam: ${s.label} — ${p.ownerName} (${p.ownerId}). Sinyal muncul ±1 jam simulasi setelah transaksi terakhir.`,
    );
  };

  return (
    <Panel
      id="try-it"
      title="Coba langsung"
      icon={<BeakerIcon />}
      className={className}
      description="Tanam satu skenario ke aliran transaksi. Aturan menandainya, investigator menyelidiki, lalu kartunya muncul di Kasus."
    >
      <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
        {SCENARIOS.map((s) => {
          const fraud = s.truth === "fraud";
          const exp = EXPECTED[s.truth];
          return (
            <button
              key={s.kind}
              type="button"
              onClick={() => plant(s)}
              className={cx(
                "group relative flex flex-col items-start gap-1.5 overflow-hidden rounded-xl border p-4 pl-5 text-left transition-colors",
                fraud
                  ? "border-red-400/25 bg-red-500/[0.05] hover:border-red-400/60 hover:bg-red-500/[0.09]"
                  : "border-emerald-300/25 bg-emerald-400/[0.04] hover:border-emerald-300/60 hover:bg-emerald-400/[0.08]",
              )}
            >
              <span aria-hidden="true" className={cx("absolute inset-y-0 left-0 w-1", fraud ? "bg-red-400" : "bg-emerald-400")} />
              <span className="flex w-full items-start justify-between gap-3">
                <span className="text-[15px] font-semibold text-fg">{s.label}</span>
                <span
                  aria-hidden="true"
                  className="inline-flex shrink-0 items-center gap-1 rounded-md bg-white/[0.06] px-2 py-0.5 text-xs font-medium text-fg/90 ring-1 ring-inset ring-white/10 transition-colors group-hover:bg-fuel-500 group-hover:text-[#140b02]"
                >
                  <PlusIcon className="size-3.5" />
                  Tanam
                </span>
              </span>
              <span className="text-[13px] leading-relaxed text-muted">{s.description}</span>
              <span className={cx("mt-auto pt-1 text-xs font-semibold", fraud ? "text-red-300" : "text-emerald-300")}>
                {exp.tag} · {exp.expect}
              </span>
            </button>
          );
        })}
      </div>

      <div className="border-t border-line px-4 py-3 sm:px-5">
        <p role="status" aria-live="polite" className={cx("text-sm", message ? "text-fuel-200" : "text-muted")}>
          {message ?? "Belum ada skenario yang ditanam. Klik salah satu tombol di atas; pada kecepatan 3× kartunya muncul dalam belasan detik."}
        </p>

        {planted.length > 0 && (
          <ul className="mt-3 divide-y divide-line/70 rounded-xl border border-line bg-raised/50" aria-label="Skenario yang sudah ditanam">
            {planted.slice(0, 6).map((p) => {
              const info = SCENARIOS.find((s) => s.kind === p.kind);
              const c = caseByOwner.get(p.ownerId);
              const verdict = c?.status === "done" ? c.result?.verdict : undefined;
              const asExpected = verdict && info && verdict.action === EXPECTED[info.truth].action;
              return (
                <li key={`${p.kind}-${p.n}`} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 text-sm">
                  <span className="font-mono text-xs tabular-nums text-faint">{clock(p.at)}</span>
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-medium text-fg">{info?.label ?? p.kind}</span>
                    <span className="text-muted"> · {p.ownerName} </span>
                    <span className="font-mono text-xs text-faint">{p.ownerId}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    {!c && <span className="text-xs text-muted">Menunggu sinyal…</span>}
                    {c?.status === "investigating" && <InvestigatingBadge />}
                    {c?.status === "error" && <span className="text-xs text-amber-200">Investigasi gagal</span>}
                    {verdict && (
                      <>
                        <ActionBadge action={verdict.action} size="sm" />
                        <span className="font-mono text-xs tabular-nums text-muted">{riskText(verdict.riskScore)}</span>
                        {asExpected && (
                          <span className="inline-flex items-center gap-1 text-xs text-emerald-300">
                            <CheckIcon className="size-3.5" />
                            sesuai harapan
                          </span>
                        )}
                      </>
                    )}
                    {c && (
                      <button
                        type="button"
                        onClick={() => onShowCase(c.signal.signalId)}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-fuel-300 hover:bg-white/[0.05] hover:text-fuel-200"
                      >
                        Lihat kasus
                        <span className="sr-only"> {c.signal.signalId}</span>
                        <ArrowRightIcon className="size-3.5" />
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Panel>
  );
}
