import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./ui.css";

export const metadata: Metadata = {
  title: "Poker",
  // iOS reads these when the page is added to the home screen: open full screen, dark status bar, this icon.
  appleWebApp: { capable: true, title: "Poker", statusBarStyle: "black-translucent" },
  icons: { apple: "/icons/icon-180.png", icon: "/icons/icon-192.png" },
};

// viewport-fit=cover lets the layout run under the notch; the stylesheet already pads with the safe-area insets.
export const viewport: Viewport = { themeColor: "#0b0b0d", viewportFit: "cover", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
