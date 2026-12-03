// Shared building blocks: panels, badges, chips and the risk meter.

import type { ReactNode } from "react";
import { FLAG_LABEL } from "@/lib/fw/detector.ts";
import type { Action, Flag, Stance } from "@/lib/fw/types.ts";
import {
  ACTION_META,
  STANCE_META,
  THRESHOLDS,
  TONE,
  cx,
  riskLevel,
  riskText,
  riskTone,
  type Tone,
} from "@/lib/ui/format.ts";
import { BanIcon, CheckIcon, SearchIcon, Spinner } from "./icons";

export function Panel({
  id,
  title,
  icon,
  eyebrow,
  description,
  aside,
  className,
  bodyClassName,
  children,
}: {
  id: string;
  title: string;
  icon?: ReactNode;
  eyebrow?: string;
  description?: ReactNode;
  aside?: ReactNode;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={cx(
        "scroll-mt-24 flex min-w-0 flex-col rounded-2xl border border-line bg-panel/90 shadow-[inset_0_1px_0_0_rgb(255_255_255/0.03)]",
        className,
      )}
    >
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-line px-4 py-3 sm:px-5">
        <div className="min-w-0">
          {eyebrow && <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-fuel-300/90">{eyebrow}</p>}
          <h2 id={`${id}-title`} className="flex items-center gap-2 text-[15px] font-semibold text-fg">
            {icon && <span className="text-fuel-400 [&>svg]:size-4">{icon}</span>}
            {title}
          </h2>
          {description && <div className="mt-0.5 text-sm text-muted">{description}</div>}
        </div>
        {aside}
      </header>
      <div className={cx("min-h-0", bodyClassName)}>{children}</div>
    </section>
  );
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cx("text-[11px] font-semibold uppercase tracking-[0.12em] text-faint", className)}>{children}</p>;
}

export function Badge({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold",
        TONE[tone].badge,
        className,
      )}
    >
      {children}
    </span>
  );
}

const ACTION_ICON: Record<Action, typeof BanIcon> = { BLOCK_QR: BanIcon, VERIFY: SearchIcon, ALLOW: CheckIcon };

export function ActionBadge({ action, size = "md" }: { action: Action; size?: "sm" | "md" }) {
  const meta = ACTION_META[action];
  const Icon = ACTION_ICON[action];
  return (
    <Badge tone={meta.tone} className={cx("uppercase tracking-wide", size === "sm" ? "text-[11px]" : "text-xs")}>
      <Icon className="size-3.5" />
      {meta.label}
    </Badge>
  );
}

export function InvestigatingBadge() {
  return (
    <Badge tone="info">
      <Spinner className="size-3.5 motion-safe:animate-spin" />
      Menyelidiki…
    </Badge>
  );
}

export function FlagChip({ flag, title }: { flag: Flag; title?: string }) {
  return (
    <span
      title={title ?? flag}
      className="inline-flex items-center rounded-md bg-red-500/10 px-2 py-0.5 text-xs font-medium text-red-200 ring-1 ring-inset ring-red-400/25"
    >
      {FLAG_LABEL[flag]}
    </span>
  );
}

export function StanceDot({ stance, className }: { stance: Stance; className?: string }) {
  return <span aria-hidden="true" className={cx("inline-block size-2 shrink-0 rounded-full", TONE[STANCE_META[stance].tone].dot, className)} />;
}

export function StanceLegend({ className }: { className?: string }) {
  return (
    <ul className={cx("flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted", className)} aria-label="Arti titik bukti">
      {(["incriminating", "exculpatory", "neutral"] as const).map((s) => (
        <li key={s} className="inline-flex items-center gap-1.5">
          <StanceDot stance={s} />
          {STANCE_META[s].label.toLowerCase()}
        </li>
      ))}
    </ul>
  );
}

/** A 0–1 bar with tick marks at the VERIFY and BLOCK thresholds, plus the number. */
export function RiskMeter({ value, compact = false }: { value: number; compact?: boolean }) {
  const tone = riskTone(value);
  return (
    <div className="inline-flex items-center gap-2">
      <div
        role="meter"
        aria-label="Skor risiko"
        aria-valuemin={0}
        aria-valuemax={1}
        aria-valuenow={value}
        aria-valuetext={`${riskText(value)} (${riskLevel(value)})`}
        className={cx("relative h-2 overflow-hidden rounded-full bg-white/[0.08]", compact ? "w-14" : "w-24 sm:w-32")}
      >
        <div className={cx("h-full rounded-full", TONE[tone].bar)} style={{ width: `${Math.max(4, value * 100)}%` }} />
        <span aria-hidden="true" className="absolute inset-y-0 w-0.5 bg-panel/80" style={{ left: `${THRESHOLDS.verify * 100}%` }} />
        <span aria-hidden="true" className="absolute inset-y-0 w-0.5 bg-panel/80" style={{ left: `${THRESHOLDS.block * 100}%` }} />
      </div>
      {!compact && <span className="text-xs text-muted">Risiko</span>}
      <span className={cx("font-semibold tabular-nums text-fg", compact ? "text-[13px]" : "text-[15px]")}>{riskText(value)}</span>
      {!compact && <span className={cx("text-xs", TONE[tone].text)}>{riskLevel(value)}</span>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-4 py-8 text-center text-sm text-muted sm:px-5">{children}</p>;
}
