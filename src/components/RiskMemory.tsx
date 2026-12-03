import { memo, useState } from "react";
import { FLAG_LABEL } from "@/lib/fw/detector.ts";
import { WATCH_LABEL, type OwnerRiskRow } from "@/lib/fw/memory.ts";
import { clock } from "@/lib/fw/util.ts";
import { WATCH_TONE, cx, num } from "@/lib/ui/format.ts";
import { DatabaseIcon } from "./icons";
import { Badge, Empty, Panel, RiskMeter } from "./ui";

const ROWS = 10;

const Row = memo(
  function Row({
    row,
    closedAt,
    onShowCase,
  }: {
    row: OwnerRiskRow;
    closedAt?: number;
    onShowCase: (signalId: string) => void;
  }) {
    const n = (v: number, tone?: string) => (
      <td className={cx("px-3 py-2.5 text-right font-mono tabular-nums", v === 0 ? "text-faint" : (tone ?? "text-fg"))}>{num(v)}</td>
    );
    return (
      <tr className="border-t border-line/70 hover:bg-white/[0.02]">
        <th scope="row" className="px-3 py-2.5 text-left font-normal">
          <span className="block max-w-[14rem] truncate font-medium text-fg" title={row.ownerName}>
            {row.ownerName}
          </span>
          <span className="font-mono text-xs text-faint">{row.ownerId}</span>
        </th>
        <td className="px-3 py-2.5">
          <Badge tone={WATCH_TONE[row.watchStatus]}>{WATCH_LABEL[row.watchStatus]}</Badge>
        </td>
        {n(row.signals)}
        {n(row.blockFindings, "text-red-300")}
        {n(row.verifyFindings, "text-amber-300")}
        <td className="px-3 py-2.5">
          <div className="flex justify-end">
            <RiskMeter value={row.maxRisk} compact />
          </div>
        </td>
        {n(row.confirmed, "text-red-300")}
        {n(row.dismissed, "text-emerald-300")}
        <td className="px-3 py-2.5">
          <button
            type="button"
            onClick={() => onShowCase(row.lastSignalId)}
            className="rounded font-mono text-xs text-fuel-300 underline decoration-fuel-300/30 underline-offset-2 hover:text-fuel-200"
          >
            {row.lastSignalId}
          </button>
          {closedAt !== undefined && <span className="ml-1.5 font-mono text-xs tabular-nums text-faint">{clock(closedAt)}</span>}
          <span className="block max-w-[15rem] truncate text-xs text-muted" title={row.lastFlags.map((f) => FLAG_LABEL[f]).join(", ")}>
            {row.lastFlags.map((f) => FLAG_LABEL[f]).join(", ")}
          </span>
        </td>
      </tr>
    );
  },
  (a, b) =>
    a.closedAt === b.closedAt &&
    a.onShowCase === b.onShowCase &&
    a.row.ownerId === b.row.ownerId &&
    a.row.ownerName === b.row.ownerName &&
    a.row.watchStatus === b.row.watchStatus &&
    a.row.signals === b.row.signals &&
    a.row.blockFindings === b.row.blockFindings &&
    a.row.verifyFindings === b.row.verifyFindings &&
    a.row.maxRisk === b.row.maxRisk &&
    a.row.confirmed === b.row.confirmed &&
    a.row.dismissed === b.row.dismissed &&
    a.row.lastSignalId === b.row.lastSignalId &&
    a.row.lastFlags.join() === b.row.lastFlags.join(),
);

export function RiskMemory({
  memory,
  closedAt,
  onShowCase,
}: {
  memory: OwnerRiskRow[];
  closedAt: Map<string, number>;
  onShowCase: (signalId: string) => void;
}) {
  const [all, setAll] = useState(false);
  const rows = all ? memory : memory.slice(0, ROWS);
  const confirmed = memory.filter((r) => r.watchStatus === "CONFIRMED_RISK").length;

  return (
    <Panel
      id="risk-memory"
      title="Memori risiko pemilik"
      icon={<DatabaseIcon />}
      eyebrow="Langkah 4 · Belajar"
      description="Satu baris hidup per pemilik, dilipat dari setiap keputusan dan putusan petugas. Investigator membacanya lewat alat owner_risk_memory sebelum memutuskan."
      aside={
        <p className="text-xs text-muted">
          <span className="font-mono tabular-nums text-fg">{num(memory.length)}</span> pemilik ·{" "}
          <span className={cx("font-mono tabular-nums", confirmed ? "text-red-300" : "text-fg")}>{num(confirmed)}</span> terbukti
        </p>
      }
    >
      {memory.length === 0 ? (
        <Empty>Memori masih kosong. Baris pertama muncul begitu investigator menyelesaikan kasus.</Empty>
      ) : (
        <>
          <div className="fw-scroll overflow-x-auto">
            <table className="w-full min-w-[860px] border-collapse text-sm">
              <caption className="px-4 pb-2 pt-3 text-left text-xs text-muted sm:px-5">
                Memori risiko pemilik — dibaca investigator sebelum memutuskan
              </caption>
              <thead>
                <tr className="text-[11px] uppercase tracking-[0.08em] text-faint">
                  <th scope="col" className="px-3 py-2 text-left font-semibold">Pemilik</th>
                  <th scope="col" className="px-3 py-2 text-left font-semibold">Status</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold">Sinyal</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold">Blokir</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold">Verifikasi</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold">Risiko maks</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold">Dikonfirmasi</th>
                  <th scope="col" className="px-3 py-2 text-right font-semibold">Ditolak</th>
                  <th scope="col" className="px-3 py-2 text-left font-semibold">Sinyal terakhir</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <Row key={row.ownerId} row={row} closedAt={closedAt.get(row.lastSignalId)} onShowCase={onShowCase} />
                ))}
              </tbody>
            </table>
          </div>
          {memory.length > ROWS && (
            <div className="border-t border-line px-4 py-3 sm:px-5">
              <button
                type="button"
                aria-expanded={all}
                onClick={() => setAll((v) => !v)}
                className="text-sm font-medium text-fuel-300 hover:text-fuel-200"
              >
                {all ? "Tampilkan 10 teratas saja" : `Tampilkan semua ${num(memory.length)} pemilik`}
              </button>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
