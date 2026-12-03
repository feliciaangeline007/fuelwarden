import { memo } from "react";
import type { FeedItem } from "@/lib/fw/engine.ts";
import { clock, litres } from "@/lib/fw/util.ts";
import { cx, num } from "@/lib/ui/format.ts";
import { ActivityIcon, JerrycanIcon } from "./icons";
import { Empty, FlagChip, Panel } from "./ui";

// FeedItem objects are created once per sale and never mutated, so a row can
// be memoised on the item itself.
const FeedRow = memo(function FeedRow({ item }: { item: FeedItem }) {
  const { tx, flags } = item;
  const flagged = flags.length > 0;
  const plateDiffers = !tx.jerrycan && tx.plateRead !== item.plate;
  return (
    <li
      className={cx(
        "relative grid grid-cols-[3rem_minmax(0,1fr)_auto] gap-x-3 px-4 py-2.5 motion-safe:animate-fw-in sm:px-5",
        flagged && "bg-red-500/[0.07]",
      )}
    >
      {flagged && <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 bg-red-400" />}
      <span className="pt-px font-mono text-xs tabular-nums text-muted">{clock(tx.ts)}</span>
      <div className="min-w-0">
        <p className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-sm font-medium text-fg">{item.town}</span>
          <span className="shrink-0 font-mono text-xs text-fg/85">{item.plate}</span>
        </p>
        <p className="truncate text-xs text-muted" title={`${item.vehicleLabel} · ${item.ownerName} (${item.ownerId})`}>
          {item.vehicleLabel}
        </p>
        {plateDiffers && (
          <p className="text-xs text-red-300">
            CCTV membaca <span className="font-mono">{tx.plateRead}</span>{" "}
            <span className="tabular-nums">({Math.round(tx.plateConfidence * 100)}%)</span>
          </p>
        )}
        {flagged && (
          <p className="mt-1.5 flex flex-wrap gap-1">
            <span className="sr-only">Ditandai: </span>
            {flags.map((f) => (
              <FlagChip key={f} flag={f} />
            ))}
          </p>
        )}
      </div>
      <div className="flex flex-col items-end gap-1">
        <span className="font-mono text-sm tabular-nums text-fg">{litres(tx.volumeL)}</span>
        {tx.jerrycan && (
          <span className="inline-flex items-center gap-1 rounded bg-sky-400/10 px-1.5 py-px text-[11px] font-medium text-sky-200 ring-1 ring-inset ring-sky-300/25">
            <JerrycanIcon className="size-3" />
            Jeriken
          </span>
        )}
      </div>
    </li>
  );
});

export function LiveFeed({ feed, className }: { feed: FeedItem[]; className?: string }) {
  const flagged = feed.filter((f) => f.flags.length).length;
  return (
    <Panel
      id="feed"
      title="Transaksi langsung"
      icon={<ActivityIcon />}
      className={className}
      bodyClassName="flex flex-1 flex-col"
      description={
        <>
          Terbaru di atas. Baris bergaris merah ditandai aturan ({num(flagged)} dari {num(feed.length)} terakhir).
        </>
      }
    >
      {feed.length === 0 ? (
        <Empty>Menunggu transaksi pertama…</Empty>
      ) : (
        <ol
          aria-label="Transaksi solar subsidi terbaru"
          className="fw-scroll max-h-[30rem] flex-1 divide-y divide-line/70 overflow-y-auto xl:max-h-none"
        >
          {feed.map((item) => (
            <FeedRow key={item.tx.txId} item={item} />
          ))}
        </ol>
      )}
    </Panel>
  );
}
