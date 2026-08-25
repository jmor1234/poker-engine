import { cardText, freshDeck, parseCard, parseCards, rank, suit } from "../src/cards";

test("round trips every card through text", () => {
  for (const c of freshDeck()) expect(parseCard(cardText(c))).toBe(c);
});

test("rank and suit decode", () => {
  expect(rank(parseCard("2c"))).toBe(2);
  expect(rank(parseCard("As"))).toBe(14);
  expect(suit(parseCard("Ah"))).toBe(2);
  expect(parseCards("As Kd")).toEqual([parseCard("As"), parseCard("Kd")]);
});

test("deck has 52 distinct cards", () => {
  expect(new Set(freshDeck()).size).toBe(52);
});

test("rejects garbage", () => {
  expect(() => parseCard("1x")).toThrow();
});
