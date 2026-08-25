import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "WIBEZ – Find Your Crew in Singapore",
  description: "Activity-first social platform. Book a slot, meet real people.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
