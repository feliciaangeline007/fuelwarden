# FuelWarden

[![ci](https://github.com/feliciaangeline007/fuelwarden/actions/workflows/ci.yml/badge.svg)](https://github.com/feliciaangeline007/fuelwarden/actions/workflows/ci.yml)

**Pengawas berbasis AI yang menangkap penyalahgunaan solar subsidi di SPBU, seperti sindikat pelangsir, langsung dari aliran transaksi.**

**Demo langsung:** [fuelwarden.vercel.app](https://fuelwarden.vercel.app)

> [!NOTE]
> Semua data di proyek ini **disimulasikan**. SPBU-nya fiktif, tetapi ditempatkan di kota-kota nyata di koridor Dumai–Pekanbaru–Pangkalan Kerinci, Riau. Orang, kendaraan, plat, perusahaan, dan surat rekomendasinya fiktif. Tidak ada orang atau perusahaan nyata yang dituduh melakukan apa pun.

---

## Masalahnya

Solar subsidi (biosolar) dijual jauh lebih murah daripada solar nonsubsidi. Selisih harga itu membuat sebagian orang membeli solar subsidi di SPBU lalu menjualnya lagi ke industri, tambang, atau perkebunan. Pembeli seperti ini disebut *pelangsir*. Solar yang seharusnya untuk angkutan umum, truk barang, nelayan, dan petani bocor ke pihak yang tidak berhak.

Setiap kendaraan yang berhak didaftarkan dan mendapat QR code, dan setiap QR punya batas pembelian harian. Pelangsir mengakalinya dengan beberapa cara:

- **Banyak QR, satu orang.** Satu orang mendaftarkan beberapa kendaraan, lalu satu kendaraan mengisi berulang kali dengan QR yang berbeda.
- **QR kloning.** QR milik orang lain disalin, misalnya dari foto struk, lalu dipakai kendaraan lain di kota lain.
- **Tangki modifikasi.** Tangki pikap atau truk diperbesar, sehingga sekali isi jauh melebihi tangki yang terdaftar.
- **Operator yang ikut bermain.** Operator pompa meloloskan pengisian yang jelas melebihi tangki, berkali-kali.
- **Surat rekomendasi palsu atau kedaluwarsa.** Nelayan dan petani boleh membeli dengan jeriken memakai surat rekomendasi dari dinas. Surat palsu atau kedaluwarsa dipakai untuk membeli atas nama mereka.

Tanda-tandanya terlihat saat transaksi terjadi: liter yang melebihi tangki, QR yang muncul di dua kota dalam beberapa menit, plat di kamera yang tidak cocok. Masalahnya, aturan sederhana juga menandai banyak pembeli yang sah: armada perusahaan yang memang punya banyak truk, nelayan dengan surat yang berlaku, truk dengan tangki tambahan resmi, atau kamera yang salah membaca plat kotor. Memblokir semua yang ditandai merugikan orang yang berhak, sedangkan memeriksa semuanya secara manual membuat petugas kewalahan.

## Apa yang dilakukan FuelWarden

| Langkah | Apa yang terjadi |
|---|---|
| **1. Deteksi** | Tujuh aturan bendera merah memeriksa setiap transaksi, digabung dengan registri kendaraan. Bendera dikumpulkan per pemilik dalam jendela sesi. Jendela ditutup setelah 60 menit tanpa bendera baru dan menjadi satu sinyal risiko. |
| **2. Investigasi** | Investigator memeriksa setiap sinyal: **Claude Sonnet 5.5** lewat Vercel AI Gateway, atau **analis offline** bila tidak ada kunci. Keduanya memanggil alat yang sama: profil pemilik dan pembeliannya 48 jam terakhir, penjualan per operator SPBU, kasus lama beserta putusan petugas, dan memori risiko pemilik. |
| **3. Tindak** | Investigator memutuskan **Lolos** (`ALLOW`), **Verifikasi** (`VERIFY`, perlu cek lapangan atau dokumen) atau **Blokir QR** (`BLOCK_QR`), dengan skor risiko dan bukti yang dikutip. Blokir QR mengirim alarm ke tim penindakan. |
| **4. Belajar** | Petugas mengonfirmasi atau menolak setiap kasus di dasbor. Putusannya masuk ke memori risiko pemilik, dan investigator membacanya sebelum memutus kasus berikutnya. |

Aturannya murah dan sengaja terlalu sensitif, jadi banyak yang ditandai ternyata wajar. Investigatorlah yang memisahkan penyalahgunaan nyata dari anomali yang wajar.

## Tujuh aturan deteksi

Setiap transaksi diperiksa saat masuk. Bendera dari pemilik yang sama dikumpulkan dalam satu jendela sesi, dan pemilik yang sama tidak menghasilkan sinyal baru dalam 18 jam setelah sinyal terakhirnya. Semua ambang ada di `RULES` di [`src/lib/fw/detector.ts`](src/lib/fw/detector.ts).

| Bendera | Di dasbor | Menyala bila | Penjelasan wajar yang dicek investigator |
|---|---|---|---|
| `QUOTA_BREACH` | Melebihi kuota harian | Liter satu QR dalam 24 jam melebihi batas kelasnya (demo: mobil pribadi/pikap 60 L, angkutan umum 80 L, truk 200 L) atau kuota harian surat rekomendasi untuk jeriken | Data registri yang keliru, misalnya kelas kendaraan atau kuota surat yang belum diperbarui |
| `TANK_OVERFILL` | Melebihi kapasitas tangki | Satu pengisian melebihi tangki terdaftar lebih dari 5% | Tangki tambahan resmi yang lulus uji KIR |
| `RAPID_REFILL` | Isi ulang beruntun | Beberapa pengisian dalam 3 jam yang jumlahnya melebihi tangki terdaftar lebih dari 5% | Tangki tambahan resmi, atau perjalanan jauh di antara dua pengisian |
| `IMPOSSIBLE_TRAVEL` | Perjalanan mustahil | QR yang sama dipindai di dua SPBU yang berjarak 5 km atau lebih, dengan kecepatan tersirat di atas 110 km/jam | Pemiliknya bisa jadi korban: QR-nya disalin orang lain. QR tetap diblokir, lalu diterbitkan ulang. |
| `PLATE_MISMATCH` | Plat CCTV tidak cocok | Plat yang dibaca kamera SPBU berbeda dari plat terdaftar untuk QR itu | Kamera salah membaca plat kotor: keyakinan rendah, beda satu karakter |
| `MULTI_QR_OWNER` | Banyak QR satu pemilik | Satu pemilik memakai 3 QR atau lebih dalam 24 jam | Armada perusahaan angkutan yang terdaftar |
| `JERRYCAN` | Pembelian jeriken | Setiap pembelian ke jeriken | Nelayan atau petani dengan surat rekomendasi yang berlaku dan pembelian di bawah kuota |

## Dibangun dengan

| Bagian | Cara FuelWarden memakainya |
|---|---|
| **Next.js 16 (App Router)** | Satu aplikasi: dasbor di `/`, investigasi di route handler `POST /api/investigate`, dan status AI di `GET /api/status`. |
| **AI SDK 7: `ToolLoopAgent`** | Agen memanggil lima alat dalam satu loop (paling banyak 6 langkah) dan mengembalikan **keluaran terstruktur** (`Output.object` dengan skema zod): aksi, skor risiko, judul, bukti, dan QR yang perlu diblokir. |
| **Claude Sonnet 5.5 lewat Vercel AI Gateway** | Model `anthropic/claude-sonnet-5.5`. Di komputer sendiri memakai `AI_GATEWAY_API_KEY`; di Vercel, gateway memakai token OIDC proyek. Model bisa diganti lewat `FUELWARDEN_MODEL`. |
| **Analis offline** | Bila tidak ada kunci, batas AI tercapai, atau agen gagal, analis dengan bobot tetap memanggil alat yang sama dan mengembalikan putusan dengan format yang sama. Demo tetap berjalan, dan agen punya pembanding. |
| **Vercel Functions** | `/api/investigate` berjalan sebagai Vercel Function (`maxDuration` 60 detik, agen dihentikan setelah 50 detik), dengan batas investigasi AI per alamat IP. |
| **zod** | Semua yang dikirim browser ke server (sinyal, snapshot transaksi, kasus lama) diperiksa bentuk dan ukurannya sebelum menyentuh alat atau model. |
| **Stream simulasi di browser** | Simulator, detektor, antrean investigasi (dua sinyal sekaligus), dan memori risiko berjalan di browser. Registri dibangun dari seed yang sama di browser dan di server, jadi keduanya sepakat tanpa database. |
| **Confluent Cloud: Kafka, Schema Registry, Flink SQL, Streaming Agents** | Penjualan masuk ke topik `fuel_transactions` sebagai Avro; Flink SQL menjalankan aturan deteksi dan session window per pemilik; Streaming Agent `fuel_investigator` menilai setiap sinyal lewat `AI_RUN_AGENT`. Lihat [Confluent Cloud](#confluent-cloud). |

## Hasil: replay 2,5 hari

`npm run replay` memutar 60 jam simulasi (Kamis 3 Desember 2026 pukul 05.00 sampai Sabtu 5 Desember pukul 17.00 WIB) tanpa browser. Keempat skenario ditanam setelah 3 jam; sindikat, nelayan, dan armada ditanam sekali lagi setelah putusan pertama. Lalu lintas latarnya jujur, kecuali satu pikap bertangki modifikasi. Di dalamnya juga ada truk bertangki tambahan resmi, dua nelayan (surat salah satunya kedaluwarsa), satu armada terdaftar, dan sesekali kamera salah membaca plat. "Petugas" di replay adalah skrip yang setiap 4 jam memutus kasus yang sudah selesai, sesuai kebenaran simulasi.

Angka di bawah berasal dari `FUELWARDEN_AI=off npm run replay -- --evidence`, jadi dari **analis offline**. Agen Claude memakai alat yang sama, tetapi butuh `AI_GATEWAY_API_KEY` dan tidak dijalankan untuk angka-angka ini.

| Kasus | Yang dilihat aturan | Putusan investigator |
|---|---|---|
| **Sindikat pelangsir**<br>Wati R. (`O-RING-1`), SIG-0003 | 6 bendera. Satu orang memakai 4 QR pikap; 6 pengisian melebihi tangki terdaftar 47 L; kamera Duri membaca plat QR pertama saat QR ketiga dipakai; QR keempat dipindai di Pekanbaru lalu di Dumai, 130,5 km dalam 15 menit. | **Blokir QR**, risiko **0,99**: *"Pola sindikat pelangsir: Wati R. memakai 4 QR, 6 pengisian melebihi tangki, satu kendaraan berganti QR."* Buktinya juga mencatat operator `DRI-01/C` melayani tiga pengisian melebihi tangki (pukul 08.05, 08.23, 08.36) dan pemilik yang baru terdaftar 23 hari. |
| **QR dikloning**<br>Rahmat G. (`O-CLN-1`), SIG-0002 | 5 bendera. QR truk dipindai di Pangkalan Kerinci lalu di Duri, 122 km dalam 24 menit (305 km/jam), oleh kendaraan berplat BM 9612 VK yang tidak terdaftar untuk solar subsidi; 130 L masuk ke tangki terdaftar 100 L. | **Blokir QR**, risiko **0,99**: *"QR QR-C1 milik Rahmat G. kemungkinan dikloning: dipakai kendaraan lain 122 km jauhnya dalam 24 menit. Blokir dan terbitkan ulang QR; pemilik kemungkinan korban."* Pemiliknya terdaftar 1.045 hari, dan pengisian di SPBU asalnya cocok dengan platnya. |
| **Nelayan sah**<br>Irfan H. (`O-NLY-1`), SIG-0001 | Pembelian 120 L ke jeriken. | **Lolos**, risiko **0,06**: surat rekomendasi SR-DMI-N1 berlaku sampai 31 Maret 2027, dan 120 L masih di bawah kuota 150 L per hari. |
| **Armada logistik terdaftar**<br>PT Simulasi Lintas Andalas (`O-FLT-1`), SIG-0004 | Satu pemilik memakai 5 QR truk. | **Lolos**, risiko **0,04**: armada perusahaan terdaftar; kelima pengisian cocok dengan plat CCTV dan di bawah kuota serta kapasitas tangki. |
| **Surat kedaluwarsa**<br>Hasan D. (`O-0952`), SIG-0011 | Pembelian ke jeriken. | **Verifikasi**, risiko **0,33**: surat SR-DMI-20262 kedaluwarsa sejak 31 Oktober 2026, jadi nelayan dan dokumennya perlu diverifikasi sebelum pembelian jeriken berikutnya. Petugas lalu menolak temuan ini: *"Nelayan asli; surat sedang diperpanjang"*. |

Kasus wajar lain juga lolos: truk bertangki tambahan resmi 100 L yang mengisi 139,9 L (SIG-0012, **Lolos** 0,06), dan tujuh kasus salah baca kamera (beda satu karakter, keyakinan kamera 47–65%).

**Seluruh replay:** 401 transaksi, 50 ditandai aturan, dan 24 sinyal (6 jendela lain ditahan cooldown pemilik). Putusannya 18 **Lolos**, 2 **Verifikasi**, dan 4 **Blokir QR**, dengan 4 alarm ke tim penindakan. Keempat Blokir QR memang kasus curang di simulasi: dua sindikat, satu QR kloning, dan pikap bertangki modifikasi pada kemunculan keduanya. Kedelapan belas kasus Lolos adalah pembeli yang sah. Satu-satunya kasus curang yang tidak langsung diblokir adalah kemunculan pertama pikap bertangki modifikasi, dan kasus itu mendapat Verifikasi, bukan Lolos.

**Ia belajar dari petugas** (bagian *Learning loop* di keluaran replay):

- **Pikap bertangki modifikasi** (Dedi D., `O-0160`, tangki terdaftar 47 L). Kemunculan pertamanya, satu pengisian 59,9 L, hanya mendapat **Verifikasi 0,37**. Petugas mengonfirmasi *"Tangki pikap diperbesar tanpa izin"*. Pengisian berikutnya (59,4 L) langsung mendapat **Blokir QR 0,75**, dengan bukti *"Petugas sudah 1× mengonfirmasi pelanggaran Dedi D. sebelumnya"* dan *"pelanggar berulang"*.
- **Salah baca kamera.** Tujuh sinyal `PLATE_MISMATCH` berturut-turut turun dari 0,08 ke 0,05, 0,05, lalu 0,01 empat kali, karena setiap kasus baru mengutip penolakan petugas atas kasus serupa sebelumnya.
- **Nelayan** turun dari 0,06 ke 0,03 setelah satu penolakan, dan **armada terdaftar** dari 0,04 ke 0,01 setelah dua penolakan atas armada serupa.
- **Sindikat kedua** tetap 0,99 (batas atas skor), tetapi kini juga mengutip dua konfirmasi petugas atas kasus serupa (SIG-0003 dan SIG-0002).

## Screenshot

![Dasbor FuelWarden: empat langkah Deteksi, Investigasi, Tindak, Belajar dengan angka langsung, peta koridor Dumai–Pekanbaru–Pangkalan Kerinci, dan empat skenario yang bisa ditanam](docs/screenshots/dashboard-overview.png)

| Sindikat pelangsir → Blokir QR | QR dikloning → Blokir QR, pemilik korban |
| --- | --- |
| ![Kartu kasus sindikat pelangsir: bukti yang memberatkan, skor risiko, dan rekomendasi blokir semua QR milik pelaku](docs/screenshots/case-block-evidence.png) | ![Kartu kasus QR kloning: QR truk dipakai kendaraan lain jauh dari SPBU asal; pemilik diperlakukan sebagai korban](docs/screenshots/case-clone-evidence.png) |

| Nelayan sah → Lolos | Memori risiko pemilik |
| --- | --- |
| ![Kartu kasus nelayan dengan surat rekomendasi yang berlaku: pembelian jeriken lolos dan petugas menolak temuan](docs/screenshots/case-allow-evidence.png) | ![Memori risiko: keputusan petugas per pemilik yang dibaca investigator pada kasus berikutnya](docs/screenshots/risk-memory.png) |

<p align="center"><img src="docs/screenshots/dashboard-phone.png" width="300" alt="Dasbor FuelWarden di layar ponsel"></p>

## Cara kerjanya

![Arsitektur FuelWarden: simulator, 1 Deteksi, 2 Investigasi dengan alat dan registri, 3 Tindak di dasbor dengan alarm ke tim penindakan, petugas, dan 4 Belajar yang dibaca investigator pada kasus berikutnya](docs/architecture.png)

<details>
<summary>Diagram yang sama dalam Mermaid</summary>

```mermaid
flowchart TB
  SIM["Simulator transaksi<br/><i>8 SPBU fiktif di Riau</i>"]
  REG[("Registri + snapshot")]
  RULES["<b>1 · Deteksi</b><br/>7 aturan bendera merah<br/>sesi 60 menit per pemilik"]
  TOOLS["Alat investigator<br/>investigate_owner<br/>station_profile<br/>search_past_cases<br/>owner_risk_memory<br/>notify_enforcement"]
  INV["<b>2 · Investigasi</b><br/>POST /api/investigate<br/>Claude Sonnet 5.5<br/>lewat AI Gateway,<br/>atau analis offline"]
  ACT["<b>3 · Tindak</b> di dasbor<br/>Lolos · Verifikasi · Blokir QR"]
  ENF(["Tim penindakan"])
  OFF(("Petugas"))
  MEM[["<b>4 · Belajar</b><br/>memori risiko pemilik"]]

  SIM -->|setiap transaksi| RULES
  REG --> RULES
  RULES -->|sinyal risiko + snapshot| INV
  REG <--> TOOLS
  TOOLS <-->|panggilan alat| INV
  INV -->|putusan terstruktur| ACT
  ACT -->|Blokir QR| ENF
  ACT --> OFF
  OFF -->|konfirmasi / tolak| MEM
  MEM -.->|dibaca pada kasus berikutnya| INV
```

</details>

Langkah stream berjalan di browser ([`src/lib/fw/engine.ts`](src/lib/fw/engine.ts)). Simulator membuat transaksi, detektor menandainya, dan antrean mengirim setiap sinyal ke `POST /api/investigate` bersama snapshot: transaksi 48 jam terakhir milik pemilik itu, transaksi 24 jam terakhir di SPBU terkait, dan kasus-kasus lama beserta putusan petugas. Server memeriksa snapshot dengan zod, membangun ulang registri dari seed yang sama, lalu menjalankan agen Claude atau analis offline.

Putusan petugas di dasbor ikut terkirim dalam snapshot berikutnya. Alat `search_past_cases` dan `owner_risk_memory` membacanya, jadi investigator melihat setiap putusan pada kasus berikutnya. Bila server tidak terjangkau, browser memeriksa sinyal sendiri dengan analis offline.

Gambar di atas dibuat dari [`docs/architecture.svg`](docs/architecture.svg).

## Confluent Cloud

Langkah Deteksi dan Investigasi juga berjalan sebagai pipeline streaming di Confluent Cloud (AWS us-east-2), di luar browser:

1. **Kirim.** `scripts/generator.ts` memutar dunia dan skenario simulasi yang sama, lalu menulis setiap penjualan ke topik `fuel_transactions` dengan KafkaJS sebagai Avro dalam format wire Confluent (skema: `schemas/fuel_transaction.avsc`).
2. **Deteksi per penjualan.** `sql/pipeline/01_watermark.sql` menjadikan waktu penjualan sebagai event time. View Flink `flagged_sales` (`02_flagged_sales.sql`) menandai `QUOTA_BREACH`, `TANK_OVERFILL`, `PLATE_MISMATCH`, dan `JERRYCAN`.
3. **Deteksi per pemilik.** Tabel `risk_signals` (`03_risk_signals.sql`) mengelompokkan penjualan bertanda per pemilik dalam session window 60 menit, menambahkan `MULTI_QR_OWNER`, dan menulis ringkasan untuk agen.
4. **Investigasi.** Streaming Agent `fuel_investigator` (`04_model.sql` dan `05_agent.sql`, lewat Managed Model Inference) dipanggil `AI_RUN_AGENT` untuk setiap sinyal baru; putusannya masuk ke tabel `cases` (`06_cases.sql`).

Uji coba di Confluent: skenario sindikat (satu pemilik, 4 QR) menghasilkan **BLOCK_QR, risiko 0,93**; satu pengisian melebihi tangki dengan plat yang tidak cocok menghasilkan **VERIFY, risiko 0,40**.

```bash
node scripts/generator.ts --speed=120 --plant-every=36
```

Kredensial dibaca dari `KAFKA_API_KEY`, `KAFKA_API_SECRET`, dan `BOOTSTRAP_SERVERS`, atau dari `.env.kafka.json` (hasil `confluent api-key create -o json`) yang tidak ikut di-commit.

## Menjalankan

Butuh Node.js 24 atau lebih baru. Skrip dan tes menjalankan TypeScript langsung dengan Node, tanpa build.

```bash
npm install
```

```bash
npm run dev
```

Buka http://localhost:3000. Tanpa kunci, investigasi memakai analis offline; selebihnya sama.

**Mode AI (opsional).** Salin contoh konfigurasi, isi `AI_GATEWAY_API_KEY` dengan kunci Vercel AI Gateway, lalu jalankan ulang `npm run dev`:

```bash
cp .env.example .env.local
```

**Tes:**

```bash
npm test
```

**Replay tanpa browser** (60 jam simulasi; setiap kasus dicetak sebagai tabel Markdown):

```bash
npm run replay
```

Tambahkan `-- --evidence` untuk mencetak bukti setiap kasus. Node tidak membaca `.env.local` sendiri, jadi untuk replay dengan Claude jalankan `node --env-file=.env.local scripts/replay.ts`. `FUELWARDEN_AI=off` selalu memaksa analis offline.

**Deploy ke Vercel:**

```bash
npm i -g vercel
vercel link
vercel deploy --prod
```

Di Vercel, AI Gateway memakai token OIDC proyek (opsi OIDC di pengaturan proyek harus aktif), jadi mode AI langsung aktif tanpa `AI_GATEWAY_API_KEY`. Untuk demo tanpa AI, tambahkan `FUELWARDEN_AI=off` dengan `vercel env add FUELWARDEN_AI production` lalu deploy ulang.

## Konfigurasi

Semua variabel opsional. Contohnya ada di [`.env.example`](.env.example).

| Variabel | Bawaan | Fungsi |
|---|---|---|
| `AI_GATEWAY_API_KEY` | kosong | Kunci Vercel AI Gateway untuk agen Claude di komputer sendiri. Bila kosong (dan tidak berjalan di Vercel), investigasi memakai analis offline. |
| `FUELWARDEN_MODEL` | `anthropic/claude-sonnet-5.5` | Model AI Gateway untuk agen investigasi. |
| `FUELWARDEN_AI` | kosong | Isi `off` untuk mematikan agen AI dan selalu memakai analis offline, termasuk di Vercel. |
| `FUELWARDEN_AI_RUNS_PER_10_MIN` | `30` | Batas investigasi AI per alamat IP per 10 menit, dihitung per instans function. Di atas batas, kasus diperiksa analis offline. |

## Data dan etika

- **Semuanya fiktif.** SPBU, orang, kendaraan, plat, perusahaan, surat rekomendasi, dan arsip kasus penindakan semuanya fiktif. Yang nyata hanya nama kota dan perkiraan letaknya. NIK dan nomor telepon disamarkan dan dibuat acak.
- **Batas pembelian demo bukan aturan resmi.** Batas 60, 80, dan 200 L per QR per hari serta kuota surat 150 L hanya untuk demo, bisa diubah di [`src/lib/fw/world.ts`](src/lib/fw/world.ts), dan bukan nasihat hukum.
- **Manusia yang memutuskan.** FuelWarden hanya merekomendasikan. Blokir QR adalah rekomendasi untuk petugas, bukan tindakan otomatis, dan setiap kasus menunggu konfirmasi atau penolakan petugas.
- **Alasannya bisa diperiksa.** Setiap putusan mengutip bukti yang ditandai memberatkan, meringankan, atau netral, beserta jejak alat yang dipanggil. Agen diminta hanya mengutip fakta dari sinyal dan hasil alat.
- **Data sungguhan butuh dasar hukum.** Dalam mode AI, sinyal dan snapshot dikirim ke model lewat AI Gateway. Memakai data pribadi sungguhan (NIK, plat, riwayat pembelian) membutuhkan dasar hukum dan pengamanan tersendiri.

## Struktur kode

```text
src/
├── app/
│   ├── page.tsx                  dasbor
│   └── api/
│       ├── investigate/route.ts  POST: validasi zod, lalu agen atau analis offline
│       └── status/route.ts       GET: apakah mode AI aktif, dan modelnya
├── components/                   komponen dasbor
└── lib/fw/
    ├── world.ts                  SPBU, batas harian, registri, skenario
    ├── simulator.ts              aliran transaksi
    ├── detector.ts               1 · Deteksi: 7 aturan + jendela sesi
    ├── tools.ts                  2 · Investigasi: lima alat + arsip kasus fiktif
    ├── agent.ts                  2–3 · ToolLoopAgent (Claude lewat AI Gateway)
    ├── analyst.ts                2–3 · analis offline dengan bobot tetap
    ├── investigate.ts            satu pintu: agen atau analis offline
    ├── memory.ts                 4 · Belajar: memori risiko pemilik
    ├── engine.ts                 pemroses stream di browser
    ├── schema.ts                 validasi zod untuk /api/investigate
    └── __tests__/                tes (node --test)
scripts/replay.ts                 replay 60 jam tanpa browser
docs/architecture.svg             sumber diagram arsitektur
```

## Pelajari lebih lanjut

- **Instruksi agen:** `INSTRUCTIONS` di [`src/lib/fw/agent.ts`](src/lib/fw/agent.ts).
- **Bobot analis offline** dan ambang aksinya (Blokir QR mulai 0,70, Verifikasi mulai 0,30): [`src/lib/fw/analyst.ts`](src/lib/fw/analyst.ts).
- **Bukti setiap kasus:** `npm run replay -- --evidence`.
