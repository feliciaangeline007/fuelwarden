// The simulated world: fuel stations along real Riau roads, and a registry of
// fictional owners, vehicles and fishermen's recommendation letters.
//
// The registry is deterministic: the same seed always produces the same
// background population, and scenario actors ("planted" by the dashboard) are
// derived from their IDs. That lets the browser and the Vercel Function agree
// on the registry without a database.

import type { Letter, Owner, Station, Vehicle, VehicleClass } from "./types.ts";
import { between, hashSeed, pick, rng } from "./util.ts";

export const DEFAULT_SEED = 20261203;

/** Fictional stations placed in real towns on the Dumai–Pekanbaru–Pangkalan Kerinci corridor. */
export const STATIONS: Station[] = [
  { id: "DMI-01", name: "SPBU DMI-01", town: "Dumai", lat: 1.666, lng: 101.447 },
  { id: "DRI-01", name: "SPBU DRI-01", town: "Duri", lat: 1.286, lng: 101.229 },
  { id: "KDS-01", name: "SPBU KDS-01", town: "Kandis", lat: 0.894, lng: 101.219 },
  { id: "MNS-01", name: "SPBU MNS-01", town: "Minas", lat: 0.747, lng: 101.479 },
  { id: "PRW-01", name: "SPBU PRW-01", town: "Perawang", lat: 0.664, lng: 101.609 },
  { id: "PKU-02", name: "SPBU PKU-02", town: "Pekanbaru (Rumbai)", lat: 0.605, lng: 101.437 },
  { id: "PKU-01", name: "SPBU PKU-01", town: "Pekanbaru (Soekarno-Hatta)", lat: 0.493, lng: 101.417 },
  { id: "PKC-01", name: "SPBU PKC-01", town: "Pangkalan Kerinci", lat: 0.386, lng: 101.857 },
].map((s) => ({ ...s, operators: ["A", "B", "C"].map((x) => `${s.id}/${x}`) }));

/** Road segments drawn on the corridor map. */
export const ROADS: [string, string][] = [
  ["DMI-01", "DRI-01"],
  ["DRI-01", "KDS-01"],
  ["KDS-01", "MNS-01"],
  ["MNS-01", "PKU-02"],
  ["PKU-02", "PKU-01"],
  ["PKU-02", "PRW-01"],
  ["PKU-01", "PKC-01"],
];

/** Demo purchase limits per QR per day, in litres. Configurable; not legal advice. */
export const DAILY_LIMIT_L: Record<VehicleClass, number> = {
  PRIVATE_CAR: 60,
  PUBLIC_TRANSPORT: 80,
  TRUCK: 200,
  BOAT: 0, // boats buy in jerry cans against a recommendation letter's quota
};

export const CLASS_LABEL: Record<VehicleClass, string> = {
  PRIVATE_CAR: "Mobil pribadi / pikap",
  PUBLIC_TRANSPORT: "Angkutan umum",
  TRUCK: "Truk barang",
  BOAT: "Perahu nelayan (jeriken)",
};

const FIRST = [
  "Agus", "Budi", "Dedi", "Eko", "Fajar", "Hendra", "Iwan", "Joko", "Rudi", "Slamet",
  "Yusuf", "Rahmat", "Andi", "Sari", "Dewi", "Rina", "Wati", "Teguh", "Hasan", "Irfan",
  "Zul", "Ridwan", "Syahrul", "Nur", "Ahmad", "Bayu", "Dimas", "Gilang", "Lukman", "Maman",
];
const LAST = [
  "Saputra", "Siregar", "Nasution", "Harahap", "Pratama", "Hidayat", "Lubis", "Simanjuntak",
  "Wijaya", "Gunawan", "Sitompul", "Hutapea", "Purba", "Rangkuti", "Daulay", "Ginting",
];
const CAR_MODELS = ["Toyota Kijang Innova Diesel", "Isuzu Panther", "Mitsubishi Pajero Sport", "Toyota Fortuner"];
const PICKUP_MODELS = ["Mitsubishi L300 Pick Up", "Isuzu Traga", "Suzuki Carry Diesel"];
const BUS_MODELS = ["Isuzu Elf (angkutan)", "Mitsubishi Colt Diesel (bus mini)"];
const TRUCK_MODELS = ["Hino Dutro 130", "Mitsubishi Canter FE 74", "Isuzu Giga FVR", "Hino Ranger"];

