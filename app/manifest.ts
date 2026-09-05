import type { MetadataRoute } from "next";

/** Lets a phone add the game to its home screen and open it full screen, without the browser's chrome. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Bot-Ladder Poker",
    short_name: "Poker",
    description: "Hold'em against characters. Play chips, real reads.",
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0b0b0d",
    theme_color: "#0b0b0d",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
