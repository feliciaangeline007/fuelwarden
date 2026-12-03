import type { ReactNode } from "react";
import type { EngineStats } from "@/lib/fw/engine.ts";
import type { InvestigationMode } from "@/lib/fw/types.ts";
import { MODE_LABEL, avgLatency, cx, num } from "@/lib/ui/format.ts";
import { ArrowRightIcon } from "./icons";

/** A count with its label. The colour (with the label) only applies once the count is above zero. */
function Metric({ value, label, tone }: { value: number | string; label: string; tone?: string }) {
  const show = typeof value === "number" ? num(value) : value;
  const lit = tone && (typeof value !== "number" || value > 0);
  return (
    <div className="flex items-baseline gap-1.5">
      <dt className="order-2 text-xs text-muted">{label}</dt>
      <dd className={cx("order-1 text-[22px] font-semibold leading-none tracking-tight tabular-nums", lit ? tone : "text-fg")}>
        {show}
      </dd>
    </div>
  );
}

interface Step {
  n: number;
  title: string;
  tag: string;
  body: string;
  metrics: ReactNode;
}

export function FlowStrip({
  stats,
  awaiting,
  mode,
  model,
}: {
  stats: EngineStats;
  awaiting: number;
  mode: InvestigationMode;
  model?: string;
}) {
  const investigator = mode === "ai" ? `${MODE_LABEL.ai}${model ? ` · ${model}` : ""}` : MODE_LABEL.offline;
  const steps: Step[] = [
    {
      n: 1,
      title: "Deteksi",
      tag: "Aliran transaksi · 7 aturan",
      body: "Tujuh aturan murah dan sengaja berisik memeriksa setiap pengisian; bendera dikelompokkan per pemilik dalam jendela 60 menit.",
      metrics: (
        <>
          <Metric value={stats.transactions} label="transaksi" />
          <Metric value={stats.flaggedTransactions} label="ditandai" tone="text-red-300" />
          <Metric value={stats.signals} label="sinyal" />
        </>
      ),
    },
    {
      n: 2,
      title: "Investigasi",
      tag: investigator,
      body: "Investigator memanggil alat yang sama: registri pemilik, profil SPBU, kasus lampau, dan memori risiko pemilik.",
      metrics: (
        <>
          <Metric value={stats.investigating} label="berjalan" tone="text-sky-300" />
          <Metric value={stats.queued} label="antre" />
          <Metric value={stats.investigated} label="selesai" />
          <Metric value={avgLatency(stats.avgLatencyMs, stats.investigated > 0)} label="rata-rata" />
        </>
      ),
    },
    {
      n: 3,
      title: "Tindak",
      tag: "Lolos · Verifikasi · Blokir QR",
      body: "Keputusan dengan skor risiko dan bukti yang dikutip. Blokir QR langsung memberi tahu tim penindakan.",
      metrics: (
        <>
          <Metric value={stats.actions.ALLOW} label="lolos" tone="text-emerald-300" />
          <Metric value={stats.actions.VERIFY} label="verifikasi" tone="text-amber-300" />
          <Metric value={stats.actions.BLOCK_QR} label="blokir" tone="text-red-300" />
          <Metric value={stats.alerts} label="peringatan terkirim" />
        </>
      ),
    },
    {
      n: 4,
      title: "Belajar",
      tag: "Memori risiko pemilik",
      body: "Petugas mengonfirmasi atau menolak setiap kasus; putusannya dibaca investigator pada kasus berikutnya.",
      metrics: (
        <>
          <Metric value={stats.confirmed} label="dikonfirmasi" tone="text-red-300" />
          <Metric value={stats.dismissed} label="ditolak petugas" tone="text-emerald-300" />
          <Metric value={awaiting} label="menunggu putusan" />
        </>
      ),
    },
  ];

  return (
    <section id="flow" aria-labelledby="flow-title" className="scroll-mt-24">
      <h2 id="flow-title" className="sr-only">
        Alur kerja FuelWarden
      </h2>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
        <p className="max-w-3xl text-[15px] leading-relaxed text-muted">
          <span className="font-semibold text-fg">Pelangsir menyedot solar subsidi</span> lewat banyak QR, tangki modifikasi dan
          QR kloning. FuelWarden memeriksa setiap transaksi saat terjadi, dalam empat langkah:
        </p>
        <p className="text-xs text-faint">
          {num(stats.openWindows)} jendela terbuka · {num(stats.suppressed)} sinyal ditahan jeda 18 jam
        </p>
      </div>
      <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((s, i) => (
          <li
            key={s.n}
            className="relative flex flex-col rounded-2xl border border-line bg-panel/90 p-4 shadow-[inset_0_1px_0_0_rgb(255_255_255/0.03)]"
          >
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className="grid size-7 shrink-0 place-items-center rounded-full bg-fuel-500/15 font-mono text-sm font-semibold text-fuel-300 ring-1 ring-inset ring-fuel-400/30"
              >
                {s.n}
              </span>
              <h3 className="text-[15px] font-semibold text-fg">
                <span className="sr-only">Langkah {s.n}: </span>
                {s.title}
              </h3>
            </div>
            <p className="mt-2 text-[13px] leading-relaxed text-muted">{s.body}</p>
            <p className="mt-2 truncate font-mono text-[11px] text-fuel-300/90" title={s.tag}>
              {s.tag}
            </p>
            <dl className="mt-3 flex flex-wrap gap-x-4 gap-y-2 border-t border-line pt-3">{s.metrics}</dl>
            {i < steps.length - 1 && (
              <span
                aria-hidden="true"
                className="absolute -right-[13px] top-1/2 z-10 hidden size-[14px] -translate-y-1/2 text-faint xl:block"
              >
                <ArrowRightIcon className="size-[14px]" />
              </span>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