export type ScenarioKind = "RING" | "CLONE" | "FISHER" | "FLEET";

export interface ScenarioInfo {
  kind: ScenarioKind;
  label: string;
  description: string;
  truth: "fraud" | "innocent";
}

export const SCENARIOS: ScenarioInfo[] = [
  {
    kind: "RING",
    label: "Sindikat pelangsir",
    description: "Satu orang, 4 QR pikap bertangki modifikasi, satu operator SPBU, satu QR dipakai di dua kota.",
    truth: "fraud",
  },
  {
    kind: "CLONE",
    label: "QR dikloning",
    description: "QR truk sah dipakai kendaraan lain 120 km jauhnya, 24 menit kemudian.",
    truth: "fraud",
  },
  {
    kind: "FISHER",
    label: "Nelayan sah, beli jeriken",
    description: "Nelayan Dumai membeli 120 L dengan surat rekomendasi Dinas Perikanan yang masih berlaku.",
    truth: "innocent",
  },
  {
    kind: "FLEET",
    label: "Armada logistik resmi",
    description: "Perusahaan angkutan terdaftar mengisi 5 truk di 3 SPBU dalam satu pagi.",
    truth: "innocent",
  },
];

function personName(r: () => number): string {
  return `${pick(r, FIRST)} ${pick(r, LAST)[0]}.`;
}

function plate(r: () => number, used: Set<string>): string {
  const letters = "ABCDEFGHJKLMNPRSTUVWXYZ";
  for (;;) {
    const p = `BM ${1000 + Math.floor(r() * 8999)} ${letters[Math.floor(r() * letters.length)]}${letters[Math.floor(r() * letters.length)]}`;
    if (!used.has(p)) {
      used.add(p);
      return p;
    }
  }
}

function maskNik(r: () => number): string {
  return `1471${Math.floor(between(r, 10, 99))}••••••${Math.floor(between(r, 1000, 9999))}`;
}

function maskPhone(r: () => number): string {
  return `0812-••••-${Math.floor(between(r, 1000, 9999))}`;
}

function vehicleFor(
  r: () => number,
  used: Set<string>,
  qrId: string,
  ownerId: string,
  vclass: VehicleClass,
  homeStationId: string,
): Vehicle {
  const kirValidUntil = "2027-0" + (1 + Math.floor(r() * 9)) + "-15";
  if (vclass === "TRUCK") {
    return {
      qrId, ownerId, vclass, homeStationId, kirValidUntil,
      plate: plate(r, used),
      model: pick(r, TRUCK_MODELS),
      tankL: pick(r, [100, 100, 150, 200]),
    };
  }
  if (vclass === "PUBLIC_TRANSPORT") {
    return {
      qrId, ownerId, vclass, homeStationId, kirValidUntil,
      plate: plate(r, used),
      model: pick(r, BUS_MODELS),
      tankL: 70,
    };
  }
  const pickup = r() < 0.4;
  return {
    qrId, ownerId, vclass, homeStationId,
    plate: plate(r, used),
    model: pickup ? pick(r, PICKUP_MODELS) : pick(r, CAR_MODELS),
    tankL: pickup ? 47 : pick(r, [55, 65, 80]),
  };
}

export interface Background {
  owners: Owner[];
  vehicles: Vehicle[];
  letters: Letter[];
  /** QR IDs of a few background actors with a deliberate quirk, for the simulator. */
  quirks: { modifiedTank: string; auxTank: string };
}

