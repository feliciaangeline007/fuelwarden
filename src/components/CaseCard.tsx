import { memo, useId, useState } from "react";
import { FLAG_LABEL } from "@/lib/fw/detector.ts";
import type { CaseRecord, Decision, EvidenceItem, InvestigationResult, Ruling, Signal } from "@/lib/fw/types.ts";
import { clock, litres } from "@/lib/fw/util.ts";
import { STATIONS } from "@/lib/fw/world.ts";
import {
  ACTION_META,
  DECISION_META,
  MODE_LABEL,
  STANCE_META,
  TONE,
  TOOL_HINT,
  cx,
  latency,
  num,
  toolMs,
  type Tone,
} from "@/lib/ui/format.ts";
import { AlertIcon, BellIcon, ChecklistIcon, CpuIcon, ScaleIcon } from "./icons";
import { ActionBadge, Eyebrow, FlagChip, InvestigatingBadge, RiskMeter, StanceDot } from "./ui";

export type RuleHandler = (signalId: string, decision: Decision, note: string) => void;

const TOWN = Object.fromEntries(STATIONS.map((s) => [s.id, s.town]));

function Evidence({ items }: { items: EvidenceItem[] }) {
  const counts = { incriminating: 0, exculpatory: 0, neutral: 0 };
  for (const e of items) counts[e.stance] += 1;
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Eyebrow>
          Bukti yang dikutip{" "}
          <span className="ml-1 rounded-full bg-white/[0.07] px-1.5 py-px font-mono text-[11px] text-fg/90">{items.length}</span>
        </Eyebrow>
        <p className="flex flex-wrap gap-1.5 text-[11px] font-medium">
          {(["incriminating", "exculpatory", "neutral"] as const)
            .filter((s) => counts[s] > 0)
            .map((s) => (
              <span key={s} className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5", TONE[STANCE_META[s].tone].badge)}>
                <StanceDot stance={s} />
                {counts[s]} {STANCE_META[s].label.toLowerCase()}
              </span>
            ))}
        </p>
      </div>
      <ol className="mt-2 divide-y divide-line/70 overflow-hidden rounded-lg border border-line/80 bg-panel/70">
        {items.map((e, i) => (
          <li key={i} className="flex gap-2.5 px-3 py-[7px] text-[13.5px] leading-relaxed text-fg/90">
            <StanceDot stance={e.stance} className="mt-[7px]" />
            <span className="min-w-0 break-words">
              <span className="sr-only">{STANCE_META[e.stance].label}: </span>
              {e.text}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Finding({ result }: { result: InvestigationResult }) {
  const v = result.verdict;
  return (
    <>
      <div>
        <Eyebrow>Temuan investigator</Eyebrow>
        <p className="mt-1 text-[15px] font-medium leading-relaxed text-fg">{v.headline}</p>
      </div>

      <Evidence items={v.evidence} />

      {(v.qrIdsToBlock.length > 0 || result.alert) && (
        <div className="space-y-2">
          {v.qrIdsToBlock.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-xs text-muted">QR yang direkomendasikan diblokir:</span>
              {v.qrIdsToBlock.map((q) => (
                <span
                  key={q}
                  className="rounded-md bg-red-500/10 px-1.5 py-0.5 font-mono text-xs text-red-200 ring-1 ring-inset ring-red-400/35"
                >
                  {q}
                </span>
              ))}
            </div>
          )}
          {result.alert && (
            <p className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-red-500/12 px-3 py-1.5 text-sm font-medium text-red-100 ring-1 ring-inset ring-red-400/40">
              <BellIcon className="size-4 text-red-300" />
              Peringatan dikirim ke tim penindakan ·{" "}
              <span className="font-mono text-[13px]">{result.alert.alertId}</span>
              <span className="font-mono text-xs font-normal text-red-200/80">{clock(result.alert.sentAt)} WIB</span>
            </p>
          )}
        </div>
      )}

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-muted">Jejak alat</span>
          {result.toolTrail.map((t, i) => (
            <span
              key={`${t.tool}-${i}`}
              title={TOOL_HINT[t.tool] ?? t.tool}
              className="inline-flex items-center gap-1 rounded-md bg-white/[0.04] px-1.5 py-0.5 font-mono text-[11px] text-fg/80 ring-1 ring-inset ring-line-strong"
            >
              {t.tool}
              <span className="text-faint">{toolMs(t.ms)}</span>
            </span>
          ))}
        </div>
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted">
          {result.mode === "ai" ? <CpuIcon className="size-3.5 text-fuel-300" /> : <ChecklistIcon className="size-3.5 text-fuel-300" />}
          <span>{MODE_LABEL[result.mode]}</span>
          {result.model && <span className="break-all font-mono text-faint">· {result.model}</span>}
          <span className="font-mono tabular-nums">· {latency(result.latencyMs)}</span>
        </p>
        {result.fallbackReason && (
          <p className="flex items-start gap-1.5 text-xs text-amber-200/90">
            <AlertIcon className="mt-px size-3.5 shrink-0" />
            <span className="break-words">Dialihkan ke analis offline: {result.fallbackReason}</span>
          </p>
        )}
      </div>
    </>
  );
}

function agreement(ruling: Ruling, result?: InvestigationResult): { text: string; tone: Tone } | null {
  const action = result?.verdict.action;
  if (!action || action === "VERIFY") return null;
  const agrees = (ruling.decision === "CONFIRMED") === (action === "BLOCK_QR");
  return agrees ? { text: "sejalan dengan rekomendasi", tone: "neutral" } : { text: "mengoreksi rekomendasi", tone: "verify" };
}

function Officer({
  signal,
  result,
  ruling,
  onRule,
}: {
  signal: Signal;
  result?: InvestigationResult;
  ruling?: Ruling;
  onRule: RuleHandler;
}) {
  const noteId = useId();
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);

  const decide = (decision: Decision) => {
    onRule(signal.signalId, decision, note);
    setEditing(false);
  };

  if (ruling && !editing) {
    const meta = DECISION_META[ruling.decision];
    const agree = agreement(ruling, result);
    return (
      <div className={cx("rounded-xl px-3.5 py-3 text-sm", TONE[meta.tone].badge, "font-normal")}>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <ScaleIcon className="size-4 shrink-0" />
          <strong className="font-semibold">
            {meta.label}
            {ruling.decision === "DISMISSED" ? " (bukan pelanggaran)" : ""}
          </strong>
          <span className="font-mono text-xs tabular-nums opacity-80">{clock(ruling.at)} WIB</span>
          {agree && <span className={cx("text-xs", agree.tone === "verify" ? "text-amber-200" : "opacity-80")}>· {agree.text}</span>}
          <button
            type="button"
            onClick={() => {
              setNote(ruling.note);
              setEditing(true);
            }}
            className="ml-auto rounded px-1.5 py-0.5 text-xs font-medium text-fg/80 underline decoration-white/30 underline-offset-2 hover:text-fg"
          >
            Ubah putusan<span className="sr-only"> {signal.signalId}</span>
          </button>
        </div>
        {ruling.note && <p className="mt-1.5 break-words text-[13px] text-fg/85">“{ruling.note}”</p>}
        <p className="mt-1 text-xs opacity-75">Masuk ke memori risiko pemilik; investigator membacanya pada kasus berikutnya.</p>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-line bg-panel/80 p-3">
      <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-faint">
        Putusan petugas <span className="font-normal normal-case tracking-normal">· masuk ke memori risiko pemilik</span>
      </p>
      <div className="mt-2 flex flex-col gap-2 lg:flex-row">
        <label htmlFor={noteId} className="sr-only">
          Catatan petugas untuk {signal.signalId} (opsional)
        </label>
        <input
          id={noteId}
          type="text"
          value={note}
          maxLength={200}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Catatan untuk berkas (opsional)"
          className="min-w-0 flex-1 rounded-lg border border-line-strong bg-bg/70 px-3 py-2 text-sm text-fg placeholder:text-faint focus:border-fuel-400/70"
        />
        <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 lg:flex">
          <button
            type="button"
            onClick={() => decide("CONFIRMED")}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-fuel-500 px-3 py-2 text-sm font-semibold text-[#140b02] transition-colors hover:bg-fuel-400"
          >
            Konfirmasi pelanggaran<span className="sr-only"> untuk {signal.signalId}</span>
          </button>
          <button
            type="button"
            onClick={() => decide("DISMISSED")}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-raised px-3 py-2 text-sm font-medium text-fg transition-colors hover:border-emerald-300/50 hover:bg-white/[0.04]"
          >
            Tolak (bukan pelanggaran)<span className="sr-only"> untuk {signal.signalId}</span>
          </button>
        </div>
      </div>
      {editing && (
        <button
          type="button"
          onClick={() => setEditing(false)}
          className="mt-2 text-xs text-muted underline decoration-white/30 underline-offset-2 hover:text-fg"
        >
          Batal ubah
        </button>
      )}
    </div>
  );
}

const EDGE: Record<string, string> = {
  BLOCK_QR: "bg-red-400",
  VERIFY: "bg-amber-300",
  ALLOW: "bg-emerald-400",
  investigating: "bg-sky-400",
  error: "bg-slate-500",
};

export interface CaseCardProps {
  signal: Signal;
  status: CaseRecord["status"];
  result?: InvestigationResult;
  ruling?: Ruling;
  error?: string;
  onRule: RuleHandler;
}

/**
 * One case: the signal, the investigator's verdict and the officer's ruling.
 * The engine mutates CaseRecord objects in place, so the card takes the parts
 * that change (status, result, ruling, error) as separate props for memo().
 */
export const CaseCard = memo(function CaseCard({ signal, status, result, ruling, error, onRule }: CaseCardProps) {
  const titleId = useId();
  const action = status === "done" ? result?.verdict.action : undefined;
  const towns = [...new Set(signal.stationIds.map((id) => TOWN[id] ?? id))];

  return (
    <article
      id={`case-${signal.signalId}`}
      tabIndex={-1}
      aria-labelledby={titleId}
      aria-busy={status === "investigating"}
      data-action={action}
      data-owner={signal.ownerId}
      data-status={status}
      className="relative scroll-mt-28 overflow-hidden rounded-xl border border-line bg-raised/70 motion-safe:animate-fw-in"
    >
      <span aria-hidden="true" className={cx("absolute inset-y-0 left-0 w-1", EDGE[action ?? status])} />
      <div className="space-y-4 p-4 pl-5 sm:p-5 sm:pl-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {action && <ActionBadge action={action} />}
          {status === "investigating" && <InvestigatingBadge />}
          {status === "error" && (
            <span className={cx("inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-semibold", TONE.neutral.badge)}>
              <AlertIcon className="size-3.5" />
              Galat
            </span>
          )}
          {action && result && <RiskMeter value={result.verdict.riskScore} />}
          <p className="ml-auto font-mono text-xs tabular-nums text-faint">
            {signal.signalId} · {clock(signal.closedAt)} WIB
          </p>
        </div>

        <div>
          <h3 id={titleId} className="flex flex-wrap items-baseline gap-x-2 text-base font-semibold text-fg">
            {signal.ownerName}
            <span className="font-mono text-[13px] font-normal text-muted">{signal.ownerId}</span>
            {action && <span className="sr-only">: {ACTION_META[action].label}</span>}
          </h3>
          <p className="mt-1 text-[13px] leading-relaxed text-muted">
            <span className="font-mono tabular-nums text-fg/90">{num(signal.qrIds.length)}</span> QR ·{" "}
            <span className="font-mono tabular-nums text-fg/90">{num(signal.txIds.length)}</span> transaksi ditandai ·{" "}
            <span className="font-mono tabular-nums text-fg/90">{litres(signal.totalVolumeL)}</span> ·{" "}
            <span className="font-mono tabular-nums text-fg/90">
              {clock(signal.windowStart)}–{clock(signal.windowEnd)} WIB
            </span>{" "}
            · {towns.join(", ")}
          </p>
        </div>

        <div>
          <Eyebrow>Mengapa aturan menandai</Eyebrow>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {signal.flags.map((f) => (
              <FlagChip key={f} flag={f} title={signal.hits.find((h) => h.flag === f)?.detail} />
            ))}
          </div>
          <details className="mt-2 text-xs">
            <summary className="w-fit text-muted hover:text-fg">Detail aturan ({num(signal.hits.length)})</summary>
            <ul className="mt-2 space-y-1 border-l border-line-strong pl-3 text-muted">
              {signal.hits.map((h, i) => (
                <li key={i} className="break-words">
                  <span className="font-mono text-faint">{h.qrId}</span> · <span className="text-red-200/90">{FLAG_LABEL[h.flag]}</span>:{" "}
                  {h.detail}
                </li>
              ))}
            </ul>
          </details>
        </div>

        {status === "done" && result && <Finding result={result} />}

        {status === "investigating" && (
          <p className="rounded-lg border border-dashed border-sky-300/25 bg-sky-400/[0.04] px-3 py-2.5 text-sm text-sky-100/80">
            Investigator sedang memeriksa registri pemilik, profil SPBU, kasus lampau dan memori risiko…
          </p>
        )}

        {status === "error" && (
          <p className="rounded-lg bg-white/[0.03] px-3 py-2.5 text-sm text-muted">Investigasi gagal: {error ?? "galat tak dikenal"}</p>
        )}

        {status === "done" && <Officer signal={signal} result={result} ruling={ruling} onRule={onRule} />}
      </div>
    </article>
  );
});
