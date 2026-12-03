import { connection } from "next/server";
import { MODEL, aiAvailable } from "@/lib/fw/agent.ts";

export async function GET() {
  await connection();
  return Response.json({ ai: aiAvailable(), model: MODEL });
}
