// Step 2 · Investigate. The investigator's tools. Both the Claude agent and the
// offline analyst call exactly these functions, over the same registry and the
// same stream snapshot, so their verdicts are comparable.

import type { Action, Alert, Flag, PastCase, Transaction } from "./types.ts";
import { CLASS_LABEL, DAILY_LIMIT_L, type Registry } from "./world.ts";
import { foldRiskMemory, type OwnerRiskRow } from "./memory.ts";
import { DAY, HOUR, MINUTE, clock, dayClock, distanceKm, round, wibHour } from "./util.ts";

/** What the stream processor hands the investigator: recent sales and earlier cases. */
export interface Snapshot {
  now: number;
  transactions: Transaction[];
  pastCases: PastCase[];
}

export interface ToolContext {
  registry: Registry;
  snapshot: Snapshot;
}

// ---------------------------------------------------------------- investigate_owner

export interface PurchaseRow {
  tx_id: string;
  time: string;
  qr_id: string;
  station: string;
  town: string;
  operator: string;
  volume_l: number;
  jerrycan: boolean;
  cctv_plate: string;
  cctv_confidence: number;
  cctv_plate_matches: boolean;
  cctv_plate_registered_to: string | null;
  km_from_previous: number | null;
  minutes_from_previous: number | null;
  implied_speed_kmh: number | null;
}

export function investigateOwner(ctx: ToolContext, ownerId: string) {
  const { registry, snapshot } = ctx;
  const owner = registry.owner(ownerId);
  if (!owner) return { error: `Pemilik ${ownerId} tidak ada di registri.` };
  const vehicles = registry.vehiclesOf(ownerId);
  const qrs = new Set(vehicles.map((v) => v.qrId));
  const txs = snapshot.transactions
    .filter((t) => qrs.has(t.qrId) && snapshot.now - t.ts <= 2 * DAY)
    .sort((a, b) => a.ts - b.ts);

  const lastByQr = new Map<string, Transaction>();
  const purchases: PurchaseRow[] = txs.map((t) => {
    const v = registry.vehicle(t.qrId)!;
    const st = registry.station(t.stationId)!;
    const prev = lastByQr.get(t.qrId);
    lastByQr.set(t.qrId, t);
    let km: number | null = null;
    let minutes: number | null = null;
    let speed: number | null = null;
    if (prev) {
      km = round(distanceKm(registry.station(prev.stationId)!, st), 1);
      minutes = Math.round((t.ts - prev.ts) / MINUTE);
      speed = km > 0 ? round(km / Math.max((t.ts - prev.ts) / HOUR, 1 / 60)) : 0;
    }
    const plateOwner = t.jerrycan || t.plateRead === v.plate ? undefined : registry.vehicleByPlate(t.plateRead);
    return {
      tx_id: t.txId,
      time: dayClock(t.ts),
      qr_id: t.qrId,
      station: t.stationId,
      town: st.town,
      operator: t.operatorId,
      volume_l: t.volumeL,
      jerrycan: t.jerrycan,
      cctv_plate: t.plateRead,
      cctv_confidence: t.plateConfidence,
      cctv_plate_matches: t.jerrycan || t.plateRead === v.plate,
      cctv_plate_registered_to: t.jerrycan || t.plateRead === v.plate
        ? null
        : plateOwner
          ? `${plateOwner.qrId} (pemilik ${plateOwner.ownerId}${plateOwner.ownerId === ownerId ? ", pemilik yang sama" : ""})`
          : "tidak terdaftar untuk solar subsidi",
      km_from_previous: km,
      minutes_from_previous: minutes,
      implied_speed_kmh: speed,
    };
  });

  return {
    owner: {
      owner_id: owner.id,
      name: owner.name,
      kind: owner.kind === "COMPANY" ? "Perusahaan" : "Perorangan",
      id_number: owner.idNumber,
      occupation: owner.occupation,
      registered_days_ago: owner.registeredDaysAgo,
      registered_fleet: !!owner.registeredFleet,
      qr_codes: vehicles.length,
    },
    vehicles: vehicles.map((v) => {
      const letter = registry.letterFor(v.qrId);
      const used24 = txs.filter((t) => t.qrId === v.qrId && snapshot.now - t.ts < DAY).reduce((a, t) => a + t.volumeL, 0);
      const limit = v.vclass === "BOAT" ? letter?.dailyQuotaL ?? 0 : DAILY_LIMIT_L[v.vclass];
      return {
        qr_id: v.qrId,
        plate: v.plate,
        class: CLASS_LABEL[v.vclass],
        model: v.model,
        tank_l: v.tankL,
        approved_aux_tank_l: v.auxTankL ?? 0,
        kir_valid_until: v.kirValidUntil ?? null,
        home_station: v.homeStationId,
        daily_limit_l: limit,
        litres_last_24h: round(used24, 1),
        recommendation_letter: letter
          ? {
              letter_id: letter.id,
              issuer: letter.issuer,
              purpose: letter.purpose,
              daily_quota_l: letter.dailyQuotaL,
              valid_until: letter.validUntil,
              valid_now: new Date(letter.validUntil + "T23:59:59+07:00").getTime() >= snapshot.now,
              note: letter.note,
            }
          : null,
      };
    }),
    purchases_48h: purchases,
  };
}

