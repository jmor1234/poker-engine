import type { Cents } from "./types.ts";

/** A sit-and-go's own facts, layered on a `TableConfig`: the fixed buy-in (also level one's stack), how many hands a
 * blind level lasts, and which cash table's cast fills the other five seats. */
export interface SngConfig {
  buyIn: Cents;
  handsPerLevel: number;
  castOf: string;
}

export interface TableConfig {
  id: string;
  name: string;
  smallBlind: Cents;
  bigBlind: Cents;
  sng?: SngConfig;
}

export const MIN_BUY_IN_BB = 60;
export const MAX_BUY_IN_BB = 150;

export function buyInRange(table: TableConfig): { min: Cents; max: Cents } {
  if (table.sng) return { min: table.sng.buyIn, max: table.sng.buyIn };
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

/** The big blind's multiple over level one's, by level (zero-based); the last is held once the list ends. */
export const LEVELS: readonly number[] = [1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32];

/** The three sit-and-gos. `smallBlind`/`bigBlind` are level one's blinds; the pool is six buy-ins. */
export const TOURNAMENTS: readonly TableConfig[] = [
  {
    id: "sng-grind",
    name: "Sit & Go, the Grind",
    smallBlind: 300,
    bigBlind: 600,
    sng: { buyIn: 60_000, handsPerLevel: 10, castOf: "grind" },
  },
  {
    id: "sng-vault",
    name: "Sit & Go, the Vault",
    smallBlind: 1_500,
    bigBlind: 3_000,
    sng: { buyIn: 300_000, handsPerLevel: 10, castOf: "vault" },
  },
  {
    id: "sng-nosebleeds",
    name: "Sit & Go, the Nosebleeds",
    smallBlind: 7_500,
    bigBlind: 15_000,
    sng: { buyIn: 1_500_000, handsPerLevel: 10, castOf: "nosebleeds" },
  },
];

/** Every table a sitting can name, cash rooms first, then the tournaments. */
export const TABLES: readonly TableConfig[] = [...LADDER, ...TOURNAMENTS];

export function tableById(id: string): TableConfig {
  const table = LADDER.find((t) => t.id === id) ?? TOURNAMENTS.find((t) => t.id === id);
  if (!table) throw new Error(`no table ${id}`);
  return table;
}

/** The tournament level after `handsPlayed` hands, zero-based and unbounded; undefined for a cash table. */
export function levelAt(table: TableConfig, handsPlayed: number): number | undefined {
  if (!table.sng) return undefined;
  return Math.floor(handsPlayed / table.sng.handsPerLevel);
}

/** The big blind's multiple of level one at `level`: the list, then doubling every level past its end, so the blinds
 * always outgrow the chips on the table and a tournament cannot stall (two short stacks folding the blinds back and
 * forth held one in five tournaments past four hundred hands when the last level was held forever). */
export function multiplierAt(level: number): number {
  const last = LEVELS.length - 1;
  return level <= last ? LEVELS[level]! : LEVELS[last]! * 2 ** (level - last);
}

/** The blinds in effect after `handsPlayed` hands of the sitting. A cash table's own blinds never change. */
export function blindsAt(table: TableConfig, handsPlayed: number): { smallBlind: Cents; bigBlind: Cents } {
  const level = levelAt(table, handsPlayed);
  if (level === undefined) return { smallBlind: table.smallBlind, bigBlind: table.bigBlind };
  const bigBlind = table.bigBlind * multiplierAt(level);
  return { smallBlind: bigBlind / 2, bigBlind };
}
