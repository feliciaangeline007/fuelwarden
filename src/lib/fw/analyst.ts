// Step 2–3 without an LLM. The offline analyst calls the same tools as the
// Claude agent and weighs the evidence with fixed, documented weights. It keeps
// the demo working with no API key, and gives the AI agent a baseline to beat.

import type { Action, Alert, EvidenceItem, Signal, ToolCallRecord, Verdict } from "./types.ts";
import {
  investigateOwner,
  notifyEnforcement,
  ownerRiskMemory,
  searchPastCases,
  stationProfile,
  type ToolContext,
} from "./tools.ts";
import { clamp, round } from "./util.ts";

export const THRESHOLDS = { block: 0.7, verify: 0.3 };

export function actionFor(risk: number): Action {
  return risk >= THRESHOLDS.block ? "BLOCK_QR" : risk >= THRESHOLDS.verify ? "VERIFY" : "ALLOW";
}

/** Run a tool and record it in the trail, the way the agent's tool calls are recorded. */
export function traced<T>(trail: ToolCallRecord[], tool: string, input: unknown, fn: () => T): T {
  const t0 = performance.now();
  const out = fn();
  trail.push({ tool, input, ms: round(performance.now() - t0, 1) });
  return out;
}

function plateDistance(a: string, b: string): number {
  if (a.length !== b.length) return Math.max(a.length, b.length);
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d += 1;
  return d;
}

type Story = "ring" | "clone" | "fleet" | "fisher" | "expired" | "noletter" | "misread" | "aux" | "overfill" | "generic";

interface Weighed extends EvidenceItem {
  weight: number;
}

export interface AnalystOutput {
  verdict: Verdict;
  toolTrail: ToolCallRecord[];
  alert?: Alert;
}

