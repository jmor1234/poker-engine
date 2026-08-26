import type { Cents } from "./types.ts";

export interface TableConfig {
  id: string;
  name: string;
  smallBlind: Cents;
  bigBlind: Cents;
}

export const MIN_BUY_IN_BB = 60;
export const MAX_BUY_IN_BB = 150;

export function buyInRange(table: TableConfig): { min: Cents; max: Cents } {
  return { min: table.bigBlind * MIN_BUY_IN_BB, max: table.bigBlind * MAX_BUY_IN_BB };
}

/** The eight tables from the product spec. Names are placeholders until branding settles. */
export const LADDER: readonly TableConfig[] = [
  { id: "kitchen", name: "The Kitchen Table", smallBlind: 50, bigBlind: 100 },
  { id: "backroom", name: "Back Room", smallBlind: 100, bigBlind: 200 },
  { id: "grind", name: "The Grind", smallBlind: 200, bigBlind: 500 },
  { id: "club", name: "Club Level", smallBlind: 500, bigBlind: 1_000 },
  { id: "society", name: "High Society", smallBlind: 1_000, bigBlind: 2_500 },
  { id: "vault", name: "The Vault", smallBlind: 2_500, bigBlind: 5_000 },
  { id: "whale", name: "Whale Waters", smallBlind: 5_000, bigBlind: 10_000 },
  { id: "nosebleeds", name: "Nosebleeds", smallBlind: 10_000, bigBlind: 25_000 },
];
