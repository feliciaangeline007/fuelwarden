import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import "./globals.css";

export const metadata: Metadata = {
  title: "FuelWarden — Pengawas AI solar subsidi",
  description:
    "Simulasi pengawas AI yang menangkap penyalahgunaan solar subsidi (pelangsir, QR kloning, tangki modifikasi) di SPBU koridor Dumai–Pekanbaru, Riau, saat transaksi terjadi.",
  applicationName: "FuelWarden",
};

export const viewport: Viewport = {
  themeColor: "#070a0e",
  colorScheme: "dark",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="id" className={`${GeistSans.variable} ${GeistMono.variable} h-full antialiased`}>
      <body className="min-h-full bg-bg font-sans text-fg">{children}</body>
    </html>
  );
}