// ---------------------------------------------------------------- station_profile

export function stationProfile(ctx: ToolContext, stationIds: string[]) {
  const { registry, snapshot } = ctx;
  return {
    stations: stationIds.map((id) => {
      const st = registry.station(id);
      if (!st) return { station: id, error: "SPBU tidak dikenal" };
      const day = snapshot.transactions.filter((t) => t.stationId === id && snapshot.now - t.ts < DAY);
      const isOverfill = (t: Transaction) => {
        const v = registry.vehicle(t.qrId);
        return !!v && !t.jerrycan && v.tankL > 0 && t.volumeL > (v.tankL + (v.auxTankL ?? 0)) * 1.05;
      };
      const night = day.filter((t) => wibHour(t.ts) >= 22 || wibHour(t.ts) < 5);
      return {
        station: id,
        town: st.town,
        sales_24h: day.length,
        litres_24h: round(day.reduce((a, t) => a + t.volumeL, 0)),
        night_sales_share: day.length ? round(night.length / day.length, 2) : 0,
        operators: st.operators.map((op) => {
          const mine = day.filter((t) => t.operatorId === op);
          const over = mine.filter(isOverfill);
          return {
            operator: op,
            sales_24h: mine.length,
            litres_24h: round(mine.reduce((a, t) => a + t.volumeL, 0)),
            sales_above_tank_capacity: over.length,
            above_capacity_examples: over.slice(-3).map((t) => `${clock(t.ts)} ${t.qrId} ${t.volumeL} L`),
          };
        }),
      };
    }),
  };
}

// ---------------------------------------------------------------- search_past_cases

interface ArchiveCase {
  case_id: string;
  flags: Flag[];
  summary: string;
  outcome: "TERBUKTI" | "TIDAK TERBUKTI";
  lesson: string;
}

