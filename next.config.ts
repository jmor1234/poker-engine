import type { NextConfig } from "next";

/** `postgres` is a Node driver; bundling it breaks its dynamic requires. */
// `agentRules: false` stops `next dev` appending its own block to CLAUDE.md.
const config: NextConfig = { serverExternalPackages: ["postgres"], agentRules: false };

export default config;
