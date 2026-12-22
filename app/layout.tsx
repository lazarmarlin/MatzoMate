import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Matzo Mate",
  description: "Scan a product and see whether its ingredients include chametz.",
};
export const viewport: Viewport = { themeColor: "#12100d", colorScheme: "dark" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
