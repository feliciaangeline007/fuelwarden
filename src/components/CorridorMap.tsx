import { useId } from "react";
import type { StationActivity, TravelLink } from "@/lib/fw/engine.ts";
import { HOUR, MINUTE, clock } from "@/lib/fw/util.ts";
import { ROADS, STATIONS } from "@/lib/fw/world.ts";
import { cx, num, shortTown } from "@/lib/ui/format.ts";
import { MapIcon } from "./icons";
import { Panel } from "./ui";

// A schematic of the corridor: stations projected from lat/lng into a fixed
// viewBox. North–south is compressed so the long corridor fits a panel.
const W = 440;
const H = 420;
const PAD = { l: 96, r: 104, t: 44, b: 46 };

const lats = STATIONS.map((s) => s.lat);
const lngs = STATIONS.map((s) => s.lng);
const MIN_LAT = Math.min(...lats);
const MAX_LAT = Math.max(...lats);
const MIN_LNG = Math.min(...lngs);
const MAX_LNG = Math.max(...lngs);

function project(lat: number, lng: number) {
  return {
    x: PAD.l + ((lng - MIN_LNG) / (MAX_LNG - MIN_LNG || 1)) * (W - PAD.l - PAD.r),
    y: PAD.t + ((MAX_LAT - lat) / (MAX_LAT - MIN_LAT || 1)) * (H - PAD.t - PAD.b),
  };
}

const POS: Record<string, { x: number; y: number }> = Object.fromEntries(
  STATIONS.map((s) => [s.id, project(s.lat, s.lng)]),
);

type Side = "left" | "right" | "above" | "below";
/** Where each station's label sits, chosen so labels clear the roads. */
const LABEL_SIDE: Record<string, Side> = {
  "DMI-01": "right",
  "DRI-01": "right",
  "KDS-01": "left",
  "MNS-01": "above",
  "PRW-01": "right",
  "PKU-02": "left",
  "PKU-01": "left",
  "PKC-01": "below",
};

function labelProps(side: Side, x: number, y: number, r: number) {
  switch (side) {
    case "left":
      return { x: x - r - 7, y: y + 4, textAnchor: "end" as const };
    case "above":
      return { x, y: y - r - 7, textAnchor: "middle" as const };
    case "below":
      return { x, y: y + r + 15, textAnchor: "middle" as const };
    default:
      return { x: x + r + 7, y: y + 4, textAnchor: "start" as const };
  }
}

function radius(sales: number) {
  return 5 + Math.min(9, 2.6 * Math.sqrt(sales));
}

