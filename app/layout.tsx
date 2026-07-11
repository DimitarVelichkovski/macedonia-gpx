import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Macedonia Trails — Find your way higher",
  description: "Curated and verified hiking routes across North Macedonia.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
