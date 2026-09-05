import type { NextConfig } from "next";

/** `postgres` is a Node driver; bundling it breaks its dynamic requires. */
// `agentRules: false` stops `next dev` appending its own block to CLAUDE.md.
// The CA file is read by a path built at runtime, which tracing cannot see, so it is included by hand.
const config: NextConfig = { serverExternalPackages: ["postgres"], agentRules: false, outputFileTracingIncludes: { "/*": ["./certs/**"] } };

export default config;
