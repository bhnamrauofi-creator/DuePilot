import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DuePilot — Receivables follow-up workspace",
  description:
    "DuePilot helps freelancers and small service businesses track unpaid invoices, record payments, and follow up with customers.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