/** The everyday population: honest drivers, one fleet, two fishermen, one quiet cheat. */
export function buildBackground(seed: number): Background {
  const r = rng(seed);
  const used = new Set<string>();
  const owners: Owner[] = [];
  const vehicles: Vehicle[] = [];
  const letters: Letter[] = [];
  let qrSeq = 10001;
  const nextQr = () => `QR-${qrSeq++}`;

  const addPerson = (classes: VehicleClass[], occupation: string) => {
    const id = `O-${String(owners.length + 1).padStart(4, "0")}`;
    owners.push({
      id, kind: "PERSON", name: personName(r), idNumber: maskNik(r), phoneMasked: maskPhone(r),
      registeredDaysAgo: Math.floor(between(r, 120, 900)), occupation,
    });
    const home = pick(r, STATIONS).id;
    for (const c of classes) vehicles.push(vehicleFor(r, used, nextQr(), id, c, home));
    return id;
  };

  for (let i = 0; i < 64; i++) addPerson(["PRIVATE_CAR"], pick(r, ["Karyawan swasta", "PNS", "Wiraswasta", "Petani sawit"]));
  for (let i = 0; i < 24; i++) addPerson(["PUBLIC_TRANSPORT"], "Pengemudi angkutan umum");
  for (let i = 0; i < 56; i++) addPerson(["TRUCK"], "Sopir truk / pemilik armada kecil");
  for (let i = 0; i < 12; i++) addPerson(["PRIVATE_CAR", "TRUCK"], "Pedagang");

  // A registered logistics fleet: five trucks under one company.
  const fleetId = "O-0900";
  owners.push({
    id: fleetId, kind: "COMPANY", name: "PT Simulasi Angkutan Sawit", idNumber: "NIB 91203••••••47",
    phoneMasked: "0761-•••-418", registeredDaysAgo: 1460, registeredFleet: true,
    occupation: "Angkutan TBS sawit (armada terdaftar)",
  });
  for (let i = 0; i < 5; i++) {
    const v = vehicleFor(r, used, nextQr(), fleetId, "TRUCK", pick(r, ["KDS-01", "MNS-01", "PKU-02"]));
    vehicles.push({ ...v, tankL: 200, kirValidUntil: "2027-06-30" });
  }

  // Two fishermen who buy in jerry cans: one valid letter, one expired.
  for (const [i, valid] of [[1, true], [2, false]] as const) {
    const id = `O-095${i}`;
    owners.push({
      id, kind: "PERSON", name: personName(r), idNumber: maskNik(r), phoneMasked: maskPhone(r),
      registeredDaysAgo: Math.floor(between(r, 300, 1200)), occupation: "Nelayan",
    });
    const qrId = nextQr();
    vehicles.push({
      qrId, ownerId: id, vclass: "BOAT", homeStationId: "DMI-01",
      plate: `GT 5 No. ${Math.floor(between(r, 100, 999))}/DMI`, model: "Perahu motor 5 GT", tankL: 0,
    });
    letters.push({
      id: `SR-DMI-${2026}${i}`, holderId: id, qrId, issuer: "Dinas Perikanan Kota Dumai", purpose: "NELAYAN",
      dailyQuotaL: 150, validUntil: valid ? "2027-03-31" : "2026-10-31",
      note: valid
        ? "Pembelian 30 hari terakhir: 9 kali, rata-rata 118 L, semua di SPBU DMI-01."
        : "Masa berlaku habis 31 Okt 2026; perpanjangan belum diajukan.",
    });
  }

  // A quiet cheat: a pickup whose tank was enlarged without approval.
  const cheat = addPerson(["PRIVATE_CAR"], "Wiraswasta");
  const cheatVehicle = vehicles[vehicles.length - 1];
  cheatVehicle.model = "Mitsubishi L300 Pick Up";
  cheatVehicle.tankL = 47;
  cheatVehicle.homeStationId = "KDS-01";
  void cheat;

  // A truck with an approved auxiliary tank: looks like an overfill, but is legal.
  const aux = addPerson(["TRUCK"], "Sopir truk antarprovinsi");
  const auxVehicle = vehicles[vehicles.length - 1];
  auxVehicle.tankL = 100;
  auxVehicle.auxTankL = 100;
  auxVehicle.model = "Hino Ranger (tangki tambahan, lulus uji KIR)";
  void aux;

  return {
    owners, vehicles, letters,
    quirks: { modifiedTank: cheatVehicle.qrId, auxTank: auxVehicle.qrId },
  };
}

