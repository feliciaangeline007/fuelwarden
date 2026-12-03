// Step 4 · Learn. Every verdict and every officer ruling is folded into one
// live row per owner: the owner risk memory the agent reads before deciding.

import type { Flag, PastCase } from "./types.ts";

export type WatchStatus = "CONFIRMED_RISK" | "SUSPECTED" | "WATCH" | "CLEARED" | "LOW";

export interface OwnerRiskRow {
  ownerId: string;
  ownerName: string;
  signals: number;
  blockFindings: number;
  verifyFindings: number;
  allowFindings: number;
  maxRisk: number;
  confirmed: number;
  dismissed: number;
  lastSignalId: string;
  lastFlags: Flag[];
  /** Block findings no officer has ruled on yet. */
  openBlocks: number;
  watchStatus: WatchStatus;
}

export const WATCH_LABEL: Record<WatchStatus, string> = {
  CONFIRMED_RISK: "Terbukti",
  SUSPECTED: "Dicurigai",
  WATCH: "Dipantau",
  CLEARED: "Dibersihkan petugas",
  LOW: "Risiko rendah",
};

export function foldRiskMemory(cases: PastCase[]): OwnerRiskRow[] {
  const rows = new Map<string, OwnerRiskRow>();
  for (const c of [...cases].sort((a, b) => a.closedAt - b.closedAt)) {
    const row = rows.get(c.ownerId) ?? {
      ownerId: c.ownerId, ownerName: c.ownerName, signals: 0, blockFindings: 0, verifyFindings: 0,
      allowFindings: 0, maxRisk: 0, confirmed: 0, dismissed: 0, lastSignalId: c.signalId, lastFlags: c.flags,
      openBlocks: 0, watchStatus: "LOW" as WatchStatus,
    };
    row.signals += 1;
    if (c.action === "BLOCK_QR") row.blockFindings += 1;
    if (c.action === "BLOCK_QR" && !c.ruling) row.openBlocks += 1;
    if (c.action === "VERIFY") row.verifyFindings += 1;
    if (c.action === "ALLOW") row.allowFindings += 1;
    row.maxRisk = Math.max(row.maxRisk, c.riskScore);
    if (c.ruling?.decision === "CONFIRMED") row.confirmed += 1;
    if (c.ruling?.decision === "DISMISSED") row.dismissed += 1;
    row.lastSignalId = c.signalId;
    row.lastFlags = c.flags;
    rows.set(c.ownerId, row);
  }
  for (const row of rows.values()) {
    row.watchStatus =
      row.confirmed > 0 ? "CONFIRMED_RISK"
      : row.openBlocks > 0 ? "SUSPECTED"
      : row.dismissed > 0 ? "CLEARED"
      : row.verifyFindings > 0 ? "WATCH"
      : "LOW";
  }
  return [...rows.values()];
}
