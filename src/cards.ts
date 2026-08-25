/** A card is an integer 0..51: rank-major, so c = (rank - 2) * 4 + suit. */
export type Card = number;

export const RANKS = "23456789TJQKA";
export const SUITS = "cdhs";

export function rank(c: Card): number {
  return (c >> 2) + 2;
}
export function suit(c: Card): number {
  return c & 3;
}
export function card(r: number, s: number): Card {
  return (r - 2) * 4 + s;
}
export function parseCard(text: string): Card {
  const r = RANKS.indexOf(text[0] as string);
  const s = SUITS.indexOf(text[1] as string);
  if (r < 0 || s < 0 || text.length !== 2) throw new Error(`bad card: ${text}`);
  return card(r + 2, s);
}
export function cardText(c: Card): string {
  return `${RANKS[rank(c) - 2]}${SUITS[suit(c)]}`;
}
export function parseCards(text: string): Card[] {
  return text.trim().split(/\s+/).filter(Boolean).map(parseCard);
}
export function freshDeck(): Card[] {
  return Array.from({ length: 52 }, (_, i) => i);
}