export interface Cast {
  owner: Owner;
  vehicles: Vehicle[];
  letters: Letter[];
}

/** Scenario actors, derived only from (seed, kind, n), so any process can rebuild them. */
export function scenarioCast(seed: number, kind: ScenarioKind, n: number): Cast {
  const r = rng(hashSeed(seed, kind, n));
  const used = new Set<string>();
  if (kind === "RING") {
    const owner: Owner = {
      id: `O-RING-${n}`, kind: "PERSON", name: personName(r), idNumber: maskNik(r), phoneMasked: maskPhone(r),
      registeredDaysAgo: Math.floor(between(r, 14, 26)), occupation: "Wiraswasta",
    };
    const vehicles = [1, 2, 3, 4].map((i) => ({
      qrId: `QR-R${n}-${i}`, ownerId: owner.id, vclass: "PRIVATE_CAR" as const, homeStationId: "DRI-01",
      plate: plate(r, used), model: "Mitsubishi L300 Pick Up", tankL: 47,
    }));
    return { owner, vehicles, letters: [] };
  }
  if (kind === "CLONE") {
    const owner: Owner = {
      id: `O-CLN-${n}`, kind: "PERSON", name: personName(r), idNumber: maskNik(r), phoneMasked: maskPhone(r),
      registeredDaysAgo: Math.floor(between(r, 500, 1100)), occupation: "Sopir truk / pemilik armada kecil",
    };
    const vehicles: Vehicle[] = [{
      qrId: `QR-C${n}`, ownerId: owner.id, vclass: "TRUCK", homeStationId: "PKC-01",
      plate: plate(r, used), model: "Hino Dutro 130", tankL: 100, kirValidUntil: "2027-04-15",
    }];
    return { owner, vehicles, letters: [] };
  }
  if (kind === "FISHER") {
    const owner: Owner = {
      id: `O-NLY-${n}`, kind: "PERSON", name: personName(r), idNumber: maskNik(r), phoneMasked: maskPhone(r),
      registeredDaysAgo: Math.floor(between(r, 400, 1500)), occupation: "Nelayan",
    };
    const qrId = `QR-N${n}`;
    const vehicles: Vehicle[] = [{
      qrId, ownerId: owner.id, vclass: "BOAT", homeStationId: "DMI-01",
      plate: `GT 6 No. ${Math.floor(between(r, 100, 999))}/DMI`, model: "Perahu motor 6 GT", tankL: 0,
    }];
    const letters: Letter[] = [{
      id: `SR-DMI-N${n}`, holderId: owner.id, qrId, issuer: "Dinas Perikanan Kota Dumai", purpose: "NELAYAN",
      dailyQuotaL: 150, validUntil: "2027-03-31",
      note: "Pembelian 30 hari terakhir: 8 kali, rata-rata 115 L, semua di SPBU DMI-01. Melaut 3–4 hari per trip.",
    }];
    return { owner, vehicles, letters };
  }
  const owner: Owner = {
    id: `O-FLT-${n}`, kind: "COMPANY", name: `PT Simulasi Lintas Andalas ${n > 1 ? n : ""}`.trim(),
    idNumber: "NIB 81204••••••13", phoneMasked: "0761-•••-902", registeredDaysAgo: 2200, registeredFleet: true,
    occupation: "Angkutan barang antarkota (armada terdaftar)",
  };
  const vehicles = [1, 2, 3, 4, 5, 6].map((i) => ({
    qrId: `QR-F${n}-${i}`, ownerId: owner.id, vclass: "TRUCK" as const, homeStationId: pick(r, ["PKU-01", "PKU-02", "MNS-01"]),
    plate: plate(r, used), model: pick(r, ["Hino Ranger", "Isuzu Giga FVR"]), tankL: 200, kirValidUntil: "2027-08-31",
  }));
  return { owner, vehicles, letters: [] };
}