export function analyse(ctx: ToolContext, signal: Signal): AnalystOutput {
  const trail: ToolCallRecord[] = [];
  const inv = traced(trail, "investigate_owner", { owner_id: signal.ownerId }, () => investigateOwner(ctx, signal.ownerId));
  const stations = traced(trail, "station_profile", { station_ids: signal.stationIds }, () => stationProfile(ctx, signal.stationIds));
  const past = traced(trail, "search_past_cases", { flags: signal.flags }, () => searchPastCases(ctx, signal.flags, signal.signalId));
  const memory = traced(trail, "owner_risk_memory", { owner_id: signal.ownerId }, () => ownerRiskMemory(ctx, signal.ownerId, signal.signalId));

  const items: Weighed[] = [];
  let score = Math.min(0.12 + 0.03 * signal.flags.length, 0.27);
  const inc = (text: string, weight: number) => {
    items.push({ text, stance: "incriminating", weight });
    score += weight;
  };
  const exc = (text: string, weight: number) => {
    items.push({ text, stance: "exculpatory", weight });
    score -= weight;
  };
  const neu = (text: string, weight = 0) => {
    items.push({ text, stance: "neutral", weight: Math.abs(weight) });
    score += weight;
  };

  if ("error" in inv) {
    const verdict: Verdict = {
      signalId: signal.signalId, ownerId: signal.ownerId, action: "VERIFY", riskScore: 0.5,
      headline: `Pemilik ${signal.ownerId} tidak ditemukan di registri; perlu verifikasi manual.`,
      evidence: [{ text: String(inv.error), stance: "neutral" }], qrIdsToBlock: [],
    };
    return { verdict, toolTrail: trail };
  }

  const owner = inv.owner;
  const vehicles = new Map(inv.vehicles.map((v) => [v.qr_id, v]));
  const rows = new Map(inv.purchases_48h.map((p) => [p.tx_id, p]));
  const has = (f: string) => signal.flags.includes(f as Signal["flags"][number]);
  const hitsOf = (f: string) => signal.hits.filter((h) => h.flag === f);
  let story: Story = "generic";
  const facts: Record<string, string | number> = {};

  // Tank overfills: a modified tank, unless an approved auxiliary tank explains it.
  const overfills = hitsOf("TANK_OVERFILL").map((h) => ({ h, row: rows.get(h.txId), v: vehicles.get(h.qrId) }));
  const explained = overfills.filter(({ row, v }) => v && row && v.approved_aux_tank_l > 0 && row.volume_l <= (v.tank_l + v.approved_aux_tank_l) * 1.05);
  const unexplained = overfills.filter((o) => !explained.includes(o));
  if (explained.length) {
    const { row, v } = explained[0];
    exc(`${v!.qr_id} punya tangki tambahan ${v!.approved_aux_tank_l} L yang lulus uji KIR (berlaku s.d. ${v!.kir_valid_until}); kapasitas total ${v!.tank_l + v!.approved_aux_tank_l} L, jadi ${row!.volume_l} L masih wajar.`, 0.06);
    story = "aux";
    facts.volume = row!.volume_l;
  }
  if (unexplained.length) {
    const { row, v } = unexplained[0];
    if (v && row && !row.cctv_plate_matches && row.cctv_confidence >= 0.85 && !(row.cctv_plate_registered_to ?? "").includes("pemilik yang sama")) {
      // Another vehicle filled up on this QR code: the overfill says nothing about the owner's tank.
      inc(`${v.qr_id} dipakai mengisi ${row.volume_l} L di ${row.town}, melebihi tangki terdaftar ${v.tank_l} L, oleh kendaraan berplat ${row.cctv_plate}, bukan kendaraan pemilik.`, 0.1);
    } else if (v && row) {
      inc(`${v.qr_id} (${v.model}, tangki terdaftar ${v.tank_l} L) diisi ${row.volume_l} L sekaligus di ${row.town}: tangki kemungkinan dimodifikasi.`, 0.28);
    }
    const qrs = new Set(unexplained.map((o) => o.h.qrId));
    if (unexplained.length > 1) {
      inc(`Total ${unexplained.length} pengisian melebihi kapasitas tangki pada ${qrs.size} QR dalam satu jendela.`, Math.min(0.05 * (unexplained.length - 1), 0.15));
    }
    story = "overfill";
    facts.overfills = unexplained.length;
  }

  // Camera plate reads.
  let sameOwnerPlate = false;
  let strongForeignPlate = false;
  const misreads: string[] = [];
  for (const h of hitsOf("PLATE_MISMATCH")) {
    const row = rows.get(h.txId);
    const v = vehicles.get(h.qrId);
    if (!row || !v) continue;
    const conf = Math.round(row.cctv_confidence * 100);
    const reg = row.cctv_plate_registered_to ?? "";
    if (reg.includes("pemilik yang sama")) {
      if (!sameOwnerPlate) {
        inc(`CCTV ${row.town} membaca plat ${row.cctv_plate} (yakin ${conf}%) saat QR ${h.qrId} dipakai; plat itu terdaftar pada ${reg}: satu kendaraan memakai beberapa QR.`, 0.25);
      } else {
        inc(`Plat kendaraan lain milik pemilik yang sama kembali terbaca pada ${h.qrId} di ${row.town}.`, 0.05);
      }
      sameOwnerPlate = true;
    } else if (row.cctv_confidence >= 0.85) {
      if (!strongForeignPlate) {
        inc(
          reg.startsWith("tidak terdaftar")
            ? `Kendaraan berplat ${row.cctv_plate} (yakin ${conf}%), yang tidak terdaftar untuk solar subsidi, memakai QR ${h.qrId} di ${row.town}.`
            : `CCTV ${row.town} membaca plat ${row.cctv_plate} (yakin ${conf}%) milik ${reg}, bukan kendaraan pemilik QR ${h.qrId}.`,
          0.22,
        );
        facts.cloneQr = h.qrId;
        facts.foreignPlate = row.cctv_plate;
        facts.foreignTown = row.town;
      }
      strongForeignPlate = true;
    } else if (plateDistance(row.cctv_plate, v.plate) <= 1) {
      misreads.push(h.txId);
      if (misreads.length === 1) {
        exc(`CCTV membaca ${row.cctv_plate} dengan keyakinan rendah (${conf}%); hanya beda 1 karakter dari plat terdaftar ${v.plate}: kemungkinan salah baca kamera.`, 0.04);
        facts.conf = conf;
      }
    } else {
      neu(`Plat terbaca ${row.cctv_plate} (yakin ${conf}%) berbeda dari ${v.plate}; keyakinan rendah, perlu dicek manual.`, 0.08);
    }
  }
  if (misreads.length && !sameOwnerPlate && !strongForeignPlate && story === "generic") story = "misread";

  // One QR code in two places at once.
  const travel = hitsOf("IMPOSSIBLE_TRAVEL")[0];
  if (travel) {
    facts.qr = travel.qrId;
    const row = rows.get(travel.txId);
    const idx = row ? inv.purchases_48h.findIndex((p) => p.tx_id === row.tx_id) : -1;
    const prevTown = idx > 0 ? inv.purchases_48h.slice(0, idx).reverse().find((p) => p.qr_id === row!.qr_id)?.town : undefined;
    if (row) {
      inc(`QR ${travel.qrId} dipindai di ${prevTown ?? "SPBU lain"} lalu di ${row.town}: ${row.km_from_previous} km dalam ${row.minutes_from_previous} menit (${row.implied_speed_kmh} km/jam). Satu QR dipakai dua kendaraan.`, 0.3);
      facts.km = row.km_from_previous ?? 0;
      facts.min = row.minutes_from_previous ?? 0;
    } else {
      inc(`QR ${travel.qrId}: ${travel.detail}.`, 0.3);
    }
  }

  const quota = hitsOf("QUOTA_BREACH")[0];
  if (quota) inc(`${quota.qrId}: ${quota.detail}.`, 0.1);
  const rapid = hitsOf("RAPID_REFILL")[0];
  if (rapid) inc(`${rapid.qrId}: isi ulang beruntun, ${rapid.detail}.`, 0.06);

  // Several QR codes under one owner: normal for a registered fleet, a red flag for a person.
  if (has("MULTI_QR_OWNER")) {
    const used = new Set(inv.purchases_48h.map((p) => p.qr_id));
    if (owner.kind === "Perusahaan" && owner.registered_fleet) {
      exc(`${owner.name} adalah armada perusahaan terdaftar (${owner.occupation}), terdaftar ${owner.registered_days_ago} hari lalu; banyak QR wajar untuk armada.`, 0.05);
      const clean = inv.purchases_48h.every((p) => {
        const v = vehicles.get(p.qr_id);
        return p.cctv_plate_matches && v && v.litres_last_24h <= v.daily_limit_l && (v.tank_l === 0 || p.volume_l <= (v.tank_l + v.approved_aux_tank_l) * 1.05);
      });
      if (clean) exc(`Semua ${inv.purchases_48h.length} pengisian armada cocok dengan plat CCTV dan di bawah kuota serta kapasitas tangki.`, 0.03);
      story = clean && story === "generic" ? "fleet" : story;
      facts.trucks = used.size;
    } else {
      inc(`Satu orang (${owner.name}, ${owner.occupation}) memegang ${owner.qr_codes} QR; ${used.size} di antaranya dipakai dalam 48 jam terakhir.`, 0.18);
      if (owner.registered_days_ago < 60) inc(`Pemilik baru terdaftar ${owner.registered_days_ago} hari lalu.`, 0.06);
      facts.qrs = owner.qr_codes;
    }
  }

  // Jerry cans need a valid recommendation letter.
  if (has("JERRYCAN")) {
    const jr = hitsOf("JERRYCAN")[0];
    const v = vehicles.get(jr.qrId);
    const letter = v?.recommendation_letter;
    if (letter && letter.valid_now && v!.litres_last_24h <= letter.daily_quota_l) {
      exc(`Surat rekomendasi ${letter.letter_id} dari ${letter.issuer} berlaku s.d. ${letter.valid_until}; kuota ${letter.daily_quota_l} L/hari, terpakai ${v!.litres_last_24h} L.`, 0.05);
      exc(`Riwayat surat: ${letter.note}`, 0.01);
      if (story === "generic") story = "fisher";
      facts.letter = letter.letter_id;
      facts.quota = letter.daily_quota_l;
      facts.used = v!.litres_last_24h;
    } else if (letter && !letter.valid_now) {
      inc(`Surat rekomendasi ${letter.letter_id} sudah kedaluwarsa (${letter.valid_until}). ${letter.note}`, 0.3);
      story = "expired";
      facts.letter = letter.letter_id;
    } else if (letter) {
      inc(`Pembelian jeriken ${v!.litres_last_24h} L dalam 24 jam melebihi kuota surat ${letter.letter_id} (${letter.daily_quota_l} L/hari).`, 0.25);
    } else {
      inc("Pembelian jeriken tanpa surat rekomendasi yang tercatat.", 0.4);
      story = "noletter";
    }
  }

  // A pump operator who keeps filling past tank capacity, and served this owner's own overfills.
  const overfillOps = new Set(unexplained.map((o) => o.row?.operator).filter((x): x is string => !!x));
  for (const st of stations.stations) {
    if (!("operators" in st) || !st.operators) continue;
    const op = st.operators.find((o) => overfillOps.has(o.operator) && o.sales_above_tank_capacity >= 2);
    if (op) {
      inc(`Operator ${op.operator} di ${st.town} melayani ${op.sales_above_tank_capacity} pengisian melebihi kapasitas tangki dalam 24 jam (${op.above_capacity_examples.join("; ")}).`, 0.1);
      break;
    }
  }

  // A long-standing owner whose own vehicle still fills up at home: likely a clone victim.
  let victim = false;
  if (travel || strongForeignPlate) {
    const home = inv.purchases_48h.find((p) => p.cctv_plate_matches && vehicles.get(p.qr_id)?.home_station === p.station);
    if (owner.registered_days_ago > 180 && home && owner.kind === "Perorangan" && !sameOwnerPlate) {
      victim = true;
      exc(`${owner.name} terdaftar ${owner.registered_days_ago} hari dan pengisian di SPBU asal (${home.town}, ${home.time}) cocok dengan platnya: pemilik kemungkinan korban kloning QR.`, 0);
    }
  }

  // Learning: earlier FuelWarden cases with the same flags, and how officers ruled.
  const ruled = past.earlier_fuelwarden_cases.filter((c) => c.officer_ruling !== "BELUM DIPUTUS");
  const dismissed = ruled.filter((c) => c.officer_ruling === "DISMISSED");
  const confirmed = ruled.filter((c) => c.officer_ruling === "CONFIRMED");
  if (dismissed.length) {
    const notes = dismissed.map((c) => c.officer_note).filter(Boolean).slice(0, 2);
    exc(`Petugas menolak ${dismissed.length} temuan serupa sebelumnya (${dismissed.map((c) => c.case_id).join(", ")})${notes.length ? `: "${notes.join('"; "')}"` : ""}.`, Math.min(0.03 * dismissed.length, 0.09));
  }
  if (confirmed.length) {
    inc(`Petugas mengonfirmasi ${confirmed.length} temuan serupa sebelumnya (${confirmed.map((c) => c.case_id).join(", ")}).`, Math.min(0.03 * confirmed.length, 0.06));
  }
  const archive = past.archive_cases.find((c) => c.similarity >= 0.5);
  if (archive) {
    neu(`Kasus arsip ${archive.case_id} (${archive.outcome}): ${archive.lesson}`, archive.outcome === "TERBUKTI" ? 0.03 : -0.03);
  }

  // Learning: this owner's own record in the risk memory.
  const row = memory.row;
  if (row) {
    if (row.confirmed > 0) {
      inc(`Petugas sudah ${row.confirmed}× mengonfirmasi pelanggaran ${owner.name} sebelumnya.`, 0.2);
      if (row.lastFlags.some((f) => signal.flags.includes(f))) inc("Polanya sama dengan pelanggaran yang sudah dikonfirmasi: pelanggar berulang.", 0.15);
    } else if (row.dismissed > 0) {
      exc(`Temuan sebelumnya atas ${owner.name} ditolak petugas ${row.dismissed}×.`, 0.08);
    }
    if (row.openBlocks > 0) inc(`Masih ada ${row.openBlocks} rekomendasi blokir untuk pemilik ini yang belum diputus petugas.`, 0.05);
  }

  const risk = round(clamp(score, 0.01, 0.99), 2);
  const action = actionFor(risk);
  if (action === "BLOCK_QR") {
    if (victim) story = "clone";
    else if (has("MULTI_QR_OWNER") && owner.kind === "Perorangan") story = "ring";
  }

  const top = [...items].filter((i) => i.stance === "incriminating").sort((a, b) => b.weight - a.weight)[0];
  const topExc = [...items].filter((i) => i.stance === "exculpatory").sort((a, b) => b.weight - a.weight)[0];
  const short = (t?: string) => (t ? t.split(":")[0].replace(/\.$/, "") : "");

  let headline: string;
  if (action === "BLOCK_QR" && story === "clone") {
    // Caught by an impossible trip, by a camera reading a foreign plate, or both.
    const how =
      facts.km !== undefined
        ? `dipakai kendaraan lain ${facts.km} km jauhnya dalam ${facts.min} menit`
        : facts.foreignPlate !== undefined
          ? `kamera ${facts.foreignTown} membaca plat lain (${facts.foreignPlate}) saat QR ini dipakai`
          : "dipakai di dua tempat dalam waktu yang mustahil";
    headline = `QR ${facts.qr ?? facts.cloneQr ?? signal.qrIds[0]} milik ${owner.name} kemungkinan dikloning: ${how}. Blokir dan terbitkan ulang QR; pemilik kemungkinan korban.`;
  } else if (action === "BLOCK_QR" && story === "ring") {
    headline = `Pola sindikat pelangsir: ${owner.name} memakai ${facts.qrs} QR${facts.overfills ? `, ${facts.overfills} pengisian melebihi tangki` : ""}${sameOwnerPlate ? ", satu kendaraan berganti QR" : ""}. Blokir QR dan kirim petugas.`;
  } else if (action === "BLOCK_QR") {
    headline = `Indikasi kuat penyalahgunaan solar subsidi oleh ${owner.name}: ${short(top?.text)}. Blokir QR.`;
  } else if (action === "VERIFY" && story === "expired") {
    headline = `Surat rekomendasi ${facts.letter} sudah kedaluwarsa: verifikasi nelayan dan dokumennya sebelum pembelian jeriken berikutnya.`;
  } else if (action === "VERIFY") {
    headline = `Perlu verifikasi lapangan untuk ${owner.name}: ${short(top?.text)}.`;
  } else if (story === "fleet") {
    headline = `Armada terdaftar ${owner.name}: ${facts.trucks} truk mengisi sesuai kuota dan plat cocok. Tidak ada indikasi pelangsiran.`;
  } else if (story === "fisher") {
    headline = `Nelayan dengan surat rekomendasi ${facts.letter} yang berlaku; ${facts.used} L masih di bawah kuota ${facts.quota} L. Pembelian sah.`;
  } else if (story === "misread") {
    headline = `Kemungkinan salah baca CCTV (beda 1 karakter, keyakinan ${facts.conf}%); riwayat kendaraan wajar.`;
  } else if (story === "aux") {
    headline = `Tangki tambahan resmi (lulus uji KIR) menjelaskan pengisian ${facts.volume} L. Tidak ada indikasi tangki modifikasi.`;
  } else {
    headline = `Tidak ada indikasi kuat penyalahgunaan${topExc ? `: ${short(topExc.text)}` : ""}.`;
  }

  const order = { incriminating: 0, exculpatory: 1, neutral: 2 } as const;
  const evidence = items
    .sort((a, b) => order[a.stance] - order[b.stance] || b.weight - a.weight)
    .slice(0, 10)
    .map(({ text, stance }) => ({ text, stance }));

  let qrIdsToBlock: string[] = [];
  if (action === "BLOCK_QR") {
    // A ring loses every QR code it holds; otherwise block the codes this signal caught.
    qrIdsToBlock = story === "ring" ? inv.vehicles.map((v) => v.qr_id) : [...new Set(signal.hits.map((h) => h.qrId))];
    if (!qrIdsToBlock.length) qrIdsToBlock = [...signal.qrIds];
  }

  const verdict: Verdict = { signalId: signal.signalId, ownerId: signal.ownerId, action, riskScore: risk, headline, evidence, qrIdsToBlock };
  let alert: Alert | undefined;
  if (action === "BLOCK_QR") {
    const args = { signalId: signal.signalId, action, riskScore: risk, headline };
    alert = traced(trail, "notify_enforcement", { signal_id: args.signalId, action, risk_score: risk }, () => notifyEnforcement(ctx.snapshot.now, args));
  }
  return { verdict, toolTrail: trail, alert };
}
