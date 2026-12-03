// Display helpers for the dashboard: Indonesian number formats, labels and the
// semantic colour tones. UI-only; the engine never imports this file.

import { THRESHOLDS } from "../fw/analyst.ts";
import type { WatchStatus } from "../fw/memory.ts";
import type { Action, CaseRecord, Decision, InvestigationMode, Stance } from "../fw/types.ts";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

const fmt0 = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
const fmt1 = new Intl.NumberFormat("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmt2 = new Intl.NumberFormat("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 1.234 */
export const num = (n: number): string => fmt0.format(n);

/** Risk score with two decimals: 0,93 */
export const riskText = (r: number): string => fmt2.format(r);

/** Average investigation latency for the flow strip: "<1 dtk" below one second. */
export function avgLatency(ms: number, anyDone: boolean): string {
  if (!anyDone) return "—";
  return ms < 1000 ? "<1 dtk" : `${fmt1.format(ms / 1000)} dtk`;
}

/** One investigation's latency: "4 ms" or "12,3 dtk". */
export function latency(ms: number): string {
  return ms < 1000 ? `${fmt0.format(Math.round(ms))} ms` : `${fmt1.format(ms / 1000)} dtk`;
}

/** A tool call's own run time: "0,4 ms". */
export const toolMs = (ms: number): string => `${fmt1.format(ms)} ms`;

/** "Pekanbaru (Rumbai)" → "Rumbai"; other towns unchanged. */
export function shortTown(town: string): string {
  const m = /\(([^)]+)\)/.exec(town);
  return m ? m[1] : town;
}

// ------------------------------------------------------------------ tones

export type Tone = "block" | "verify" | "allow" | "suspect" | "info" | "neutral";

/** Tailwind classes per tone. Kept as literal strings so Tailwind can see them. */
export const TONE: Record<Tone, { badge: string; text: string; dot: string; bar: string; soft: string }> = {
  block: {
    badge: "bg-red-500/15 text-red-200 ring-1 ring-inset ring-red-400/40",
    text: "text-red-300",
    dot: "bg-red-400",
    bar: "bg-red-400",
    soft: "bg-red-500/[0.07]",
  },
  verify: {
    badge: "bg-amber-400/15 text-amber-200 ring-1 ring-inset ring-amber-300/40",
    text: "text-amber-300",
    dot: "bg-amber-300",
    bar: "bg-amber-300",
    soft: "bg-amber-400/[0.06]",
  },
  allow: {
    badge: "bg-emerald-400/15 text-emerald-200 ring-1 ring-inset ring-emerald-300/40",
    text: "text-emerald-300",
    dot: "bg-emerald-400",
    bar: "bg-emerald-400",
    soft: "bg-emerald-400/[0.06]",
  },
  suspect: {
    badge: "bg-orange-400/15 text-orange-200 ring-1 ring-inset ring-orange-300/40",
    text: "text-orange-300",
    dot: "bg-orange-400",
    bar: "bg-orange-400",
    soft: "bg-orange-400/[0.06]",
  },
  info: {
    badge: "bg-sky-400/15 text-sky-200 ring-1 ring-inset ring-sky-300/40",
    text: "text-sky-300",
    dot: "bg-sky-400",
    bar: "bg-sky-400",
    soft: "bg-sky-400/[0.05]",
  },
  neutral: {
    badge: "bg-slate-400/10 text-slate-300 ring-1 ring-inset ring-slate-400/30",
    text: "text-slate-300",
    dot: "bg-slate-400",
    bar: "bg-slate-400",
    soft: "bg-white/[0.03]",
  },
};

// ------------------------------------------------------------------ labels

export const ACTION_META: Record<Action, { label: string; tone: Tone; hint: string }> = {
  BLOCK_QR: { label: "Blokir QR", tone: "block", hint: "indikasi kuat: QR diblokir, tim penindakan diberi tahu" },
  VERIFY: { label: "Verifikasi", tone: "verify", hint: "perlu cek lapangan atau dokumen" },
  ALLOW: { label: "Lolos", tone: "allow", hint: "tidak ada indikasi kuat" },
};

export const STANCE_META: Record<Stance, { label: string; tone: Tone }> = {
  incriminating: { label: "Memberatkan", tone: "block" },
  exculpatory: { label: "Meringankan", tone: "allow" },
  neutral: { label: "Netral", tone: "neutral" },
};

export const WATCH_TONE: Record<WatchStatus, Tone> = {
  CONFIRMED_RISK: "block",
  SUSPECTED: "suspect",
  WATCH: "verify",
  CLEARED: "allow",
  LOW: "neutral",
};

export const DECISION_META: Record<Decision, { label: string; tone: Tone }> = {
  CONFIRMED: { label: "Dikonfirmasi petugas", tone: "block" },
  DISMISSED: { label: "Ditolak petugas", tone: "allow" },
};

export const MODE_LABEL: Record<InvestigationMode, string> = {
  ai: "Agen AI (Claude)",
  offline: "Analis offline",
};

/** What each investigator tool does, for the tool-trail tooltips. */
export const TOOL_HINT: Record<string, string> = {
  investigate_owner: "Registri pemilik, QR, kendaraan, surat rekomendasi dan riwayat pembelian 48 jam",
  station_profile: "Penjualan per operator SPBU dalam 24 jam, termasuk yang melebihi kapasitas tangki",
  search_past_cases: "Arsip penindakan dan kasus FuelWarden sebelumnya beserta putusan petugas",
  owner_risk_memory: "Memori risiko pemilik: sinyal, temuan blokir, konfirmasi dan penolakan petugas",
  notify_enforcement: "Peringatan ke tim penindakan",
};

export function riskTone(r: number): Tone {
  return r >= THRESHOLDS.block ? "block" : r >= THRESHOLDS.verify ? "verify" : "allow";
}

export function riskLevel(r: number): string {
  return r >= THRESHOLDS.block ? "tinggi" : r >= THRESHOLDS.verify ? "sedang" : "rendah";
}

export { THRESHOLDS };

// ------------------------------------------------------------------ case filters

export type CaseFilter = "all" | Action | "awaiting";

/** Case cards rendered per "show more" page. */
export const CASE_PAGE = 8;

export function isAwaiting(c: CaseRecord): boolean {
  return c.status === "done" && !c.ruling;
}

export function matchesFilter(c: CaseRecord, f: CaseFilter): boolean {
  if (f === "all") return true;
  if (f === "awaiting") return isAwaiting(c);
  return c.status === "done" && c.result?.verdict.action === f;
}