const CAST_ID = /^O-(RING|CLN|NLY|FLT)-(\d+)$/;
const CAST_QR = /^QR-(?:(R)(\d+)-\d+|(C)(\d+)|(N)(\d+)|(F)(\d+)-\d+)$/;
const KIND_BY_TAG: Record<string, ScenarioKind> = { RING: "RING", CLN: "CLONE", NLY: "FISHER", FLT: "FLEET", R: "RING", C: "CLONE", N: "FISHER", F: "FLEET" };

/** One lookup surface over the background population and every scenario cast. */
export class Registry {
  readonly seed: number;
  readonly background: Background;
  private owners = new Map<string, Owner>();
  private vehicles = new Map<string, Vehicle>();
  private byOwner = new Map<string, Vehicle[]>();
  private letters = new Map<string, Letter>();
  private stations = new Map(STATIONS.map((s) => [s.id, s]));
  private casts = new Set<string>();

  constructor(seed = DEFAULT_SEED) {
    this.seed = seed;
    this.background = buildBackground(seed);
    this.add(this.background.owners, this.background.vehicles, this.background.letters);
  }

  private add(owners: Owner[], vehicles: Vehicle[], letters: Letter[]) {
    for (const o of owners) this.owners.set(o.id, o);
    for (const v of vehicles) {
      this.vehicles.set(v.qrId, v);
      const list = this.byOwner.get(v.ownerId) ?? [];
      list.push(v);
      this.byOwner.set(v.ownerId, list);
    }
    for (const l of letters) this.letters.set(l.qrId, l);
  }

  cast(kind: ScenarioKind, n: number): Cast {
    const c = scenarioCast(this.seed, kind, n);
    const key = `${kind}-${n}`;
    if (!this.casts.has(key)) {
      this.casts.add(key);
      this.add([c.owner], c.vehicles, c.letters);
    }
    return c;
  }

  private ensureCastFor(id: string) {
    const o = CAST_ID.exec(id);
    if (o) {
      this.cast(KIND_BY_TAG[o[1]], Number(o[2]));
      return;
    }
    const q = CAST_QR.exec(id);
    if (q) {
      const tag = q[1] ?? q[3] ?? q[5] ?? q[7];
      const n = q[2] ?? q[4] ?? q[6] ?? q[8];
      this.cast(KIND_BY_TAG[tag], Number(n));
    }
  }

  owner(id: string): Owner | undefined {
    if (!this.owners.has(id)) this.ensureCastFor(id);
    return this.owners.get(id);
  }

  vehicle(qrId: string): Vehicle | undefined {
    if (!this.vehicles.has(qrId)) this.ensureCastFor(qrId);
    return this.vehicles.get(qrId);
  }

  vehiclesOf(ownerId: string): Vehicle[] {
    this.owner(ownerId);
    return this.byOwner.get(ownerId) ?? [];
  }

  letterFor(qrId: string): Letter | undefined {
    this.vehicle(qrId);
    return this.letters.get(qrId);
  }

  station(id: string): Station | undefined {
    return this.stations.get(id);
  }

  /** Which registered vehicle carries this plate, if any. */
  vehicleByPlate(plateText: string): Vehicle | undefined {
    for (const v of this.vehicles.values()) if (v.plate === plateText) return v;
    return undefined;
  }
}
