import type { ReactNode } from "react";
import "./ui.css";

export const metadata = { title: "Poker" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
