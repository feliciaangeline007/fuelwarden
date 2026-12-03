// Streams simulated subsidised-diesel sales to Confluent Cloud. It runs the same
// seeded world and scenarios as the in-browser simulation, one five-minute step
// every STEP_MS / speed milliseconds of real time, and writes each sale to the
// fuel_transactions topic as Avro in Confluent's wire format.
//
//   node scripts/generator.ts --speed=120 --plant-every=36
//
// Credentials: KAFKA_API_KEY / KAFKA_API_SECRET / BOOTSTRAP_SERVERS from the
// environment, or the gitignored .env.kafka.json written by `confluent api-key create -o json`.

import { existsSync, readFileSync } from "node:fs";
import { Kafka, logLevel } from "kafkajs";
import avro from "avsc";
import { DEFAULT_SEED, Registry, type ScenarioKind } from "../src/lib/fw/world.ts";
import { SIM_START, STEP_MS, Simulator } from "../src/lib/fw/simulator.ts";
import { TOPICS, toEvent } from "../src/lib/confluent/events.ts";

const args = new Map(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, "").split("=");
    return [k, v ?? "true"] as const;
  }),
);
const num = (name: string, env: string, fallback: number) => Number(args.get(name) ?? process.env[env] ?? fallback);

const speed = num("speed", "SIM_SPEED", 120);
const plantEvery = num("plant-every", "PLANT_EVERY_STEPS", 36);
const schemaId = num("schema-id", "FUEL_TX_SCHEMA_ID", 100001);
const seed = num("seed", "FUELWARDEN_SEED", DEFAULT_SEED);
const maxSteps = num("steps", "SIM_STEPS", Infinity);
/** Start the simulated clock later than SIM_START, e.g. after a restart, so new sales are not late. */
const startHours = num("start-hours", "SIM_START_HOURS", 0);

function credentials() {
  let key = process.env.KAFKA_API_KEY;
  let secret = process.env.KAFKA_API_SECRET;
  const file = new URL("../.env.kafka.json", import.meta.url);
  if ((!key || !secret) && existsSync(file)) {
    const j = JSON.parse(readFileSync(file, "utf8")) as { api_key: string; api_secret: string };
    key = j.api_key;
    secret = j.api_secret;
  }
  if (!key || !secret) throw new Error("Set KAFKA_API_KEY and KAFKA_API_SECRET (or create .env.kafka.json)");
  const bootstrap = process.env.BOOTSTRAP_SERVERS ?? "lkc-yo5xvjj.us-east-2.aws.public.confluent.cloud:9092";
  return { key, secret, bootstrap: bootstrap.replace(/^SASL_SSL:\/\//, "") };
}

const schema = JSON.parse(readFileSync(new URL("../schemas/fuel_transaction.avsc", import.meta.url), "utf8"));
const type = avro.Type.forSchema(schema);

/** Confluent wire format: magic byte 0, the 4-byte schema ID, then the Avro body. */
function encode(value: object): Buffer {
  const header = Buffer.alloc(5);
  header.writeUInt8(0, 0);
  header.writeUInt32BE(schemaId, 1);
  return Buffer.concat([header, type.toBuffer(value)]);
}

const { key, secret, bootstrap } = credentials();
const kafka = new Kafka({
  clientId: "fuelwarden-generator",
  brokers: [bootstrap],
  ssl: true,
  sasl: { mechanism: "plain", username: key, password: secret },
  logLevel: logLevel.WARN,
});
const producer = kafka.producer({ allowAutoTopicCreation: false });

const registry = new Registry(seed);
const sim = new Simulator(registry, SIM_START + startHours * 3_600_000);
const kinds: ScenarioKind[] = ["RING", "CLONE", "FISHER", "FLEET"];
let steps = 0;
let sent = 0;
let busy = false;

async function tick() {
  if (busy) return;
  busy = true;
  try {
    if (plantEvery > 0 && steps % plantEvery === 6) {
      const kind = kinds[Math.floor(steps / plantEvery) % kinds.length];
      const p = sim.plant(kind);
      console.log(`planted ${kind} → ${p.ownerId} (${p.ownerName})`);
    }
    const txs = sim.step().sort((a, b) => a.ts - b.ts);
    steps += 1;
    if (txs.length) {
      await producer.send({
        topic: TOPICS.transactions,
        acks: -1,
        messages: txs.map((tx) => ({ key: tx.qrId, value: encode(toEvent(registry, tx)) })),
      });
      sent += txs.length;
    }
    if (steps % 12 === 0) {
      console.log(`${new Date(sim.now).toISOString()} sim · step ${steps} · ${sent} sales sent`);
    }
    if (steps >= maxSteps) await shutdown();
  } finally {
    busy = false;
  }
}

async function shutdown() {
  clearInterval(timer);
  await producer.disconnect();
  console.log(`stopped after ${steps} steps, ${sent} sales`);
  process.exit(0);
}

await producer.connect();
console.log(`connected to ${bootstrap}; one 5-minute step every ${Math.round(STEP_MS / speed)} ms (×${speed})`);
const timer = setInterval(() => {
  tick().catch((err: unknown) => console.error("send failed:", err instanceof Error ? err.message : err));
}, STEP_MS / speed);
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
