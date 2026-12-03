import { useRef, type KeyboardEvent } from "react";
import type { CaseRecord } from "@/lib/fw/types.ts";
import { ACTION_META, CASE_PAGE, cx, matchesFilter, num, type CaseFilter } from "@/lib/ui/format.ts";
import { CaseCard, type RuleHandler } from "./CaseCard";
import { CasesIcon } from "./icons";
import { ActionBadge, Empty, Panel, StanceLegend } from "./ui";

const TABS: { id: CaseFilter; label: string }[] = [
  { id: "all", label: "Semua" },
  { id: "BLOCK_QR", label: "Blokir" },
  { id: "VERIFY", label: "Verifikasi" },
  { id: "ALLOW", label: "Lolos" },
  { id: "awaiting", label: "Menunggu putusan" },
];

const EMPTY: Record<CaseFilter, string> = {
  all: "Belum ada kasus. Tanam skenario di panel Coba langsung, atau tunggu aturan menandai transaksi.",
  BLOCK_QR: "Belum ada kasus yang direkomendasikan Blokir QR.",
  VERIFY: "Belum ada kasus yang perlu verifikasi.",
  ALLOW: "Belum ada kasus yang dinyatakan lolos.",
  awaiting: "Tidak ada kasus yang menunggu putusan petugas.",
};

export function CasesPanel({
  cases,
  filter,
  onFilter,
  visible,
  onMore,
  onRule,
  className,
}: {
  cases: CaseRecord[];
  filter: CaseFilter;
  onFilter: (f: CaseFilter) => void;
  visible: number;
  onMore: () => void;
  onRule: RuleHandler;
  className?: string;
}) {
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const filtered = cases.filter((c) => matchesFilter(c, filter));
  const shown = filtered.slice(0, visible);
  const rest = filtered.length - shown.length;

  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = TABS.length - 1;
    const next =
      e.key === "ArrowRight" ? (index === last ? 0 : index + 1)
      : e.key === "ArrowLeft" ? (index === 0 ? last : index - 1)
      : e.key === "Home" ? 0
      : e.key === "End" ? last
      : null;
    if (next === null) return;
    e.preventDefault();
    onFilter(TABS[next].id);
    tabRefs.current[next]?.focus();
  };

  return (
    <Panel
      id="cases"
      title="Kasus"
      icon={<CasesIcon />}
      className={className}
      description="Terbaru di atas. Setiap kartu adalah satu sinyal dari aturan, dengan keputusan investigator, bukti yang dikutip, dan putusan petugas."
    >
      <div className="space-y-3 border-b border-line px-4 py-3 sm:px-5">
        <ul className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted" aria-label="Arti keputusan">
          {(["BLOCK_QR", "VERIFY", "ALLOW"] as const).map((a) => (
            <li key={a} className="inline-flex items-center gap-2">
              <ActionBadge action={a} size="sm" />
              {ACTION_META[a].hint}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <StanceLegend />
          <p className="text-xs text-muted">Skor risiko: 0 = bersih, 1 = hampir pasti penyalahgunaan</p>
        </div>

        <div role="tablist" aria-label="Saring kasus" className="flex flex-wrap gap-1.5 pt-1">
          {TABS.map((t, i) => {
            const selected = filter === t.id;
            const count = cases.filter((c) => matchesFilter(c, t.id)).length;
            return (
              <button
                key={t.id}
                ref={(el) => {
                  tabRefs.current[i] = el;
                }}
                type="button"
                role="tab"
                id={`cases-tab-${t.id}`}
                aria-selected={selected}
                aria-controls="cases-list"
                tabIndex={selected ? 0 : -1}
                onClick={() => onFilter(t.id)}
                onKeyDown={(e) => onTabKey(e, i)}
                className={cx(
                  "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
                  selected
                    ? "bg-fuel-500 text-[#140b02]"
                    : "bg-white/[0.04] text-muted ring-1 ring-inset ring-line-strong hover:bg-white/[0.07] hover:text-fg",
                )}
              >
                {t.label}
                <span
                  className={cx(
                    "rounded-full px-1.5 text-xs font-semibold tabular-nums",
                    selected ? "bg-black/15" : "bg-white/[0.06] text-fg/80",
                  )}
                >
                  {num(count)}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div role="tabpanel" id="cases-list" aria-labelledby={`cases-tab-${filter}`} className="p-3 sm:p-4">
        {shown.length === 0 ? (
          <Empty>{EMPTY[filter]}</Empty>
        ) : (
          <ol className="space-y-3">
            {shown.map((c) => (
              <li key={c.signal.signalId}>
                <CaseCard
                  signal={c.signal}
                  status={c.status}
                  result={c.result}
                  ruling={c.ruling}
                  error={c.error}
                  onRule={onRule}
                />
              </li>
            ))}
          </ol>
        )}
        {rest > 0 && (
          <div className="mt-3 flex justify-center">
            <button
              type="button"
              onClick={onMore}
              className="rounded-lg border border-line-strong bg-raised px-4 py-2 text-sm font-medium text-fg transition-colors hover:border-fuel-400/60"
            >
              Tampilkan {num(Math.min(rest, CASE_PAGE))} kasus lagi <span className="text-muted">(sisa {num(rest)})</span>
            </button>
          </div>
        )}
      </div>
    </Panel>
  );
}