/** A curved path between two stations, bowed so it does not hide the road. */
function arc(a: { x: number; y: number }, b: { x: number; y: number }) {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const bow = Math.min(60, len * 0.22);
  const cx = mx + (-dy / len) * bow;
  const cy = my + (dx / len) * bow;
  return `M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
}

const PEKANBARU = STATIONS.filter((s) => s.town.startsWith("Pekanbaru")).map((s) => POS[s.id]);

export function CorridorMap({
  stations,
  travel,
  now,
  className,
}: {
  stations: Record<string, StationActivity>;
  travel: TravelLink[];
  now: number;
  className?: string;
}) {
  const uid = useId();
  const arrowId = `${uid}-arrow`;
  const titleId = `${uid}-title`;
  const descId = `${uid}-desc`;

  const rows = STATIONS.map((s) => {
    const act = stations[s.id];
    const sales = act?.salesLastHour ?? 0;
    const recent = !!act && act.lastTs > 0 && now - act.lastTs <= 10 * MINUTE;
    const flagged = !!act && act.lastFlaggedTs > 0 && now - act.lastFlaggedTs <= HOUR;
    return { s, act, sales, recent, flagged, r: radius(sales), ...POS[s.id] };
  });
  const flaggedCount = rows.filter((r) => r.flagged).length;
  const totalSales = rows.reduce((a, r) => a + r.sales, 0);
  const town = (id: string) => STATIONS.find((s) => s.id === id)?.town ?? id;

  // The city label sits under the lowest Pekanbaru station label.
  const pkuLabel = PEKANBARU.length
    ? { x: Math.min(...PEKANBARU.map((p) => p.x)) - 14, y: Math.max(...PEKANBARU.map((p) => p.y)) + 22 }
    : null;

  return (
    <Panel
      id="map"
      title="Peta koridor"
      icon={<MapIcon />}
      className={className}
      description="Dumai → Pekanbaru → Pangkalan Kerinci · skematis, utara di atas"
      aside={
        <p className="text-xs text-muted">
          <span className="font-mono tabular-nums text-fg">{num(totalSales)}</span> transaksi/jam ·{" "}
          <span className={cx("font-mono tabular-nums", flaggedCount ? "text-red-300" : "text-fg")}>{num(flaggedCount)}</span> SPBU
          ditandai
        </p>
      }
    >
      <div className="px-2 pt-2 sm:px-3">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-labelledby={`${titleId} ${descId}`}
          className="mx-auto block h-auto max-h-[360px] w-full"
        >
          <title id={titleId}>Peta skematis koridor Dumai–Pekanbaru–Pangkalan Kerinci</title>
          <desc id={descId}>
            {`${STATIONS.length} SPBU, ${totalSales} transaksi dalam satu jam terakhir, ${flaggedCount} SPBU ditandai dalam 60 menit terakhir, ${travel.length} tautan perjalanan mustahil dalam 6 jam terakhir.`}
          </desc>
          <defs>
            <pattern id={`${uid}-grid`} width="22" height="22" patternUnits="userSpaceOnUse">
              <path d="M22 0H0V22" fill="none" stroke="#ffffff" strokeOpacity="0.035" strokeWidth="1" />
            </pattern>
            <marker id={arrowId} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0 0L10 5L0 10Z" fill="#f87171" />
            </marker>
          </defs>

          <rect x="0" y="0" width={W} height={H} rx="14" fill={`url(#${uid}-grid)`} />

          {/* Compass and region label */}
          <g aria-hidden="true" transform={`translate(${W - 26} 30)`} className="text-faint">
            <path d="M0 -14 L5 2 L0 -2 L-5 2 Z" fill="currentColor" />
            <text y="16" textAnchor="middle" fontSize="11" fontWeight="600" fill="currentColor">
              U
            </text>
          </g>
          <text x="16" y="26" fontSize="10.5" letterSpacing="2" fill="#7b889b" fontWeight="600">
            RIAU
          </text>

          {/* Roads: a dark casing with a lighter centre line */}
          <g aria-hidden="true" strokeLinecap="round">
            {ROADS.map(([a, b]) => (
              <line key={`c-${a}-${b}`} x1={POS[a].x} y1={POS[a].y} x2={POS[b].x} y2={POS[b].y} stroke="#1a2230" strokeWidth="9" />
            ))}
            {ROADS.map(([a, b]) => (
              <line
                key={`l-${a}-${b}`}
                x1={POS[a].x}
                y1={POS[a].y}
                x2={POS[b].x}
                y2={POS[b].y}
                stroke="#3a4759"
                strokeWidth="2"
              />
            ))}
          </g>

          {/* Impossible-travel links: one QR code at two stations too far apart */}
          <g aria-hidden="true">
            {travel.map((t, i) => {
              const a = POS[t.from];
              const b = POS[t.to];
              if (!a || !b) return null;
              const age = Math.max(0, now - t.ts);
              const opacity = Math.max(0.3, 1 - age / (6 * HOUR));
              return (
                <path
                  key={`${t.qrId}-${t.ts}-${i}`}
                  d={arc(a, b)}
                  fill="none"
                  stroke="#f87171"
                  strokeWidth="1.8"
                  strokeDasharray="5 4"
                  strokeOpacity={opacity}
                  markerEnd={`url(#${arrowId})`}
                  className="motion-safe:animate-fw-dash"
                >
                  <title>{`${t.qrId}: ${town(t.from)} → ${town(t.to)}, ${clock(t.ts)} WIB`}</title>
                </path>
              );
            })}
          </g>

          {/* Stations */}
          {rows.map(({ s, act, sales, recent, flagged, r, x, y }) => {
            const color = flagged ? "#f87171" : "#fb923c";
            const side = LABEL_SIDE[s.id] ?? "right";
            const label = labelProps(side, x, y, r);
            const tip = [
              `${s.name} · ${s.town}`,
              `${sales} transaksi dalam 1 jam terakhir`,
              act?.lastTs ? `transaksi terakhir ${clock(act.lastTs)} WIB` : "belum ada transaksi",
              act?.lastFlaggedTs ? `terakhir ditandai ${clock(act.lastFlaggedTs)} WIB` : null,
            ]
              .filter(Boolean)
              .join("\n");
            return (
              <g key={s.id}>
                <title>{tip}</title>
                {flagged && <circle cx={x} cy={y} r={r + 7} fill="#ef4444" fillOpacity="0.16" />}
                {recent && (
                  <circle
                    key={act?.lastTs}
                    cx={x}
                    cy={y}
                    r={r + 2}
                    fill="none"
                    stroke={color}
                    strokeWidth="1.5"
                    className="fw-origin motion-safe:animate-fw-ping"
                  />
                )}
                <circle cx={x} cy={y} r={r} fill={color} fillOpacity={flagged ? 0.95 : 0.85} stroke="#0c1117" strokeWidth="2.5" />
                <text
                  {...label}
                  fontSize="12.5"
                  fontWeight={flagged ? 650 : 550}
                  fill={flagged ? "#fecaca" : "#d5dde8"}
                  paintOrder="stroke"
                  stroke="#0c1117"
                  strokeWidth="4"
                  strokeLinejoin="round"
                >
                  {shortTown(s.town)}
                </text>
              </g>
            );
          })}

          {pkuLabel && (
            <text
              x={pkuLabel.x}
              y={pkuLabel.y}
              textAnchor="end"
              fontSize="10"
              letterSpacing="1.6"
              fontWeight="600"
              fill="#7b889b"
            >
              PEKANBARU
            </text>
          )}
        </svg>
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1 border-t border-line px-4 py-2.5 text-[11.5px] text-muted sm:px-5" aria-label="Legenda peta">
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2.5 rounded-full bg-fuel-400" />
          SPBU (ukuran = transaksi 1 jam terakhir)
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2.5 rounded-full border border-fuel-400 ring-2 ring-fuel-400/30" />
          denyut = transaksi &lt;10 menit
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2.5 rounded-full bg-red-400 ring-2 ring-red-500/30" />
          merah = ditandai &lt;60 menit
        </li>
        <li className="inline-flex items-center gap-1.5">
          <svg aria-hidden="true" viewBox="0 0 22 6" className="h-1.5 w-5">
            <path d="M0 3H22" stroke="#f87171" strokeWidth="2" strokeDasharray="4 3" />
          </svg>
          perjalanan mustahil (satu QR, dua SPBU)
        </li>
      </ul>

      <ul className="sr-only" aria-label="Aktivitas per SPBU">
        {rows.map(({ s, sales, flagged }) => (
          <li key={s.id}>
            {`${s.name}, ${s.town}: ${sales} transaksi dalam 1 jam terakhir${flagged ? ", ditandai dalam 60 menit terakhir" : ""}.`}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