/** A small, fictional enforcement archive the agent can learn from. */
export const ARCHIVE: ArchiveCase[] = [
  {
    case_id: "ARS-2025-014", flags: ["MULTI_QR_OWNER", "TANK_OVERFILL", "QUOTA_BREACH"],
    summary: "Satu NIK memegang 6 QR pikap; tangki dimodifikasi jadi 300 L; solar dijual ke kontraktor tambang.",
    outcome: "TERBUKTI", lesson: "Banyak QR pribadi + tangki melebihi registri = pola pelangsir klasik.",
  },
  {
    case_id: "ARS-2025-031", flags: ["IMPOSSIBLE_TRAVEL", "PLATE_MISMATCH", "QUOTA_BREACH"],
    summary: "QR truk disalin dari foto struk dan dipakai truk lain di kota berbeda.",
    outcome: "TERBUKTI", lesson: "Pemilik asli adalah korban kloning; QR diblokir dan diterbitkan ulang.",
  },
  {
    case_id: "ARS-2025-047", flags: ["JERRYCAN"],
    summary: "Nelayan membeli 130 L dalam jeriken dengan surat rekomendasi Dinas Perikanan yang berlaku.",
    outcome: "TIDAK TERBUKTI", lesson: "Jeriken dengan surat rekomendasi valid dan di bawah kuota adalah pembelian sah.",
  },
  {
    case_id: "ARS-2025-052", flags: ["JERRYCAN", "QUOTA_BREACH"],
    summary: "Surat rekomendasi kedaluwarsa dipakai pengepul untuk membeli atas nama nelayan.",
    outcome: "TERBUKTI", lesson: "Surat kedaluwarsa perlu verifikasi lapangan sebelum pembelian berikutnya.",
  },
  {
    case_id: "ARS-2026-003", flags: ["MULTI_QR_OWNER"],
    summary: "Perusahaan angkutan terdaftar mengisi 7 truk dalam satu pagi; KIR lengkap, plat cocok.",
    outcome: "TIDAK TERBUKTI", lesson: "Armada perusahaan terdaftar wajar memakai banyak QR.",
  },
  {
    case_id: "ARS-2026-009", flags: ["TANK_OVERFILL"],
    summary: "Truk dengan tangki tambahan yang lulus uji KIR; data registri belum mencatat tangki tambahan.",
    outcome: "TIDAK TERBUKTI", lesson: "Periksa tangki tambahan resmi sebelum menuduh tangki modifikasi.",
  },
  {
    case_id: "ARS-2026-011", flags: ["PLATE_MISMATCH"],
    summary: "CCTV salah membaca plat kotor (keyakinan 52%); hanya satu digit berbeda.",
    outcome: "TIDAK TERBUKTI", lesson: "Beda satu karakter dengan keyakinan rendah biasanya salah baca kamera.",
  },
  {
    case_id: "ARS-2026-018", flags: ["TANK_OVERFILL", "RAPID_REFILL", "MULTI_QR_OWNER"],
    summary: "Operator SPBU memproses pengisian berulang ke pikap yang sama; ditemukan drum di bak pikap.",
    outcome: "TERBUKTI", lesson: "Satu operator yang berulang kali melayani pengisian melebihi tangki menandakan kolusi.",
  },
];

function jaccard(a: Flag[], b: Flag[]): number {
  const A = new Set(a);
  const B = new Set(b);
  const inter = [...A].filter((x) => B.has(x)).length;
  return inter / (A.size + B.size - inter || 1);
}

export function searchPastCases(ctx: ToolContext, flags: Flag[], excludeSignalId?: string) {
  const archive = ARCHIVE.map((c) => ({ ...c, similarity: round(jaccard(flags, c.flags), 2) }))
    .filter((c) => c.similarity > 0)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 3);
  const live = ctx.snapshot.pastCases
    .filter((c) => c.signalId !== excludeSignalId)
    .map((c) => ({ c, similarity: round(jaccard(flags, c.flags), 2) }))
    .filter((x) => x.similarity >= 0.5)
    .sort((a, b) => Number(!!b.c.ruling) - Number(!!a.c.ruling) || b.similarity - a.similarity || b.c.closedAt - a.c.closedAt)
    .slice(0, 6)
    .map(({ c, similarity }) => ({
      case_id: c.signalId,
      owner_id: c.ownerId,
      flags: c.flags,
      similarity,
      fuelwarden_action: c.action,
      risk_score: c.riskScore,
      headline: c.headline,
      officer_ruling: c.ruling?.decision ?? "BELUM DIPUTUS",
      officer_note: c.ruling?.note || null,
    }));
  return { archive_cases: archive, earlier_fuelwarden_cases: live };
}

// ---------------------------------------------------------------- owner_risk_memory

export function ownerRiskMemory(ctx: ToolContext, ownerId: string, excludeSignalId?: string): { row: OwnerRiskRow | null } {
  const rows = foldRiskMemory(ctx.snapshot.pastCases.filter((c) => c.signalId !== excludeSignalId));
  return { row: rows.find((r) => r.ownerId === ownerId) ?? null };
}

// ---------------------------------------------------------------- notify_enforcement

export function notifyEnforcement(
  now: number,
  args: { signalId: string; action: Action; riskScore: number; headline: string },
): Alert {
  return {
    alertId: `ALR-${args.signalId.replace("SIG-", "")}`,
    signalId: args.signalId,
    action: args.action,
    riskScore: args.riskScore,
    headline: args.headline,
    sentAt: now,
  };
}
