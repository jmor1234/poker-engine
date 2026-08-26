import type { NextConfig } from "next";

/** `postgres` is a Node driver; bundling it breaks its dynamic requires. */
const config: NextConfig = { serverExternalPackages: ["postgres"] };

export default config;
