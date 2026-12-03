// Validation for what the browser sends the investigation endpoint. The stream
// state lives in the browser, so the server checks its shape and size before
// handing it to the tools (and, in AI mode, to the model).

import { z } from "zod";
import { FLAGS } from "./types.ts";

const id = z.string().min(1).max(40);
const text = (max: number) => z.string().max(max);
const flag = z.enum(FLAGS);
const action = z.enum(["ALLOW", "VERIFY", "BLOCK_QR"]);

export const TransactionSchema = z.object({
  txId: id,
  ts: z.number().int(),
  stationId: id,
  operatorId: id,
  qrId: id,
  plateRead: text(24),
  plateConfidence: z.number().min(0).max(1),
  volumeL: z.number().min(0).max(2000),
  jerrycan: z.boolean(),
  letterId: id.optional(),
});

export const SignalSchema = z.object({
  signalId: id,
  ownerId: id,
  ownerName: text(80),
  qrIds: z.array(id).max(20),
  txIds: z.array(id).max(100),
  stationIds: z.array(id).max(8),
  flags: z.array(flag).max(FLAGS.length),
  hits: z.array(z.object({ flag, qrId: id, txId: id, detail: text(200) })).max(100),
  totalVolumeL: z.number(),
  windowStart: z.number(),
  windowEnd: z.number(),
  closedAt: z.number(),
  summary: text(6000),
});

export const PastCaseSchema = z.object({
  signalId: id,
  ownerId: id,
  ownerName: text(80),
  flags: z.array(flag).max(FLAGS.length),
  action,
  riskScore: z.number().min(0).max(1),
  headline: text(400),
  closedAt: z.number(),
  ruling: z
    .object({ decision: z.enum(["CONFIRMED", "DISMISSED"]), note: text(200), at: z.number() })
    .optional(),
});

export const InvestigateRequestSchema = z.object({
  seed: z.number().int(),
  mode: z.enum(["ai", "offline"]),
  signal: SignalSchema,
  snapshot: z.object({
    now: z.number(),
    transactions: z.array(TransactionSchema).max(3000),
    pastCases: z.array(PastCaseSchema).max(300),
  }),
});

export type InvestigateRequest = z.infer<typeof InvestigateRequestSchema>;
