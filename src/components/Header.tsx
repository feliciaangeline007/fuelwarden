import type { InvestigationMode } from "@/lib/fw/types.ts";
import { dayClock } from "@/lib/fw/util.ts";
import { MODE_LABEL, cx } from "@/lib/ui/format.ts";
import { ChecklistIcon, CpuIcon, Logo, PauseIcon, PlayIcon } from "./icons";

const SPEEDS = [1, 3, 10] as const;

export interface HeaderProps {
  now: number;
  running: boolean;
  speed: number;
  mode: InvestigationMode;
  aiAvailable: boolean;
  model?: string;
  onToggleRun: () => void;
  onSpeed: (speed: number) => void;
  onMode: (mode: InvestigationMode) => void;
}

const segButton =
  "inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45";
const segOn = "bg-fuel-500 text-[#140b02] shadow-sm";
const segOff = "text-muted hover:bg-white/[0.06] hover:text-fg";

export function Header({ now, running, speed, mode, aiAvailable, model, onToggleRun, onSpeed, onMode }: HeaderProps) {
  const modelName = model ?? "Claude";
  const aiHint = !aiAvailable
    ? "Set AI_GATEWAY_API_KEY untuk memakai Claude"
    : mode === "ai"
      ? `Model: ${modelName}`
      : `Siap dipakai: ${modelName}`;

  return (
    <header className="z-30 border-b border-line bg-bg/90 backdrop-blur-md lg:sticky lg:top-0">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3 sm:px-6 xl:px-8">
        <div className="flex min-w-0 flex-1 basis-72 items-center gap-3">
          <Logo className="size-10 shrink-0" />
          <div className="min-w-0">
            <h1 className="text-lg font-semibold leading-tight tracking-tight text-fg">FuelWarden</h1>
            <p className="text-xs leading-snug text-muted sm:text-[13px]">
              Pengawas AI solar subsidi · koridor Dumai–Pekanbaru, Riau
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <p className="flex items-center gap-2 rounded-lg border border-line bg-raised px-2.5 py-1.5">
            <span
              aria-hidden="true"
              className={cx("size-2 rounded-full", running ? "bg-emerald-400 motion-safe:animate-pulse" : "bg-slate-500")}
            />
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              {running ? "Langsung" : "Dijeda"}
            </span>
            <span className="sr-only">, waktu simulasi </span>
            <span className="font-mono text-[13px] tabular-nums text-fg" suppressHydrationWarning>
              {dayClock(now)}
            </span>
          </p>

          <button
            type="button"
            onClick={onToggleRun}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line-strong bg-raised px-3 py-1.5 text-sm font-medium text-fg transition-colors hover:border-fuel-400/60 hover:bg-white/[0.04]"
          >
            {running ? <PauseIcon className="size-4 text-fuel-300" /> : <PlayIcon className="size-4 text-fuel-300" />}
            {running ? "Jeda" : "Jalankan"}
            <span className="sr-only"> simulasi</span>
          </button>

          <div role="group" aria-label="Kecepatan simulasi" className="flex items-center gap-1 rounded-lg border border-line bg-raised p-0.5">
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={speed === s}
                title={`${s * 10} menit simulasi per detik`}
                onClick={() => onSpeed(s)}
                className={cx(segButton, "min-w-9 font-mono tabular-nums", speed === s ? segOn : segOff)}
              >
                {s}×
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-1">
            <div role="group" aria-label="Investigator" className="flex items-center gap-1 rounded-lg border border-line bg-raised p-0.5">
              <button
                type="button"
                aria-pressed={mode === "ai"}
                aria-describedby="mode-hint"
                disabled={!aiAvailable}
                title={aiAvailable ? undefined : "Set AI_GATEWAY_API_KEY untuk memakai Claude"}
                onClick={() => onMode("ai")}
                className={cx(segButton, mode === "ai" ? segOn : segOff)}
              >
                <CpuIcon className="size-3.5" />
                {MODE_LABEL.ai}
              </button>
              <button
                type="button"
                aria-pressed={mode === "offline"}
                onClick={() => onMode("offline")}
                className={cx(segButton, mode === "offline" ? segOn : segOff)}
              >
                <ChecklistIcon className="size-3.5" />
                {MODE_LABEL.offline}
              </button>
            </div>
            <p
              id="mode-hint"
              className={cx(
                "max-w-[19rem] truncate px-1 text-[11px] leading-tight",
                aiAvailable ? "font-mono text-faint" : "text-amber-200/80",
              )}
              title={aiHint}
            >
              {aiHint}
            </p>
          </div>
        </div>
      </div>
    </header>
  );
}
