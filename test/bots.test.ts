import { CAST, type CastMember } from "../src/bots/cast";
import { behind, decide, effectiveStack, outs, randomAction, strength } from "../src/bots/decide";
import { afterHand, COLD, GEAR_SHIFT, inMood, type Mood, TILT_HANDS, TILT_SHIFT } from "../src/bots/mood";
import { preflopEquity } from "../src/bots/preflop-equity";
import { chen } from "../src/bots/range";
import { type Card, freshDeck, parseCards } from "../src/cards";
import { category, evaluate } from "../src/evaluate";
import { PROFILE_KNOBS, type Profile, validateProfile } from "../src/bots/profile";
import { apply } from "../src/reducer";
import type { Rng } from "../src/rng";
import { seededRng, shuffle } from "../src/rng";
import { isLegal } from "../src/rules";
import type { Reads } from "../src/bots/reads";
import { playerView } from "../src/view";
import type { HandState, PlayerView, PublicSeat, Seat } from "../src/types";
import { play, stacks, start } from "./helpers";

const holes = ["Ah Kh", "Qc Qd", "7s 2c"];

const [mel, , , sam, yuki] = CAST as [CastMember, CastMember, CastMember, CastMember, CastMember];

/** Seat 0 on the flop, or on the river after checks around, facing `bet` from the seat left of the button. */
const flopped = (hole: string, board: string, others: string[] = ["Ah Kh", "Qc Jd"], bet = "b300") =>
  play(start([15_000, 15_000, 15_000], [hole, others[0] as string, others[1] as string], board, 1), "c", "c", "x", bet);

const turned = (hole: string, board: string, others: string[] = ["Ah Kh", "Qc Jd"], bet = "b300") =>
  play(
    start([15_000, 15_000, 15_000], [hole, others[0] as string, others[1] as string], board, 1),
    "c", "c", "x", "x", "x", "x", bet,
  );

const rivered = (hole: string, board: string, others: string[] = ["Ah Kh", "Qc Jd"], bet = "b300") =>
  play(
    start([15_000, 15_000, 15_000], [hole, others[0] as string, others[1] as string], board, 1),
    "c", "c", "x", "x", "x", "x", "x", "x", "x", bet,
  );

/**
 * The hand's grade in a spot. Every call below hands in no reads unless it says otherwise, so each
 * opponent's width is its count of bets and raises alone, `NARROW ^ bets`: with no read on a seat it
 * reads as the population prior, which is the width's neutral point at any attentiveness. `READER`
 * therefore only matters where a spot passes a record.
 */
const READER: Profile = { id: "reader", looseness: 0.5, aggression: 0, bluff: 0, stickiness: 0.5, pace: 0, position: 0, tilt: 0, attentiveness: 1, whim: 0 };
const grade = (view: PlayerView, reads: Reads = {}) => strength(READER, view, reads);

/** Every regular's action in a spot, with a fixed seed. Position is zeroed: these spots predate it.
 * Whim is zeroed too: these spots are the bar's own shape, and whim is its own feature with its own
 * tests (docs/bots-design.md section C, "the whim"). */
const everyone = (state: HandState, seat = 0) =>
  CAST.map((p) => decide({ ...p, position: 0, whim: 0 }, playerView(state, seat), seededRng(7)).action.type);

test("the view hides the deck and other players' cards", () => {
  const s = start([1000, 1000, 1000], holes);
  const v = playerView(s, s.toAct);
  expect(v).not.toHaveProperty("deck");
  expect(v.seats.every((seat) => !("holeCards" in seat))).toBe(true);
  expect(v.holeCards).toEqual(s.seats[0]!.holeCards);
  expect(v.pot).toBe(150);
});

test("view is only available for the seat to act", () => {
  const s = start([1000, 1000, 1000], holes);
  expect(() => playerView(s, 1)).toThrow();
});

/** Button on seat 0: seat 1 is the small blind, seat 2 the big blind, seat 0 acts first preflop. */
const three = () => start([15_000, 15_000, 15_000], holes);

test("the view counts each seat's bets and raises over the whole hand, blinds excluded", () => {
  const betsOf = (s: HandState) => playerView(s, s.toAct).bets;

  // the blinds are posted and nobody has acted: nobody has bet
  expect(betsOf(three())).toEqual([0, 0, 0]);
  expect(betsOf(play(three(), "c", "c"))).toEqual([0, 0, 0]);

  expect(betsOf(play(three(), "r300", "r900"))).toEqual([1, 1, 0]);
  // a call does not add to the count, and the flop's bet is counted beside the preflop raise
  const flop = play(three(), "r300", "r900", "c", "c");
  expect(flop.board.length).toBe(3);
  expect(betsOf(play(flop, "b300"))).toEqual([1, 2, 0]);
});

test("chen scores match the published formula", () => {
  const score = (hand: string) => {
    const [a, b] = parseCards(hand) as [number, number];
    return chen(a, b);
  };
  // pairs: twice the high card value, minimum five
  expect(score("Ah Ad")).toBe(20);
  expect(score("Kh Kd")).toBe(16);
  expect(score("Qh Qd")).toBe(14);
  expect(score("Jh Jd")).toBe(12);
  expect(score("Th Td")).toBe(10);
  expect(score("7h 7d")).toBe(7);
  expect(score("2h 2d")).toBe(5);
  // suited adds two, gaps subtract, a 0 or 1 gap under a queen adds one
  expect(score("Ah Kh")).toBe(12);
  expect(score("Ah Kd")).toBe(10);
  expect(score("Ah Qh")).toBe(11);
  expect(score("Ah Qd")).toBe(9);
  expect(score("Kh Qd")).toBe(8);
  expect(score("Jh Th")).toBe(9);
  expect(score("Jh Td")).toBe(7);
  expect(score("Th 9h")).toBe(8);
  expect(score("8h 7h")).toBe(7);
  expect(score("7h 6h")).toBe(7);
  expect(score("5h 4h")).toBe(6);
  expect(score("3h 2h")).toBe(5);
  expect(score("Ah 2d")).toBe(5);
  // rounded half up, so the worst hand in hold'em is minus one
  expect(score("7h 2d")).toBe(-1);
});

const preflop = (hand: string) => grade(playerView(start([15_000, 15_000, 15_000], ["Ah Kh", hand, "Qc Jd"], "", 1), 1));

test("preflop strength is chen over twenty, floored at zero, with a tie-break inside the point", () => {
  expect(preflop("As Ad")).toBeCloseTo(1, 2);
  expect(preflop("Ks Kd")).toBeCloseTo(0.8, 2);
  expect(preflop("Qs Qd")).toBeCloseTo(0.7, 2);
  expect(preflop("Ac Kc")).toBeCloseTo(0.6, 2);
  expect(preflop("7s 2d")).toBe(0);
  // K-Qo and T-9s are both eight Chen points; the higher low card breaks the tie, inside one point
  expect(preflop("Ks Qd")).toBeGreaterThan(preflop("Ts 9s"));
  expect(preflop("Ks Qd")).toBeLessThan(preflop("Js Ts"));
  // 8-5s and 7-5o are both four Chen points with a five as the low card; suitedness is all that is left
  expect(preflop("8s 5s")).toBeGreaterThan(preflop("7c 5d"));
});

test("strength comes from the hole cards: what the board holds by itself beats nobody", () => {
  const on = (hole: string, board: string, others: string[] = ["Ah Kh", "Qc Jd"]) =>
    grade(playerView(flopped(hole, board, others), 0));
  // every opponent holds the board too, so a hand that adds nothing to it is behind almost all of them
  expect(on("7s 2c", "8s 8d 3h")).toBeCloseTo(0.007, 2);
  expect(on("8c 2d", "8s 8h 3c")).toBeCloseTo(0.904, 2);
  expect(on("Ac Kc", "Kd 8s 5h", ["7h 2d", "Qc Jd"])).toBeCloseTo(0.925, 2);
  // trips the board holds by itself: only the seven kicker is the hand's own, and it beats 1%
  expect(on("7s 2c", "Qs Qd Qh", ["Ah Kh", "9c 8d"])).toBeCloseTo(0.011, 2);
  // one hole card in a two-pair board is the pair it made, with the ace beside it
  expect(on("Ac 8d", "8s 3h 3c", ["Kh Qh", "Jc Td"])).toBeCloseTo(0.808, 2);
  // and on the river, a board that beats the hand outright leaves it only the chops
  expect(grade(playerView(rivered("2c 3d", "9s 8d 7h 6c 5s"), 0))).toBeCloseTo(0.172, 2);
});

const on = (hole: string, board: string, others: string[] = ["Qh Jh", "Tc 6s"]) =>
  grade(playerView(flopped(hole, board, others), 0));

test("a bigger overpair is ahead of a smaller one, both are ahead of top pair, and two pair is ahead of all of them", () => {
  const aces = on("Ac Ad", "9s 5d 2h");
  const kings = on("Kc Kd", "9s 5d 2h");
  const queens = on("Qc Qd", "9s 5d 2h");
  const topPair = on("Ac 9d", "9s 5h 2c");
  const twoPair = on("9c 5s", "9s 5d 2h");

  expect(aces).toBeGreaterThan(kings);
  expect(kings).toBeGreaterThan(queens);
  expect(queens).toBeGreaterThan(topPair);
  expect(kings).toBeLessThan(twoPair);
  // Top pair of aces with a king kicker is ahead of more of the field than queens on 9-5-2 are: only
  // an ace or a set beats it. The old band ordering put every overpair over every top pair, and the
  // board is what decides it.
  expect(on("Ac Kd", "As 9d 2h")).toBeGreaterThan(queens);
  // and where the board is what changes, so is the grade: sevens are 0.47 under two overcards and
  // 0.66 under one, which the pocket pair's own band could not say
  expect(on("7c 7d", "Ks 9d 2h")).toBeLessThan(on("7c 7d", "8s 6d 2h"));
});

test("when the board makes the hand, the kicker that plays is the whole difference", () => {
  // trips on the board: an ace beside them beats half the field, a five beats none of it
  expect(on("Ac 2d", "8s 8d 8h")).toBeCloseTo(0.504, 2);
  expect(on("5c 4d", "8s 8d 8h")).toBeCloseTo(0.004, 2);
  // and only the kicker that plays: on 8-8-8-A the ace is the board's, so the three is the hand
  expect(grade(playerView(turned("3c 2d", "8s 8d 8h Ad"), 0))).toBeCloseTo(0, 3);
  // quads on the board: one kicker plays
  expect(grade(playerView(turned("Ac 2d", "8s 8d 8h 8c", ["Qh Jh", "Ts 9s"]), 0))).toBeCloseTo(0.832, 2);
  expect(grade(playerView(turned("4c 3d", "8s 8d 8h 8c", ["Qh Jh", "Ts 9s"]), 0))).toBeCloseTo(0.001, 2);
  // a full house on the board uses all five cards, so the hand plays the board: it chops with the
  // field it does not lose to, and every pocket pair over the threes beats it
  expect(grade(playerView(rivered("Ac 2d", "8s 8d 8h 3c 3d", ["Qh Jh", "Ts 9s"]), 0))).toBeCloseTo(0.191, 2);
});

test("an ace beside quads on the board does not fold to a bet for anyone", () => {
  expect(everyone(rivered("Ac 2d", "8s 8d 8h 8c Kd", ["Qh Jh", "Ts 9s"]))).not.toContain("fold");
});

test("on a paired board a boat and quads are all but unbeatable, and a pair with the board is two pair", () => {
  expect(on("3c 3d", "8s 8d 3h")).toBeCloseTo(0.994, 2); // threes full of eights
  expect(on("8c 8h", "8s 8d 3h")).toBe(1); // quads
  // Fives on 8-8-5 are two pair with the board, which beats more than second pair on 9-5-2 does. The
  // old ladder read them as bottom pair and ordered them the other way; the board is what decides it.
  expect(on("5c 4d", "8s 8d 5h")).toBeGreaterThan(on("5c 4d", "9s 5d 2h"));
});

const count = (hole: string, board: string) => outs(parseCards(hole), parseCards(board));

test("outs counts the cards that make a straight or a flush the hole cards are part of", () => {
  // flush draw, open-ender, gutshot, double belly buster, and the two together, each on a flop and its turn
  expect(count("Ah 4h", "Kh 9h 2c")).toBe(9);
  expect(count("Ah 4h", "Kh 9h 2c 7s")).toBe(9);
  expect(count("9c 8d", "7h 6s 2c")).toBe(8);
  expect(count("9c 8d", "7h 6s 2c Kd")).toBe(8);
  expect(count("9c 8d", "6h 5s 2c")).toBe(4);
  expect(count("9c 8d", "6h 5s 2c Kd")).toBe(4);
  expect(count("Jc 5d", "9h 8s 7c")).toBe(8); // a ten and a six both fill it
  expect(count("Jc 5d", "9h 8s 7c 2d")).toBe(8);
  expect(count("9h 8h", "7h 6s 2h")).toBe(15);
  expect(count("9h 8h", "7h 6s 2h Kd")).toBe(15);
  // an open-ender on a four-suited turn board the hand has no card of: the two hearts make the board's flush
  expect(count("9c 8d", "7h 6h 2h Kh")).toBe(6);

  // two of a suit in the hole and one on the board is three, not four
  expect(count("Ah Kh", "2h 7s 9c")).toBe(0);
  expect(count("Ah Kh", "2h 7s 9c 4d")).toBe(0);
  // the board draws and the hole cards never play: a three or an eight makes the board's own straight
  expect(count("Kd Qs", "4c 5d 6h 7s")).toBe(0);
  expect(count("7h 2c", "4c 5d 6h 7s")).toBe(0);
  // no phantom outs from a board that pairs or trips, and a made hand draws to nothing here
  expect(count("Ac 8d", "Ks Kh 4c")).toBe(0);
  expect(count("Ac 8d", "Ks Kh 4c 9s")).toBe(0);
  expect(count("9c 9d", "9h 5s 2c")).toBe(0);
  expect(count("9c 5s", "9s 5d 2h")).toBe(0);
});

test("a draw is graded as the chance it gets there from behind, and it composes with what the hand already is", () => {
  const flop = (hole: string, board: string) => grade(playerView(flopped(hole, board, ["Kc Qd", "Js Td"]), 0));
  const turn = (hole: string, board: string) => grade(playerView(turned(hole, board, ["Kc Qd", "Js Td"]), 0));

  expect(flop("Ah 4h", "Kh 9h 2c")).toBeCloseTo(0.495, 2);
  expect(turn("Ah 4h", "Kh 9h 2c 7s")).toBeCloseTo(0.308, 2);
  expect(flop("9c 8d", "7h 6s 2c")).toBeCloseTo(0.32, 2);
  expect(turn("9c 8d", "7h 6s 2c 4d")).toBeCloseTo(0.174, 2);
  expect(flop("9c 8d", "6h 5s 2c")).toBeCloseTo(0.17, 2);
  expect(turn("9c 8d", "6h 5s 2c 4d")).toBeCloseTo(0.09, 2);
  expect(flop("9h 8h", "7h 6s 2h")).toBeCloseTo(0.544, 2);
  expect(turn("9h 8h", "7h 6s 2h 3d")).toBeCloseTo(0.33, 2);

  // A bare flop flush draw sits between bottom pair and second pair against two opponents, and a
  // turn one under bottom pair: it is behind now and gets there a third of the time.
  expect(flop("Ah 4h", "Kh 9h 2c")).toBeGreaterThan(flop("2c 3d", "9s 6d 2h"));
  expect(flop("Ah 4h", "Kh 9h 2c")).toBeLessThan(flop("6c 5d", "9s 6d 2h"));
  expect(turn("Ah 4h", "Kh 9h 2c 7s")).toBeLessThan(flop("2c 3d", "9s 6d 2h"));
  // Fifteen outs is 54% and top pair with no kicker is 74%. The old grading put the draw over the
  // pair; a hand that is ahead of three quarters of what the field represents is worth more than one
  // that is behind and has to hit, and that is the ordering a poker player gives.
  expect(flop("9h 8h", "7h 6s 2h")).toBeLessThan(flop("9c 2d", "9s 6d 4h"));

  // a pair and a draw compose: ahead now, or behind and getting there, which are disjoint. Not a
  // max, and not a sum: bottom pair alone is 0.38, the draw takes it to 0.60, under 0.38 + 0.35.
  const pairAndDraw = grade(playerView(flopped("3h 2h", "Kh 9h 3c", ["Kc Qd", "Js Td"]), 0));
  const pairAlone = grade(playerView(flopped("3s 2c", "Kh 9h 3c", ["Kc Qd", "Js Td"]), 0));
  expect(pairAlone).toBeCloseTo(0.381, 2);
  expect(pairAndDraw).toBeCloseTo(0.597, 2);
  expect(pairAndDraw).toBeLessThan(pairAlone + 0.35);
});

test("a made straight or flush has nothing left to draw to, and a busted draw on the river is nothing", () => {
  // no draw term is added over a straight, and none is needed: these are already ahead of the field
  const s = flopped("9c 8d", "7h 6s 5c");
  expect(grade(playerView(s, 0))).toBeCloseTo(0.992, 2);
  const flush = flopped("Ah 4h", "Kh 9h 2h", ["Kc Qd", "Js Td"]);
  expect(grade(playerView(flush, 0))).toBe(1); // the nut flush on a three-flush board: nothing beats it

  const busted = rivered("Ah 4h", "Kh 9h 2c 7s 3d", ["Kc Qd", "Js Td"], "b900");
  expect(grade(playerView(busted, 0))).toBeCloseTo(0.095, 2);
  expect(everyone(busted)).toEqual(["fold", "fold", "fold", "fold", "fold"]);
});

test("a draw answers to the price like any other hand: Rita no longer folds a half-pot bet with a flush draw", () => {
  const [, , rita] = CAST as [CastMember, CastMember, CastMember];
  const draw = playerView(flopped("Ah 4h", "Kh 9h 2c", ["Kc Qd", "Js Td"], "b150"), 0);
  const dry = playerView(flopped("Ah 4c", "Kh 9h 2c", ["Kc Qd", "Js Td"], "b150"), 0);
  // ace high either way: the fourth heart is the whole difference, and it doubles the grade
  expect(grade(dry)).toBeCloseTo(0.224, 2);
  expect(grade(draw)).toBeCloseTo(0.495, 2);
  expect(decide(rita, dry, seededRng(7)).action.type).toBe("fold");
  expect(decide(rita, draw, seededRng(7)).action.type).not.toBe("fold");
});

test("checked to heads up, a bot bets a flush draw at its aggression, and into two players it checks", () => {
  const drawer = (aggression: number) =>
    validateProfile({ id: `draw-${aggression}`, looseness: 0.4, aggression, bluff: 0, stickiness: 0.5, pace: 0, position: 0, tilt: 0, attentiveness: 0, whim: 0 });
  const betRate = (v: PlayerView, aggression: number) =>
    Array.from({ length: 200 }, (_, i) => decide(drawer(aggression), v, seededRng(i + 1)).action.type)
      .filter((t) => t === "bet").length / 200;

  // Heads up the draw is 0.69: one opponent to get past, so the semi-bluff is the aggression knob.
  const headsUp = playerView(play(start([15_000, 15_000, 15_000], ["Ah 4h", "Kc Qd", "Js Td"], "Kh 9h 2c", 1), "c", "f", "x"), 0);
  expect(headsUp.legal.check).toBe(true);
  expect(grade(headsUp)).toBeCloseTo(0.687, 2);
  expect(betRate(headsUp, 0.7)).toBeGreaterThan(0.55);
  expect(betRate(headsUp, 0.15)).toBeLessThan(0.3);

  // The same draw into two players is 0.52 and under this bot's raise bar, so it checks: two hands
  // have to miss, not one. Multiway discipline is what the old grading could not say.
  const threeWay = playerView(play(start([15_000, 15_000, 15_000], ["Ah 4h", "Kc Qd", "Js Td"], "Kh 9h 2c", 1), "c", "c", "x", "x"), 0);
  expect(grade(threeWay)).toBeCloseTo(0.525, 2);
  expect(betRate(threeWay, 0.7)).toBe(0);

  // and with no aggression at all the draw is a call against a half-pot bet
  const facing = playerView(flopped("Ah 4h", "Kh 9h 2c", ["Kc Qd", "Js Td"], "b150"), 0);
  expect(decide(drawer(0), facing, seededRng(7)).action.type).toBe("call");
});

test("the price sorts the draws: a pot bet folds a gutshot for everyone, a flop flush draw for nobody", () => {
  // A pot-sized bet asks for a third; a gutshot into two players is a sixth. Nobody has the price:
  // Yuki's bar is the lowest at the table, 0.333 * (1 - 0.5 * 0.89) + 0.15 * 0.04 + 1.15 * 0.020 = 0.214.
  const gutshot = flopped("9c 8d", "6h 5s 2c", ["Kc Qd", "Js Td"]);
  expect(grade(playerView(gutshot, 0))).toBeCloseTo(0.173, 2);
  expect(everyone(gutshot)).toEqual(["fold", "fold", "fold", "fold", "fold"]);

  // A flop flush draw into two, one of whom has bet, is 0.50 against a bet asking for 0.33: near
  // enough a coin flip that the whole cast has the price, Mel included. Her bar is the highest here,
  // 0.333 * (1 - 0.5 * 0.25) + 0.15 * 0.9 + 1.15 * 0.020 = 0.450. The old bar demanded half the field
  // from her whatever the price, and folding a coin flip at three to two is not a rock, it is a leak.
  const flushDraw = playerView(flopped("Ah 4h", "Kh 9h 2c", ["Kc Qd", "Js Td"]), 0);
  expect(grade(flushDraw)).toBeCloseTo(0.495, 2);
  expect(decide(mel, flushDraw, seededRng(7)).action.type).toBe("call");
  expect(decide(sam, flushDraw, seededRng(7)).action.type).toBe("call");

  // and one card to come cuts it to 0.31, under the price: the three who want an edge over break-even
  // fold, and the two sticky seats, who wave half the price away, pay it off
  const turnFlush = playerView(turned("Ah 4h", "Kh 9h 2c 7s", ["Kc Qd", "Js Td"]), 0);
  expect(grade(turnFlush)).toBeCloseTo(0.308, 2);
  expect(decide(mel, turnFlush, seededRng(7)).action.type).toBe("fold");
  expect(decide(sam, turnFlush, seededRng(7)).action.type).toBe("call");
  expect(decide(yuki, turnFlush, seededRng(7)).action.type).toBe("call");
});

/**
 * Seat 0 defends a raise, checks the flop with a flush draw and faces a bet that would take it past
 * 40% of its starting stack. The same money twice: at 50/100 the seat is 150 big blinds deep and the
 * cap applies, at 500/1000 it is 15 deep and the cap does not.
 */
const drawCap = (bigBlind: number) =>
  play(
    start([15_000, 15_000, 15_000], ["Ah 4h", "Kc Qd", "Js Td"], "Kh 9h 2c", 1, bigBlind / 2, bigBlind),
    "r5000", "f", "c", "x", "b2500",
  );

test("the stack cap refuses a call on a flush draw when the seat is deep, and not when it is short", () => {
  const deep = playerView(drawCap(100), 0);
  // heads up, so only one hand has to be got past, and that hand has raised and bet: two bets narrow
  // what it represents to 0.6 * 0.6 = 0.36 of the ordering, which a bare draw beats less of
  expect(grade(deep)).toBeCloseTo(0.566, 2);
  const me = deep.seats[0] as { stack: number; handCommitted: number };
  expect(me.handCommitted + 2500).toBeGreaterThan(0.4 * (me.stack + me.handCommitted));
  expect(2500 / (deep.pot + 2500)).toBeGreaterThan(0.15); // worse than six to one, so the cheap-price escape is shut
  expect(everyone(drawCap(100))).toEqual(["fold", "fold", "fold", "fold", "fold"]);
  expect(decide(yuki, deep, seededRng(7)).action.type).toBe("fold");
  expect(decide(yuki, playerView(drawCap(1000), 0), seededRng(7)).action.type).toBe("call");
});

/**
 * The oracle: `outs` is a rank-and-suit count, and what proves it is the evaluator. A card is an out
 * when the hand with it added is a straight, a flush or a straight flush, and either the board plus
 * that card is under five cards or the hand beats what those five make by themselves.
 */
test("outs equals an enumeration through the evaluator over thousands of random spots", () => {
  const DRAW = new Set(["straight", "flush", "straight flush"]);
  const enumerate = (hole: Card[], board: Card[]) => {
    const seen = new Set([...hole, ...board]);
    let n = 0;
    for (const c of freshDeck()) {
      if (seen.has(c)) continue;
      const mine = evaluate([...hole, ...board, c]);
      if (DRAW.has(category(mine)) && (board.length < 4 || mine > evaluate([...board, c]))) n++;
    }
    return n;
  };

  const rng = seededRng(11);
  const seats = [0, 1, 2].map((index) => ({ index, playerId: `p${index}`, status: "active" }));
  let checked = 0;
  let air = 0;
  for (let i = 0; i < 5000; i++) {
    const deck = shuffle(freshDeck(), rng);
    const hole = deck.slice(0, 2) as [Card, Card];
    const board = deck.slice(2, 2 + (i % 2 === 0 ? 3 : 4));
    const v = { holeCards: hole, board, seat: 0, seats, bets: [0, 0, 0] } as unknown as PlayerView;
    // the brain skips the count on a straight or better, so the oracle says nothing about it
    if (category(evaluate([...hole, ...board])) in { straight: 1, flush: 1, "full house": 1, "four of a kind": 1, "straight flush": 1 }) continue;
    checked++;
    const n = outs(hole, board);
    expect(n, `${hole} on ${board}`).toBe(enumerate(hole, board));
    expect(n).toBeLessThanOrEqual(15);
    // A hand that has not paired the board is never exempt from the stack cap, whatever it draws to:
    // fifteen outs on top of nothing is a coin flip, and the exemption sits at 0.92. Measured over
    // these spots rather than derived, because the grade is a probability and has no algebraic bound.
    if (category(evaluate([...hole, ...board])) === "high card") {
      air++;
      expect(grade(v), `${hole} on ${board}`).toBeLessThan(0.92);
    }
  }
  expect(checked).toBeGreaterThan(4000);
  expect(air).toBeGreaterThan(1000);
}, 60_000); // a quarter of a million seven-card evaluations: it carries its own timeout

test("a flush facing an all-in for the effective stack is called by everyone", () => {
  const s = play(
    start([15_000, 15_000, 15_000], ["Ah 4h", "Kc Qd", "Js Td"], "Kh 9h 2h 5s 7d", 1),
    "r500", "c", "c", "x", "x", "x", "x", "x", "x", "b14500",
  );
  expect(grade(playerView(s, 0))).toBe(1); // the nut flush: not one combo the board leaves beats it
  expect(everyone(s)).not.toContain("fold");
});

test("two pair on the board is the kicker beside it, and a bet asking a third does not fold it", () => {
  // Everyone holds the two pair, so the ace-king is what the hand owns: it beats every hand without
  // an ace, a king or a pair of its own, which is half of what the two of them represent. The old ladder called
  // that nothing and folded it for the whole cast; only a hand that beats nothing folds for everyone.
  // Half the field beaten against a pot-sized bet asking for a third is a call at every temperament,
  // Mel's 0.450 bar included: her fold here was the old bar's flat demand and not her character.
  const s = turned("Ac Kd", "8s 8d 3h 3c", ["Qh Jh", "Ts 9s"]);
  expect(grade(playerView(s, 0))).toBeCloseTo(0.496, 2);
  expect(everyone(s)).not.toContain("fold");
  expect(decide(mel, playerView(s, 0), seededRng(7)).action.type).toBe("call");
  const air = turned("7s 2c", "8s 8d 3h 3c", ["Qh Jh", "Ts 9s"]);
  expect(grade(playerView(air, 0))).toBeCloseTo(0.011, 2);
  expect(everyone(air)).toEqual(["fold", "fold", "fold", "fold", "fold"]);
});

test("junk facing a three-bet is folded by everyone", () => {
  const s = play(start([15_000, 15_000, 15_000], ["7s 2c", "Ah Kh", "Qc Qd"], "", 1), "r300", "r900");
  expect(everyone(s)).toEqual(["fold", "fold", "fold", "fold", "fold"]);
});

/**
 * Rule 4, the re-raised pot (docs/bots-design.md section C). Three-handed, button 1: seat 1 opens, the
 * small blind folds, and seat 0, the big blind, is in a raise war with seat 1. Each spot below is one
 * the user's own hands showed a bot folding or the old preflop bar could not reach.
 */
const war = (hole: string, stack: number, ...raises: string[]) =>
  play(start([stack, stack, stack], [hole, "Ah Js", "8d 3c"], "", 1), raises[0] as string, "f", ...raises.slice(1));

test("kings with two thirds of a 42 big blind stack in, facing the shove, are called by everyone", () => {
  const s = war("Kc Kd", 4_200, "r1000", "r2700", "r4200");
  expect(everyone(s)).toEqual(["call", "call", "call", "call", "call"]);
});

test("queens and ace-king facing a sixth raise with 40% of a 150 big blind stack in continue, everyone", () => {
  for (const hole of ["Qc Qd", "Ac Kd"]) {
    const s = war(hole, 15_000, "r300", "r900", "r2700", "r6000", "r10000");
    expect(everyone(s), hole).not.toContain("fold");
  }
});

test("queens re-raising a 4-bet past 40% of a deep stack are not refused by the stack cap", () => {
  const maniac: Profile = { id: "m", looseness: 1, aggression: 1, bluff: 0, stickiness: 0, pace: 0, position: 0, tilt: 0, attentiveness: 0, whim: 0 };
  const s = war("Qc Qd", 15_000, "r300", "r900", "r2700");
  expect(decide(maniac, playerView(s, 0), seededRng(7)).action).toEqual({ type: "raise", to: 8_100 });
});

/**
 * The main case, facing a 3-bet (two raises). Button 0 opens to 30 big blinds, the small blind folds,
 * the big blind 3-bets to 90. Under Chen plus commitment A-Ko (0.5) folded here: the call is half of
 * what is left. Against the top tenth it holds about 0.585 at a price of 0.33. The aggression-0 seat
 * must call, and the call puts 60% of the stack in, past the cap, so it pins the cap skip on the call.
 */
test("ace-king facing a 3-bet with a fifth of the stack in continues, everyone, and a passive seat calls past the cap", () => {
  const s = play(start([15_000, 15_000, 15_000], ["Ac Kd", "8d 3c", "Qh Jh"], "", 0), "r3000", "f", "r9000");
  expect(playerView(s, 0).bets.reduce((t, n) => t + n, 0)).toBe(2);
  expect(everyone(s)).not.toContain("fold");
  const passive: Profile = { id: "p", looseness: 0.5, aggression: 0, bluff: 0, stickiness: 0.5, pace: 0, position: 0, tilt: 0, attentiveness: 0, whim: 0 };
  expect(decide(passive, playerView(s, 0), seededRng(7)).action).toEqual({ type: "call" });
});

/**
 * The read. K-Qo facing a 4-bet holds 0.34 against the top twentieth, under an average player's bar
 * (0.33 price plus 0.075), and about 0.47 against a raiser read as entering 85% of hands (the width
 * nearly triples at attentiveness 1). The read is the raiser's, the seat at the bet: the folded small
 * blind's reads nothing, and a bot paying no attention reads nothing.
 */
test("a re-raise from a seat read as loose is called wider, by a bot paying attention, on the raiser's read alone", () => {
  const s = war("Kc Qd", 15_000, "r300", "r900", "r2700");
  const watcher: Profile = { id: "w", looseness: 0.5, aggression: 0, bluff: 0, stickiness: 0.5, pace: 0, position: 0, tilt: 0, attentiveness: 1, whim: 0 };
  const loose = { dealt: 200, voluntary: 180, acted: 0, aggressive: 0, pressured: 0, folded: 0 };
  const act = (p: Profile, reads: Reads) => decide(p, playerView(s, 0), seededRng(7), reads).action.type;
  expect(act(watcher, {})).toBe("fold");
  expect(act(watcher, { p1: loose })).toBe("call");
  expect(act(watcher, { p2: loose })).toBe("fold");
  expect(act({ ...watcher, attentiveness: 0 }, { p1: loose })).toBe("fold");
});

test("junk facing a 4-bet folds: seven-deuce for the loosest, stickiest knobs, eight-seven for an average player", () => {
  const station: Profile = { id: "s", looseness: 1, aggression: 0, bluff: 0, stickiness: 1, pace: 0, position: 0, tilt: 0, attentiveness: 0, whim: 0 };
  const average: Profile = { ...station, looseness: 0.5, stickiness: 0.5, aggression: 0.5 };
  expect(decide(station, playerView(war("7s 2c", 15_000, "r300", "r900", "r2700"), 0), seededRng(7)).action.type).toBe("fold");
  expect(decide(average, playerView(war("8s 7s", 15_000, "r300", "r900", "r2700"), 0), seededRng(7)).action.type).toBe("fold");
});

test("eights facing a 150 big blind shove are folded by everyone", () => {
  const s = play(start([15_000, 15_000, 15_000], ["8s 8d", "Ah Kh", "Qc Qd"], "", 1), "r15000", "f");
  expect(everyone(s)).toEqual(["fold", "fold", "fold", "fold", "fold"]);
});

test("Mel folds king high to a pot-sized flop bet", () => {
  const s = play(start([15_000, 15_000, 15_000], ["Kh 4c", "Ah Qh", "Qc Qd"], "9s 6d 2h", 1), "c", "c", "x", "b300");
  expect(grade(playerView(s, 0))).toBeCloseTo(0.123, 2);
  expect(decide(mel, playerView(s, 0), seededRng(7)).action.type).toBe("fold");
});

test("bottom pair facing a flop shove is folded by everyone, Sam included", () => {
  const s = play(start([15_000, 15_000, 15_000], ["2c 3d", "Ah Qh", "Qc Qd"], "9s 6d 2h", 1), "c", "c", "x", "b14900");
  expect(everyone(s)).toEqual(["fold", "fold", "fold", "fold", "fold"]);
});

test("aces and kings facing a four-bet are never folded", () => {
  const four = (hand: string) =>
    play(start([15_000, 15_000, 15_000, 15_000], ["Ts 9s", "8s 7s", hand, "Jc Jd"]), "r300", "r900", "r2700");
  expect(everyone(four("Ah Ad"), 2)).not.toContain("fold");
  expect(everyone(four("Kh Kd"), 2)).not.toContain("fold");
});

test("an overpair facing a fifth-pot flop bet is never folded", () => {
  const s = play(start([15_000, 15_000, 15_000], ["Qc Qd", "Ah Kh", "Js Td"], "9s 6d 2h", 1), "r500", "c", "c", "b300");
  expect(everyone(s)).not.toContain("fold");
});

test("a set facing a pot-sized turn shove is never folded", () => {
  const s = play(
    start([15_000, 15_000, 2_000], ["9c 9d", "Ah Kh", "Js Td"], "9s 6d 2h Kd", 1),
    "r500", "c", "c", "x", "x", "x", "b1500",
  );
  expect(grade(playerView(s, 0))).toBeCloseTo(0.994, 2);
  expect(everyone(s)).not.toContain("fold");
});

test("a flush facing a half-pot river bet is never folded", () => {
  const s = play(
    start([15_000, 15_000, 15_000], ["Ah 4h", "Kc Qd", "Js Td"], "Kh 9h 2h 5s 7d", 1),
    "r500", "c", "c", "x", "x", "x", "x", "x", "x", "b750",
  );
  expect(grade(playerView(s, 0))).toBe(1);
  expect(everyone(s)).not.toContain("fold");
});

test("Sam pays off a two-thirds pot bet with bottom pair where Mel folds", () => {
  // Bottom pair against two, one of whom raised preflop and bet, is 0.414. The bet is 1000 into 1500,
  // so it asks for 0.286 and Sam has the price: his bar is 0.286 * (1 - 0.5 * 0.84) + 0.15 * 0.3 +
  // 1.15 * 0.069 = 0.290. Mel wants an edge over break-even and gives away no part of the price:
  // 0.286 * 0.875 + 0.15 * 0.9 + 0.079 = 0.464, over the hand, so she folds. At the half-pot bet this
  // spot used to ask (750 into 1500, a price of 0.25) Mel's bar is 0.413 and the hand is a coin flip
  // against it, so the two of them no longer split there: the price had to rise for the knobs to sort.
  const s = play(start([15_000, 15_000, 15_000], ["2c 3d", "Ah Kh", "Js Td"], "9s 6d 2h", 1), "r500", "c", "c", "b1000");
  expect(decide(sam, playerView(s, 0), seededRng(7)).action.type).not.toBe("fold");
  expect(decide(mel, playerView(s, 0), seededRng(7)).action.type).toBe("fold");
});

test("Yuki bluffs heads up with nothing on some seeds, Mel never does", () => {
  const s = play(start([15_000, 15_000, 15_000], ["7s 2c", "Ah Kh", "Js Td"], "9s 6d 3h", 1), "c", "f", "x");
  const v = playerView(s, 0);
  expect(v.legal.check).toBe(true);
  const bets = (p: Profile) =>
    Array.from({ length: 40 }, (_, i) => decide(p, v, seededRng(i + 1)).action).flatMap((a) =>
      a.type === "bet" ? [a.to] : [],
    );
  expect(bets(yuki).length).toBeGreaterThan(0);
  expect(bets(mel)).toEqual([]);

  // a bluff is a bet, not a stack, and is never promoted to the shove the legal max offers
  const me = v.seats[0] as { stack: number };
  const max = (v.legal.bet as { max: number }).max;
  expect(max).toBeGreaterThan(0.4 * me.stack);
  for (const to of bets(yuki)) {
    expect(to).toBeLessThanOrEqual((2 / 3) * v.pot);
    expect(to).toBeLessThanOrEqual(0.4 * me.stack);
    expect(to).toBeLessThan(max);
  }
});

test("the pair boundary: an overpair calls a fifth-pot bet, bottom pair folds", () => {
  const tight = validateProfile({ id: "rock", looseness: 0, aggression: 0, bluff: 0, stickiness: 0, pace: 0, position: 0, tilt: 0, attentiveness: 0, whim: 0 });
  const spot = (hand: string) =>
    playerView(play(start([1000, 1000, 1000], [hand, "Kh Qh", "7s 2c"], "Jh 5s 3d"), "c", "c", "x", "b100", "c"), 0);
  // Aces are 0.95 against two opponents, one of whom has bet, and bottom pair 0.43. Nines, which the
  // old boundary folded for being under the jack, are 0.69 against the same two and the rock calls them.
  expect(decide(tight, spot("Ah Ad"), seededRng(1)).action.type).toBe("call");
  expect(decide(tight, spot("3c 2d"), seededRng(1)).action.type).toBe("fold");
  // and the ends of the scale, unchanged: a set continues, junk does not
  const set = playerView(play(start([1000, 1000, 1000], ["9c 9d", "Ah Kh", "7s 2c"], "9h 5s 2d"), "c", "c", "x", "b100", "c"), 0);
  expect(decide(tight, set, seededRng(1)).action.type).not.toBe("fold");
  expect(decide(tight, spot("8s 4c"), seededRng(1)).action.type).toBe("fold");
});

test("junk on a paired board folds to a bet for everyone, and a set on it does not", () => {
  const spot = (hole: string) =>
    play(start([15_000, 15_000, 15_000], [hole, "Ah Kh", "Qc Jd"], "8s 8d 3h", 1), "c", "c", "x", "b300");
  expect(everyone(spot("7s 2c"))).toEqual(["fold", "fold", "fold", "fold", "fold"]);
  expect(everyone(spot("8c 2d"))).not.toContain("fold");
});

test("a board straight nobody improved on folds to a river bet for everyone", () => {
  expect(everyone(rivered("2c 3d", "9s 8d 7h 6c 5s", ["Ah Kh", "Qc Jd"], "b300"))).toEqual([
    "fold", "fold", "fold", "fold", "fold",
  ]);
});

test("aces full facing a shove for the effective stack is called by everyone", () => {
  const s = play(start([15_000, 15_000, 15_000], ["Ac Ad", "Qc Qh", "Jc Jd"], "As Kd Kh", 1), "c", "c", "x", "b14900");
  expect(grade(playerView(s, 0))).toBeCloseTo(0.998, 2);
  expect(everyone(s)).not.toContain("fold");
});

test("stickiness decides a big price on a medium hand", () => {
  // Three quarters of the pot rather than two thirds. The bettor has bet once, so it represents the
  // top 60% of hands rather than every hand, and second pair with a five grades 0.559 against that.
  // At 900 into 300 the price is 900 / 2100 = 0.4286, and stickiness is what half of it is worth:
  // the sticky bar is 0.4286 * (1 - 0.5 * 0.9) + 0.15 * 0.85 + 1.15 * (900 / 14900) = 0.427 and the
  // unsticky one 0.604, with the hand between them. The contrast is the knob. It took a bigger price
  // than the old bar needed, because the bar is the price now and a medium hand beats a small one.
  const s = play(start([15_000, 15_000, 15_000], ["6c 5d", "Ah Kh", "Qc Jd"], "9s 6d 2h", 1), "c", "c", "x", "b900");
  const v = playerView(s, 0);
  expect(grade(v)).toBeCloseTo(0.559, 2);
  const at = (stickiness: number) =>
    decide(
      validateProfile({ id: `stick-${stickiness}`, looseness: 0.15, aggression: 0, bluff: 0, stickiness, pace: 0, position: 0, tilt: 0, attentiveness: 0, whim: 0 }),
      v,
      seededRng(7),
    ).action.type;
  expect(at(0.1)).toBe("fold");
  expect(at(0.9)).toBe("call");
});

/**
 * Seat 1 opens to 300, seat 2 folds its small blind and seat 0 calls, so the flop is heads up with 650
 * in the middle. Seat 0 checks and seat 1 bets. Two bets from that seat, so what it represents is
 * `NARROW ^ 2` = 0.36 of the ordering, and ace high beats a third of it.
 */
const heads = (hole: string, bet: string) =>
  playerView(play(start([15_000, 15_000, 15_000], [hole, "Kc Qd", "Js Td"], "Ks 9h 2c", 1), "r300", "f", "c", "x", bet), 0);

const priced = (looseness: number, stickiness: number) =>
  validateProfile({ id: `p-${looseness}-${stickiness}`, looseness, aggression: 0, bluff: 0, stickiness, pace: 0, position: 0, tilt: 0, attentiveness: 0, whim: 0 });

test("the postflop bar is the price: ace high calls at six to one and folds at two to one", () => {
  // Ace high on a king-high flop is 0.3333 to be best against what the raiser's second bet
  // represents, and what it answers to is the price. A quarter-pot bet of 160 into 650 asks for
  // 160 / 970 = 0.1649, so at looseness 0.5 and stickiness 0.5 the bar is
  // 0.1649 * (1 - 0.5 * 0.5) + 0.15 * 0.5 + 1.15 * (160 / 14650) = 0.211 and the call is right by a
  // distance. The pot-sized bet of 650 asks for 0.3333, the bar is
  // 0.3333 * 0.75 + 0.075 + 1.15 * (650 / 14650) = 0.376, and the same hand is a fold: it is behind
  // the price by as much as it was ahead of the cheap one.
  const cheap = heads("Ah 4d", "b160");
  const dear = heads("Ah 4d", "b650");
  expect(grade(cheap)).toBeCloseTo(0.333, 3);
  expect(grade(dear)).toBeCloseTo(0.333, 3);
  expect(decide(priced(0.5, 0.5), cheap, seededRng(7)).action.type).toBe("call");
  expect(decide(priced(0.5, 0.5), dear, seededRng(7)).action.type).toBe("fold");

  // and stickiness is what a player waves away of that price, half of it at 1 and none at 0: on the
  // same pot-sized bet the sticky bar is 0.3333 * 0.5 + 0.075 + 0.051 = 0.293 and the other 0.459,
  // with the hand between them.
  expect(decide(priced(0.5, 1), dear, seededRng(7)).action.type).toBe("call");
  expect(decide(priced(0.5, 0), dear, seededRng(7)).action.type).toBe("fold");
});

test("with nothing to call the value floor decides the bet, and looseness lowers it", () => {
  // Checked to heads up, so the price is 0 and the bar is inert: what decides a bet is the value
  // floor, 0.6 - 0.15 * looseness. Seat 1 has not bet, so it represents everything it plays and the
  // hand is graded against a random one. A pocket pair under the board is 0.7054 to be best and is
  // bet at looseness 0.5, where the floor is 0.525. Ace high on the same board is 0.5074, under that
  // floor and a check, and over the 0.45 a player at looseness 1 asks for: a loose player value-bets
  // a hand a tight one will not, which is what the knob means when there is no price to answer to.
  const checkedTo = (hole: string) =>
    playerView(play(start([15_000, 15_000, 15_000], [hole, "Kc Qd", "Js Td"], "Ks 9h 2c", 1), "c", "f", "x"), 0);
  const better = (looseness: number) =>
    validateProfile({ id: `v-${looseness}`, looseness, aggression: 1, bluff: 0, stickiness: 0.5, pace: 0, position: 0, tilt: 0, attentiveness: 0, whim: 0 });

  const pair = checkedTo("3h 3d");
  const aceHigh = checkedTo("Ac 3d");
  expect(pair.legal.check).toBe(true);
  expect(grade(pair)).toBeCloseTo(0.705, 3);
  expect(grade(aceHigh)).toBeCloseTo(0.507, 3);
  expect(decide(better(0.5), pair, seededRng(7)).action.type).toBe("bet");
  expect(decide(better(0.5), aceHigh, seededRng(7)).action.type).toBe("check");
  expect(decide(better(1), aceHigh, seededRng(7)).action.type).toBe("bet");
});

test("pace decides how long a bot takes, and tanks only when the decision is close", () => {
  const view = (hole: string) =>
    playerView(play(start([15_000, 15_000, 15_000], [hole, "Ah Kh", "Qc Jd"], "9s 6d 2h", 1), "c", "c", "x", "b1500"), 0);
  const close = view("6c 5d");
  const clear = view("Kc 4d");
  const paced = (pace: number) =>
    validateProfile({ id: `pace-${pace}`, looseness: 0.15, aggression: 0, bluff: 0, stickiness: 0.9, pace, position: 0, tilt: 0, attentiveness: 0, whim: 0 });
  const times = (pace: number, v: PlayerView) =>
    Array.from({ length: 50 }, (_, i) => decide(paced(pace), v, seededRng(i + 1)).thinkMs);
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);

  expect(mean(times(1, close))).toBeGreaterThan(mean(times(0, close)));
  expect(mean(times(1, clear))).toBeGreaterThan(mean(times(0, clear)));
  expect(spread(times(1, close))).toBeGreaterThan(spread(times(1, clear)));
});

test("sizes are the ones a person picks: three blinds, five into two limpers, three times the open, two thirds of the pot", () => {
  const maniac = validateProfile({ id: "maniac", looseness: 1, aggression: 1, bluff: 0, stickiness: 1, pace: 0, position: 0, tilt: 0, attentiveness: 0, whim: 0 });
  const raise = (s: HandState) => decide(maniac, playerView(s, s.toAct), seededRng(7)).action;

  const open = start([15_000, 15_000, 15_000], ["As Ad", "Kh Qh", "7s 2c"]);
  expect(raise(open)).toEqual({ type: "raise", to: 300 });

  const limped = play(start(new Array(5).fill(15_000), ["As Ad", "Kh Qh", "7s 2c", "9c 8c", "4d 4s"]), "c", "c");
  expect(raise(limped)).toEqual({ type: "raise", to: 500 });

  const threeBet = play(start(new Array(4).fill(15_000), ["As Ad", "Kh Qh", "7s 2c", "9c 8c"]), "r300");
  expect(raise(threeBet)).toEqual({ type: "raise", to: 900 });

  const flop = play(start([15_000, 15_000, 15_000], ["Kh Qd", "Ah Kc", "9c 2c"], "9s 9h 4d", 1), "r300", "c", "f");
  expect(playerView(flop, flop.toAct).pot).toBe(700);
  expect(raise(flop)).toEqual({ type: "bet", to: 450 });
});

test("nobody bluffs into four other players, and nobody bluffs preflop", () => {
  // The board was 9d 8s 5c until draws landed: it gave seat 1's 7-2 a gutshot, which is over Yuki's
  // raise bar, and the spot is about the bluff branch, so the board changed and the assertion did not.
  const holes = ["Ah Kh", "7s 2c", "7d 2h", "Jc Td", "5h 4h", "Qs Jh"];
  const limped = play(start(new Array(6).fill(15_000), holes, "Kd 8s 3c"), "c", "c", "c", "c", "c", "x");
  const flop = playerView(limped, limped.toAct);
  expect(flop.seat).toBe(1);
  expect(flop.legal.check).toBe(true);
  expect(grade(flop)).toBeCloseTo(0, 3);

  const preflopView = playerView(play(start(new Array(6).fill(15_000), holes), "c", "c", "c", "c", "c"), 2);
  expect(preflopView.legal.check).toBe(true);

  for (const p of CAST) {
    for (let seed = 1; seed <= 50; seed++) {
      expect(decide(p, flop, seededRng(seed)).action.type).toBe("check");
      expect(decide(p, preflopView, seededRng(seed)).action.type).toBe("check");
    }
  }
});

/** Seat 0 raises to `to` preflop and is called, then checks the flop and faces `bet` heads up. */
const capped = (hole: string, stack: number, to: string, bet: string) =>
  play(
    start([stack, stack, stack], [hole, "Qc Jd", "7s 2h"], "Kd 9s 2c", 1),
    "r500", "f", to, "c", "x", bet,
  );

test("a bot already past the cap is not folded by it for a further bet", () => {
  const s = capped("Ac Kh", 40_000, "r16000", "b6000");
  const me = playerView(s, 0).seats[0] as { handCommitted: number };
  expect(me.handCommitted).toBe(16_000); // 40% of the starting stack, and 6000 into 38050 is worse than six to one
  expect(everyone(s)).not.toContain("fold");
});

test("a call at six to one is not refused by the cap", () => {
  const s = capped("Ac Kh", 15_000, "r5000", "b1500"); // 1500 into 11550, and 5000 + 1500 crosses 6000
  expect(everyone(s)).not.toContain("fold");
});

test("a medium hand folds rather than cross the cap, and aces do not", () => {
  // Second pair against one opponent who has raised preflop and bet the flop is 0.67: two bets, so
  // what that seat represents is 0.6 * 0.6 = 0.36 of the ordering. It is under the 0.92 exemption and
  // every bar here allows the call, so only the cap refuses it. A-K, the old medium hand in this spot,
  // is top pair with the best kicker against that same range, 0.97 to be ahead, and it is exempt now.
  const pair = capped("9c 8d", 15_000, "r5000", "b2500"); // 2500 into 12550 crosses 6000, at worse than six to one
  expect(grade(playerView(pair, 0))).toBeCloseTo(0.667, 2);
  expect(everyone(pair)).toEqual(["fold", "fold", "fold", "fold", "fold"]);
  const aces = capped("Ac Ad", 15_000, "r5000", "b2500"); // same price, a hand that wants the money in
  expect(everyone(aces)).not.toContain("fold");
  // Aces are exempt from the cap and over every raise bar there is, so whether the tightest seat at
  // the table calls or raises them is her aggression roll; what the spot pins is that she does not fold.
  expect(decide(mel, playerView(aces, 0), seededRng(7)).action.type).not.toBe("fold");
});

/** Seat 0 calls seat 1's open, seat 2 folds, then seat 0 checks the flop into seat 1's bet. */
const depth = (stacks: number[], bet: string) =>
  play(start(stacks, ["Kh Th", "Qc Jd", "7s 2h"], "Kd 9s 2c", 1), "r500", "f", "c", "x", bet);

test("top pair folds to the same bet whether the seat holds 150 big blinds or 400", () => {
  // Top pair with a ten kicker, against one opponent who opened and bet, is 0.898: under the 0.92
  // postflop exemption, so the cap applies. Seat 1 holds 150 big blinds, so that is the effective
  // stack at either depth and the cap is 6000. Seat 0 has 500 in and the bet asks for 5600 more, so
  // 6100 crosses the cap; 5600 into a pot of 6650 is worse than six to one, so the cheap-price escape
  // is shut.
  //
  // Only the cap refuses this call. The bar allows it for the two loose regulars: commit is
  // 5600 / 14500 = 0.386 and price is 5600 / 12250 = 0.457, so Yuki's bar is
  // 0.525 - 0.28*0.96 + 0.2*0.457*(1-0.89) + 1.15*0.386 = 0.710 and Sam's is 0.788, both under the
  // hand's 0.898. The hand had to be raised with the bar: at second pair's 0.667 the price alone
  // folds it and the spot would prove nothing about the cap. Against the seat's own stack the 400 big
  // blind bot was capped at 16000, which 6100 does not cross, so it called: that is the behaviour the
  // effective stack removed.
  for (const stack of [15_000, 40_000]) {
    const s = depth([stack, 15_000, 15_000], "b5600");
    const v = playerView(s, 0);
    expect(grade(v)).toBeCloseTo(0.898, 2);
    expect(v.seats[0]?.handCommitted).toBe(500);
    expect(v.pot).toBe(6_650);
    expect(5600 / (v.pot + 5600)).toBeGreaterThan(0.15);
    expect(500 + 5600).toBeGreaterThan(0.4 * 15_000); // the effective stack caps it
    expect(500 + 5600).toBeLessThanOrEqual(0.4 * 40_000); // its own stack would not have
    expect(everyone(s)).toEqual(["fold", "fold", "fold", "fold", "fold"]);
  }
});

/**
 * A 150 big blind seat facing a 30 big blind opponent's shove. Thirty big blinds is all there is to
 * win, so the call costs the whole effective stack and `commit` is 1, exactly what the same seat
 * would read holding 30 big blinds itself. So the deep seat answers the shove exactly as the short seat
 * does, hand for hand: that is the invariance this test pins. What the answer is (at `commit` 1 the bar
 * sits at its 0.9 bound, so kings fold and only aces call) is the brain's existing short-stack rule, crude
 * about the hand and not endorsed here; the commit weight is what the retune under carrying stacks
 * has to look at first, and when it moves, both seats move together and this test stays true.
 */
const shove = (hole: string, deep = 15_000) => play(start([deep, 3_000, 15_000], [hole, "7s 2h", "8d 3c"], "", 1), "r3000", "f");

test("a short opponent's shove is priced against the short stack, not the deep one", () => {
  const v = playerView(shove("Kc Kd"), 0);
  expect(v.seats[1]?.stack).toBe(0);
  expect(v.seats[1]?.handCommitted).toBe(3_000);
  expect(v.legal.call?.to).toBe(3_000); // 2900 more, against the 2900 of the shove still to be matched
  for (const hole of ["Kc Kd", "Qc Qd", "Ac Kd", "Ac Ad"]) {
    expect(everyone(shove(hole)), hole).toEqual(everyone(shove(hole, 3_000)));
  }
  expect(everyone(shove("Ac Ad"))).not.toContain("fold");
});

/**
 * Seat 0 three-bets to 10000 of a 15000 effective stack and seat 1 shoves over it. Until rule 4 this
 * pinned the subtraction in `commit` (atRisk = 15000 - 10000, commit 1, the bar at its cap) and with it
 * kings folding two thirds of a stack, the leak the user's hands found (docs/bots-design.md section
 * K, "The re-raiser"). A 4-bet shove is a re-raised pot, so rule 4 prices it: 5000 to win 25050, a
 * price of 0.17, and kings hold about 0.69 against a 4-bet range. Everyone calls with kings and aces.
 */
const threeBetShove = (hole: string) =>
  play(start([15_000, 15_000, 15_000], [hole, "Qc Jd", "7s 2h"], "", 1), "r2500", "f", "r10000", "r15000");

test("a shove over a 3-bet with two thirds of the stack in is priced, not refused for its commitment", () => {
  const v = playerView(threeBetShove("Kc Kd"), 0);
  expect(v.seats[0]?.handCommitted).toBe(10_000);
  expect(effectiveStack(v, v.seats[0] as PublicSeat)).toBe(15_000);
  expect(v.legal.call?.to).toBe(15_000); // 5000 more, with nothing of the effective stack behind it
  expect(v.pot).toBe(25_050);
  expect(everyone(threeBetShove("Kc Kd"))).toEqual(["call", "call", "call", "call", "call"]);
  expect(everyone(threeBetShove("Ac Ad"))).toEqual(["call", "call", "call", "call", "call"]);
});

/**
 * The refund case, authored rather than played: the reducer returns uncalled chips only when the
 * hand finishes, so mid-hand a seat can hold more in the pot than any live opponent is able to
 * match. Seat 0 has 6000 in, seat 2 folded its small blind, and the last opponent is all in for 5000
 * of it with 800 of that on this street. Seat 0's top 1000 is already uncalled and the 800 it is
 * asked for comes straight back beside it, so nothing more of the effective stack is at risk:
 * atRisk = max(0, 5000 - 6000) = 0 and commit is 0. The old term read 800 / max(1, 5000 - 6000) =
 * 800, which pins the bar at its 0.9 bound and folds top pair to a free call.
 */
const refunded = (hole: string): HandState => {
  const s = play(start([15_000, 5_000, 15_000], [hole, "Qc Jd", "7s 2h"], "Kd 9s 2c", 1), "r500", "f", "c");
  const patch: Partial<Seat>[] = [
    { stack: 9_000, handCommitted: 6_000 },
    { stack: 0, streetCommitted: 800, handCommitted: 5_000, status: "allIn" },
    {},
  ];
  return { ...s, seats: s.seats.map((x, i) => ({ ...x, ...patch[i] })), currentBet: 800 };
};

test("a call that costs nothing more than what is already uncalled is not priced as a commitment", () => {
  const v = playerView(refunded("Ac Kh"), 0);
  expect(v.seats[0]?.handCommitted).toBe(6_000);
  expect(effectiveStack(v, v.seats[0] as PublicSeat)).toBe(5_000); // under what seat 0 already has in
  expect(v.legal.call?.to).toBe(800);
  expect(grade(v)).toBeCloseTo(0.969, 2);
  expect(everyone(refunded("Ac Kh"))).toEqual(["call", "call", "call", "call", "call"]);
});

/** Seat 0 is 400 big blinds deep, seat 1 holds 15 and seat 2 holds 150. Seat 1 opens; seat 0 is the big blind. */
const deepAgainst = (...actions: string[]) =>
  playerView(play(start([40_000, 1_500, 15_000], ["Ac Kh", "Qc Jd", "7s 2h"], "", 1), ...actions), 0);

test("the effective stack bounds a deep seat by the largest opponent who has not folded", () => {
  // seat 2 folds: the only opponent left holds 1500, under the 2000 the depth gate asks for, so the
  // cap is off. There is nothing bigger to lose than that seat's stack.
  const lone = deepAgainst("r300", "f");
  expect(effectiveStack(lone, lone.seats[0] as PublicSeat)).toBe(1_500);

  // an all-in opponent counts for the whole shove: its stack is zero and the shove is handCommitted
  const allIn = deepAgainst("r1500", "f");
  expect(allIn.seats[1]?.stack).toBe(0);
  expect(effectiveStack(allIn, allIn.seats[0] as PublicSeat)).toBe(1_500);

  // seat 2 comes along instead: 150 big blinds is the bound now, and 40% of it caps seat 0 at 6000
  const both = deepAgainst("r300", "c");
  expect(effectiveStack(both, both.seats[0] as PublicSeat)).toBe(15_000);
});

/**
 * From the turn on: at most one street left to protect, so the commitment term drops out of the bar
 * and the call is exempt from the stack cap. Seat 0 folds preflop, seat 1 (the hero) and seat 2 check
 * to the named street where seat 2 bets; heads up throughout. Seat 2's cards never matter, only the
 * hero's.
 */
const RIVER_PROFILE: Profile = { id: "river-test", looseness: 0.5, aggression: 0, bluff: 0, stickiness: 0, pace: 0, position: 0, tilt: 0, attentiveness: 0, whim: 0 };

const flopFacingBet = (hole: string, board: string, bet: string) =>
  play(start([600, 600, 600], ["5s 2s", hole, "Jc Td"], board, 0), "f", "c", "x", "x", bet);

const turnFacingBet = (hole: string, board: string, bet: string) =>
  play(start([600, 600, 600], ["5s 2s", hole, "Jc Td"], board, 0), "f", "c", "x", "x", "x", "x", bet);

const riverFacingBet = (hole: string, board: string, bet: string) =>
  play(start([600, 600, 600], ["5s 2s", hole, "Jc Td"], board, 0), "f", "c", "x", "x", "x", "x", "x", "x", bet);

test("the turn call is the price alone, same as the river: no commitment term, and the bar admits what the same call would have cost pre-change", () => {
  // Pocket eights on 2c-7d-9h-Ks against one villain whose only action all hand is this turn bet
  // (bets = 1, so the width is NARROW = 0.6, no read and no narrowing from attentiveness 0) grades
  // 0.6388, found by search rather than derived (comment states so per the plan).
  const v = playerView(turnFacingBet("8h 8d", "2c 7d 9h Ks", "b200"), 1);
  const me = v.seats[v.seat] as PublicSeat;
  expect(v.legal.call?.to).toBe(200);
  expect(200 / (v.pot + 200)).toBeCloseTo(1 / 3, 6); // a pot-sized bet
  expect(200 / (effectiveStack(v, me) - me.handCommitted)).toBeCloseTo(0.4, 6); // commit, pre-change only
  expect(grade(v, {})).toBeCloseTo(0.639, 3);
  // bar = price * (1 - 0*stickiness) + EDGE * (1 - looseness) = 1/3 + 0.15 * 0.5 = 0.408
  // before the change, + COMMIT_WEIGHT * commit = 0.408 + 1.15 * 0.4 = 0.868, which the hand would fail
  expect(decide(RIVER_PROFILE, v, seededRng(7)).action).toEqual({ type: "call" });
});

test("the river call is the price alone: no commitment term, and the bar admits what the same call would have cost pre-change", () => {
  // Pocket eights on 2c-7d-9h-Ks-4d against one villain whose only action all hand is this river bet
  // (bets = 1, so the width is NARROW = 0.6, no read and no narrowing from attentiveness 0) grades
  // 0.6165, found by search rather than derived (comment states so per the plan).
  const v = playerView(riverFacingBet("8h 8d", "2c 7d 9h Ks 4d", "b200"), 1);
  const me = v.seats[v.seat] as PublicSeat;
  expect(v.legal.call?.to).toBe(200);
  expect(200 / (v.pot + 200)).toBeCloseTo(1 / 3, 6); // a pot-sized bet
  expect(200 / (effectiveStack(v, me) - me.handCommitted)).toBeCloseTo(0.4, 6); // commit, pre-change only
  expect(grade(v, {})).toBeCloseTo(0.616, 3);
  // bar = price * (1 - 0*stickiness) + EDGE * (1 - looseness) = 1/3 + 0.15 * 0.5 = 0.408
  // before the change, + COMMIT_WEIGHT * commit = 0.408 + 1.15 * 0.4 = 0.868, which the hand would fail
  expect(decide(RIVER_PROFILE, v, seededRng(7)).action).toEqual({ type: "call" });
});

test("the same price and commitment on the flop still folds: the guard that the change is turn-and-river-only", () => {
  // Same construction one street earlier again, board short by both the turn and river cards, and a
  // hand chosen so the grade stays near 0.7 (0.735, found the same way): the commitment term still
  // applies there.
  const v = playerView(flopFacingBet("7c 6d", "2c 7d 9h", "b200"), 1);
  const me = v.seats[v.seat] as PublicSeat;
  expect(v.legal.call?.to).toBe(200);
  expect(grade(v, {})).toBeCloseTo(0.735, 3);
  // bar = price + EDGE * (1 - looseness) + COMMIT_WEIGHT * commit = 1/3 + 0.075 + 1.15 * 0.4 = 0.868,
  // which the hand fails; from the turn on the term drops and the price-only bar is 0.408, which the
  // two tests above clear on the same construction one and two streets later.
  expect(decide(RIVER_PROFILE, v, seededRng(7)).action).toEqual({ type: "fold" });
});

/**
 * Deep three-handed (15,000 each), seat 0 folded preflop, seat 1 three-bets to 3,000 and is called,
 * then both check to a bet of 3,600: past 40% of the 15,000 effective stack (6,000), at a price of
 * 3,600 / (9,600 + 3,600) = 0.2727, well above `CAP_FREE_PRICE`. Pocket queens grade in the low 0.8s
 * on the turn and river boards, under `CAP_EXEMPT_POSTFLOP`, so only the turn-and-river change
 * decides the call. Pocket eights (`capThreeBetHole`) do the same on the flop board.
 */
const capThreeBet = (board: string, ...streets: string[]) =>
  play(start([15_000, 15_000, 15_000], ["5s 2s", "Qh Qd", "Jc Td"], board, 0), "f", "r3000", "c", ...streets);

const capThreeBetHole = (hole: string, board: string, ...streets: string[]) =>
  play(start([15_000, 15_000, 15_000], ["5s 2s", hole, "Jc Td"], board, 0), "f", "r3000", "c", ...streets);

test("the stack cap still refuses the flop call and no longer refuses the turn or river call", () => {
  // Pocket eights, an underpair to the flop's nine, grade in the low 0.8s on the flop board alone
  // (0.799, found by search): comfortably above the price-and-edge floor of 0.2727 + 0.075 = 0.348,
  // so the fold below is the cap refusing the call, not the bar.
  const flop = playerView(capThreeBetHole("8c 8d", "2c 7d 9h", "x", "b3600"), 1);
  const flopMe = flop.seats[flop.seat] as PublicSeat;
  expect(flopMe.handCommitted + (flop.legal.call!.to - flopMe.streetCommitted)).toBeGreaterThan(0.4 * 15_000);
  expect(3600 / (flop.pot + 3600)).toBeGreaterThan(0.15);
  expect(grade(flop, {})).toBeCloseTo(0.799, 3);
  expect(decide(RIVER_PROFILE, flop, seededRng(7)).action).toEqual({ type: "fold" });

  const turn = playerView(capThreeBetHole("8c 8d", "2c 7d 9h Ks", "x", "x", "x", "b3600"), 1);
  const turnMe = turn.seats[turn.seat] as PublicSeat;
  expect(turnMe.handCommitted + (turn.legal.call!.to - turnMe.streetCommitted)).toBeGreaterThan(0.4 * 15_000);
  expect(grade(turn, {})).toBeCloseTo(0.639, 3);
  expect(decide(RIVER_PROFILE, turn, seededRng(7)).action).toEqual({ type: "call" });

  const river = playerView(capThreeBetHole("8c 8d", "2c 7d 9h Ks 4d", "x", "x", "x", "x", "x", "b3600"), 1);
  const riverMe = river.seats[river.seat] as PublicSeat;
  expect(riverMe.handCommitted + (river.legal.call!.to - riverMe.streetCommitted)).toBeGreaterThan(0.4 * 15_000);
  expect(grade(river, {})).toBeCloseTo(0.616, 3);
  expect(decide(RIVER_PROFILE, river, seededRng(7)).action).toEqual({ type: "call" });
});

test("the cap still refuses a river bet the bot initiates", () => {
  // Checked to on the river with the same deep three-bet pot: two thirds of the 6,000 pot is 4,000,
  // and 3,000 already in plus 4,000 more is 7,000, past the 6,000 cap. Aggression 1 forces the attempt;
  // `breaksStackCap` still gates the bot's own bets and raises, so the size is refused exactly as it
  // was before the change and the bot checks instead, whatever the roll of `aggression` would have bet.
  const v = playerView(capThreeBet("2c 7d 9h Ks 4d", "x", "x", "x", "x"), 1);
  const me = v.seats[v.seat] as PublicSeat;
  expect(v.legal.bet).toEqual({ min: 100, max: 12_000 });
  expect(me.handCommitted + Math.round((v.pot * 2) / 3)).toBeGreaterThan(0.4 * 15_000);
  expect(grade(v, {})).toBeCloseTo(0.796, 3);
  expect(decide({ ...RIVER_PROFILE, aggression: 1 }, v, seededRng(7)).action).toEqual({ type: "check" });
});

/**
 * A deep stack (15,000, 150 big blinds) mostly committed before the turn: seat 0 folds preflop, seat
 * 1 (the hero) raises to 13,000 and seat 2 calls, a fixture rather than a realistic line, leaving
 * 2,000 behind each and a 26,000 pot. Both check the named street, where seat 2 shoves the last 2,000:
 * the call is the rest of the hero's stack (commit = 1) at a price of 2,000 / (28,000 + 2,000) = 1/15,
 * as good as a call gets. Pocket eights, an underpair to the flop's nine, grade 0.799 on the flop and
 * 0.639 on the turn (found by search): strong, not the nuts.
 */
const deepStackFlop = (hole: string) =>
  play(start([15_000, 15_000, 15_000], ["5s 2s", hole, "Jc Td"], "2c 7d 9h", 0), "f", "r13000", "c", "x", "b2000");
const deepStackTurn = (hole: string) =>
  play(start([15_000, 15_000, 15_000], ["5s 2s", hole, "Jc Td"], "2c 7d 9h Ks", 0), "f", "r13000", "c", "x", "x", "x", "b2000");

test("a turn call for the rest of a deep stack at a good price is a call, and the same spot on the flop is still refused", () => {
  const turn = playerView(deepStackTurn("8h 8d"), 1);
  const turnMe = turn.seats[turn.seat] as PublicSeat;
  expect(turn.legal.call?.to).toBe(2_000);
  expect(2_000 / (effectiveStack(turn, turnMe) - turnMe.handCommitted)).toBeCloseTo(1, 6); // the rest of the stack
  expect(2_000 / (turn.pot + 2_000)).toBeCloseTo(1 / 15, 6);
  expect(grade(turn, {})).toBeCloseTo(0.639, 3);
  // bar = price + EDGE * (1 - looseness) = 1/15 + 0.075 = 0.1417, no commitment term from the turn on
  expect(decide(RIVER_PROFILE, turn, seededRng(7)).action).toEqual({ type: "call" });

  const flop = playerView(deepStackFlop("8h 8d"), 1);
  expect(flop.legal.call?.to).toBe(2_000);
  expect(grade(flop, {})).toBeCloseTo(0.799, 3);
  // bar = price + EDGE * (1 - looseness) + COMMIT_WEIGHT * commit = 1/15 + 0.075 + 1.15 * 1 = 1.29,
  // capped at BAR_CAP 0.95, which the hand fails: the term (not the cap, already crossed at 13,000
  // committed against a 6,000 cap) refuses the same call one street earlier.
  expect(decide(RIVER_PROFILE, flop, seededRng(7)).action).toEqual({ type: "fold" });
});

test("every decision is legal, sized in whole cents, and respects the stack cap", () => {
  const rng = seededRng(3);
  const profiles = [
    ...CAST,
    validateProfile({ id: "rock", looseness: 0, aggression: 0, bluff: 0, stickiness: 0, pace: 0, position: 0, tilt: 0, attentiveness: 0, whim: 0 }),
    validateProfile({ id: "maniac", looseness: 1, aggression: 1, bluff: 1, stickiness: 1, pace: 1, position: 0, tilt: 0, attentiveness: 0, whim: 0 }),
    validateProfile({ id: "seat-aware", looseness: 0.5, aggression: 0.5, bluff: 0.5, stickiness: 0.5, pace: 0, position: 1, tilt: 0, attentiveness: 0, whim: 0 }),
    inMood(yuki, { tilt: 1, gear: 0 }),
  ];
  for (const profile of profiles) {
    for (const stacks of [
      [1000, 700, 300, 1000],
      [15_000, 15_000, 15_000, 15_000],
      [15_000, 15_000, 2_500, 40_000],
      // one very short seat, so the effective bound is the binding one for the three deep seats
      [40_000, 1_500, 15_000, 15_000],
    ]) {
      for (let seed = 0; seed < 20; seed++) {
        let s = start(stacks, ["Ah Kh", "Qc Qd", "7s 2c", "9c 9d"], "", seed % stacks.length);
        while (s.street !== "complete") {
          const v = playerView(s, s.toAct);
          const d = decide(profile, v, rng);
          expect(isLegal(v.legal, d.action)).toBe(true);
          expect(d.thinkMs).toBeGreaterThan(0);
          expect(Number.isInteger(d.thinkMs)).toBe(true);
          const me = v.seats[v.seat]!;

          if (d.action.type === "bet" || d.action.type === "raise") {
            const range = (d.action.type === "bet" ? v.legal.bet : v.legal.raise) as { min: number; max: number };
            expect(Number.isInteger(d.action.to)).toBe(true);
            const snapped = d.action.to % (v.bigBlind / 2) === 0;
            expect(snapped || d.action.to === range.min || d.action.to === range.max).toBe(true);
          }
          // the cap oracle, from the fixture rather than from the brain: the stacks this loop dealt,
          // the acting seat's bounded by the biggest one still in the hand
          const live = v.seats.filter((x) => x.index !== v.seat && x.status !== "folded");
          expect(live.length).toBeGreaterThan(0);
          const dealt = (i: number) => stacks[i] as number;
          const starting = Math.min(dealt(v.seat), Math.max(...live.map((x) => dealt(x.index))));
          const cap = 0.4 * starting;
          const owed = v.legal.call ? v.legal.call.to - me.streetCommitted : 0;
          const price = owed > 0 ? owed / (v.pot + owed) : 0;
          // The escapes have hand-authored spots above; what the loop pins is that nothing else
          // crosses the cap. The exempt strengths are literals here, not read from the brain:
          // 0.65 preflop and 0.92 postflop, the values section D names.
          const exempt = grade(v) >= (v.board.length === 0 ? 0.65 : 0.92);
          // rule 4: preflop, facing a 3-bet or more, the cap does not apply (section C)
          const reraised = v.board.length === 0 && owed > 0 && v.bets.reduce((t, n) => t + n, 0) >= 2;
          const outsideTheRule =
            reraised ||
            starting < 20 * v.bigBlind ||
            me.handCommitted >= cap ||
            (d.action.type === "call" && (price <= 0.15 || v.board.length >= 4));
          if (!exempt && !outsideTheRule) {
            const to =
              d.action.type === "call" ? v.legal.call!.to
              : d.action.type === "bet" || d.action.type === "raise" ? d.action.to
              : me.streetCommitted;
            expect(me.handCommitted + (to - me.streetCommitted)).toBeLessThanOrEqual(cap);
          }
          s = apply(s, d.action, d.thinkMs);
        }
      }
    }
  }
});

test("the random driver covers every action type over many draws", () => {
  const s = play(start([1000, 1000, 1000], holes), "r300");
  const v = playerView(s, s.toAct);
  const rng = seededRng(9);
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const a = randomAction(v.legal, rng);
    expect(isLegal(v.legal, a)).toBe(true);
    seen.add(a.type === "raise" ? `raise${a.to === 500 ? "-min" : a.to === 1000 ? "-max" : "-mid"}` : a.type);
  }
  expect([...seen].sort()).toEqual(["call", "fold", "raise-max", "raise-mid", "raise-min"]);
});

const SIX = ["Ah Kh", "Qc Jd", "9s 9h", "7c 2d", "5h 4h", "Ts Td"];

/** Six handed, button on seat 0, so the blinds are seats 1 and 2 and seat 3 acts first. */
const sixHanded = (stacks: number[] = new Array(6).fill(15_000)) => start(stacks, SIX, "8c 6d 2s", 0);

test("behind counts the opponents left to act, and counts nothing once a raise is faced", () => {
  const at = (state: HandState, seat: number) => behind(playerView(state, seat));

  const dealt = sixHanded();
  expect(dealt.toAct).toBe(3);
  expect(at(dealt, 3)).toBe(5);

  const limped = play(dealt, "c", "c", "c", "c", "c");
  expect(limped.toAct).toBe(2);
  expect(at(limped, 2)).toBe(0); // the big blind closes the action

  const flop = play(limped, "x");
  expect(at(flop, 1)).toBe(5);
  expect(at(play(flop, "x", "x", "x", "x", "x"), 0)).toBe(0); // the button closes it postflop
  // seat 3 postflop, between the first to act (seat 1) and the button: clockwise after seat 3, up
  // to and including the last to act (the button, seat 0), sit seats 4, 5 and 0, all three active
  expect(at(play(flop, "x", "x"), 3)).toBe(3);
  expect(at(play(flop, "b100"), 2)).toBe(0); // a bet is faced postflop: the seat says nothing

  expect(at(play(dealt, "r300"), 4)).toBe(0); // a raise is faced: the seat says nothing

  const folded = play(dealt, "f", "f", "c", "c", "c", "x");
  expect(at(folded, 1)).toBe(3); // seats 3 and 4 folded

  const short = play(sixHanded([15_000, 15_000, 15_000, 15_000, 15_000, 100]), "c", "c", "c", "c", "c", "x");
  expect(short.seats[5]?.status).toBe("allIn");
  expect(at(short, 1)).toBe(4);
});

test("position folds a hand from the first seat that the same bot with no shift plays", () => {
  // Doyle's own position is 0.1 since the ladder retune, so the contrast is his knobs at the full shift against none
  const [, member] = CAST as [CastMember, CastMember];
  // whim zeroed: this spot is about the position knob, not the new noise around the line.
  const doyle = { ...member, position: 1, whim: 0 };
  const flat = { ...member, position: 0, whim: 0 };
  const kjo = ["Kh Jd", "Ah Ks", "9s 9h", "7c 2d", "5h 4h", "Ts Td"];
  const acts = (state: HandState, p: Profile) => decide(p, playerView(state, 0), seededRng(3)).action.type;

  // K-Jo is seven Chen points, the top of what Doyle opens; the full shift is worth one point
  const utg = start(new Array(6).fill(15_000), kjo, "", 3);
  expect(utg.toAct).toBe(0);
  expect(acts(utg, doyle)).toBe("fold");
  expect(acts(utg, flat)).not.toBe("fold");

  // sanity only, not a contrast: folded around in the small blind he still opens it, and so does flat
  const late = play(start(new Array(6).fill(15_000), kjo, "", 5), "f", "f", "f", "f");
  expect(late.toAct).toBe(0);
  expect(acts(late, doyle)).toBe("raise");
});

/**
 * Postflop the seat is on the value floor, not on the bar: checked to, the price and the commitment
 * are both 0, so the bar is inert at 0.15 * (1 - 0.5) = 0.075 and what decides a bet is the floor,
 * 0.6 - 0.15 * 0.5 = 0.525 plus the shift. Three handed, everyone limps and the flop is checked to
 * seat 0, so both opponents are live and neither has bet: their widths are 1 and the grade is the
 * same number in both spots. Pocket eights on K-9-4 beat 0.5375 of what two such hands hold.
 *
 * On the button seat 0 closes the action, `behind` is 0 and the floor is 0.525: the eights are over
 * it and bet. In the small blind three handed, seats 1 and 2 are still to act up to the button, so
 * `behind` is 2 and the shift is 0.05 * 1 * 2 / 2 = 0.05, putting the floor at 0.575: the same hand
 * is under it and checks. Before the floor took the shift the term was inert on both, and a bot in
 * position bet no more than one out of it.
 */
test("position reaches the postflop bet: a hand between the two floors bets last to act and checks first", () => {
  const seatAware = validateProfile({ id: "seat-aware", looseness: 0.5, aggression: 1, bluff: 0, stickiness: 0.5, pace: 0, position: 1, tilt: 0, attentiveness: 0, whim: 0 });
  const eights = ["8s 8d", "Ah Kh", "Qc Jd"];
  const acts = (state: HandState) => decide(seatAware, playerView(state, 0), seededRng(3)).action.type;

  // button on seat 0: seats 1 and 2 check the flop to it
  const inPosition = play(start([15_000, 15_000, 15_000], eights, "Kd 9s 4c", 0), "c", "c", "x", "x", "x");
  // button on seat 2: seat 0 is the small blind and opens the flop
  const outOfPosition = play(start([15_000, 15_000, 15_000], eights, "Kd 9s 4c", 2), "c", "c", "x");

  expect(inPosition.toAct).toBe(0);
  expect(outOfPosition.toAct).toBe(0);
  expect(inPosition.currentBet).toBe(0);
  expect(outOfPosition.currentBet).toBe(0);
  expect(behind(playerView(inPosition, 0))).toBe(0);
  expect(behind(playerView(outOfPosition, 0))).toBe(2);
  expect(grade(playerView(inPosition, 0))).toBeCloseTo(0.5375, 4);
  expect(grade(playerView(outOfPosition, 0))).toBeCloseTo(0.5375, 4);

  expect(acts(inPosition)).toBe("bet");
  expect(acts(outOfPosition)).toBe("check");
  // and it is the seat doing it: the same bot that never looks at the seat bets from both
  const flat = { ...seatAware, position: 0 };
  expect(decide(flat, playerView(outOfPosition, 0), seededRng(3)).action.type).toBe("bet");
});

const moody = (tilt: number) =>
  validateProfile({ id: `tilt-${tilt}`, looseness: 0.5, aggression: 0.5, bluff: 0, stickiness: 0.5, pace: 0.5, position: 0, tilt, attentiveness: 0, whim: 0 });

/**
 * Three handed, blinds 50/100. Seat 0 opens, seat 2 re-raises and seat 0 folds: seat 0 is out exactly
 * 25 big blinds in `bigLoss` and one big blind short of it in `smallLoss`, seat 1 is out its small
 * blind in both, and seat 2 wins.
 */
const bigLoss = play(start([15_000, 9_000, 22_000], holes), "r2500", "f", "r6000", "f");
const smallLoss = play(start([15_000, 9_000, 22_000], holes), "r2400", "f", "r6000", "f");

/** Every moody() profile is whim 0, so this never draws a gear: what rng afterHand is handed does not matter. */
const noGear = seededRng(1);
const cold = (tilt: number): Mood => ({ tilt, gear: 0 });

test("a loss short of the threshold counts a mood down, and a big one restarts it", () => {
  const all = [moody(1), moody(1), moody(1)];
  expect(stacks(bigLoss)).toEqual([12_500, 8_950, 24_550]);
  expect(stacks(smallLoss)[0]).toBe(12_600);

  expect(afterHand(all, [COLD, COLD, COLD], smallLoss, noGear)).toEqual([COLD, COLD, COLD]);
  expect(afterHand(all, [cold(2), cold(3), cold(1)], smallLoss, noGear)).toEqual([cold(1), cold(2), COLD]);
  // 25 big blinds exactly is the threshold, and only the seat that lost them is hot
  expect(afterHand(all, [COLD, COLD, COLD], bigLoss, noGear)).toEqual([cold(6), COLD, COLD]);
  // a second big loss while hot restarts the count instead of adding to it
  expect(afterHand([moody(0.5), moody(1), moody(1)], [cold(1), COLD, COLD], bigLoss, noGear)).toEqual([cold(3), COLD, COLD]);
});

test("the threshold is in big blinds: 48 blinds of 100 tilts, 24 blinds of 200 does not", () => {
  const all = [moody(1), moody(1), moody(1)];
  const at100 = play(start([15_000, 9_000, 22_000], holes), "r4800", "f", "r12000", "f");
  const at200 = play(start([15_000, 9_000, 22_000], holes, "", 0, 100, 200), "r4800", "f", "r12000", "f");
  expect(stacks(at100)[0]).toBe(10_200);
  expect(stacks(at200)[0]).toBe(10_200);
  expect(afterHand(all, [COLD, COLD, COLD], at100, noGear)[0]).toEqual(cold(6));
  expect(afterHand(all, [COLD, COLD, COLD], at200, noGear)[0]).toEqual(COLD);
});

test("the tilt knob buys the hands of tilt a big loss is worth", () => {
  for (const [tilt, hands] of [[1, 6], [0.6, 4], [0.5, 3], [0.4, 2], [0.3, 2], [0.1, 1], [0, 0]] as const) {
    expect(afterHand([moody(tilt), moody(1), moody(1)], [COLD, COLD, COLD], bigLoss, noGear)[0]).toEqual(cold(hands));
  }
});

test("a winner is never on tilt, and a seat with no profile never tilts at all", () => {
  const all = [moody(1), moody(1), moody(1)];
  expect(afterHand(all, [COLD, COLD, COLD], bigLoss, noGear)[2]).toEqual(COLD);
  expect(afterHand(all, [COLD, COLD, cold(5)], bigLoss, noGear)[2]).toEqual(cold(4));
  // the hero sits in seat 0 with no profile, so the biggest loss at the table leaves him cold
  expect(afterHand([undefined, moody(1), moody(1)], [COLD, COLD, COLD], bigLoss, noGear)[0]).toEqual(COLD);
});

/** Always draws under any whim: for the gear-entry tests, where the rng must say yes. */
const alwaysDraws: Rng = { next: () => 0, int: () => 0 };
/** Never draws: the complement, for asserting a gear does not start. */
const neverDraws: Rng = { next: () => 1, int: () => 0 };

test("a cold seat with whim starts a gear at whim * GEAR, direction drawn at random, length TILT_HANDS", () => {
  const whimmy = validateProfile({ id: "whimmy", looseness: 0.5, aggression: 0.5, bluff: 0, stickiness: 0.5, pace: 0.5, position: 0, tilt: 0, attentiveness: 0, whim: 0.2 });
  const next = afterHand([whimmy], [COLD], smallLoss, alwaysDraws);
  expect(next[0]).toEqual({ tilt: 0, gear: TILT_HANDS });
  expect(afterHand([whimmy], [COLD], smallLoss, neverDraws)[0]).toEqual(COLD);
});

test("a running tilt or gear is not eligible to start a new gear, whatever whim draws", () => {
  const whimmy = validateProfile({ id: "whimmy", looseness: 0.5, aggression: 0.5, bluff: 0, stickiness: 0.5, pace: 0.5, position: 0, tilt: 0, attentiveness: 0, whim: 1 });
  expect(afterHand([whimmy], [cold(3)], smallLoss, alwaysDraws)[0]).toEqual(cold(2));
  expect(afterHand([whimmy], [{ tilt: 0, gear: 3 }], smallLoss, alwaysDraws)[0]).toEqual({ tilt: 0, gear: 2 });
  expect(afterHand([whimmy], [{ tilt: 0, gear: -3 }], smallLoss, alwaysDraws)[0]).toEqual({ tilt: 0, gear: -2 });
});

test("tilt overrides a running gear, which keeps counting down underneath and resumes when tilt ends", () => {
  const half = moody(0.5); // 3 hands of tilt per TILT_HANDS * 0.5
  const onTiltAndGear = afterHand([half], [{ tilt: 0, gear: 4 }], bigLoss, noGear);
  expect(onTiltAndGear[0]).toEqual({ tilt: 3, gear: 3 });
  expect(inMood(half, onTiltAndGear[0] as Mood).looseness).toBeCloseTo(half.looseness + TILT_SHIFT * half.tilt, 10);
});

test("inMood is the profile itself when cold, and looser, angrier and faster on tilt", () => {
  expect(inMood(mel, COLD)).toBe(mel);

  // tilt 1: both knobs up 0.25 and clamped at one, pace down half of that
  const hot = inMood(yuki, { tilt: 1, gear: 0 });
  expect(hot.looseness).toBe(1); // 0.95 + 0.25, clamped
  expect(hot.aggression).toBeCloseTo(yuki.aggression + 0.25, 10);
  expect(inMood({ ...yuki, aggression: 0.9 }, { tilt: 1, gear: 0 }).aggression).toBe(1);
  expect(hot.pace).toBeCloseTo(0.075, 10);

  // tilt 0.5: up 0.125, pace down 0.0625, and the knobs tilt does not touch are untouched
  const half = inMood(moody(0.5), { tilt: 3, gear: 0 });
  expect(half.looseness).toBeCloseTo(0.625, 10);
  expect(half.aggression).toBeCloseTo(0.625, 10);
  expect(half.pace).toBeCloseTo(0.4375, 10);
  expect(half.bluff).toBe(0);
  expect(half.stickiness).toBe(0.5);
  expect(half.position).toBe(0);
});

test("in a gear the same three knobs move by GEAR_SHIFT: loose up, tight down, pace the other way by half", () => {
  const base = moody(0);
  const loose = inMood(base, { tilt: 0, gear: 4 });
  expect(loose.looseness).toBeCloseTo(base.looseness + GEAR_SHIFT, 10);
  expect(loose.aggression).toBeCloseTo(base.aggression + GEAR_SHIFT, 10);
  expect(loose.pace).toBeCloseTo(base.pace - GEAR_SHIFT / 2, 10);

  const tight = inMood(base, { tilt: 0, gear: -4 });
  expect(tight.looseness).toBeCloseTo(base.looseness - GEAR_SHIFT, 10);
  expect(tight.aggression).toBeCloseTo(base.aggression - GEAR_SHIFT, 10);
  expect(tight.pace).toBeCloseTo(base.pace + GEAR_SHIFT / 2, 10);
});

test("a hot profile is still a valid profile at the edges of every knob, on tilt and in a gear", () => {
  for (const looseness of [0, 0.5, 1]) {
    for (const aggression of [0, 0.5, 1]) {
      for (const pace of [0, 0.5, 1]) {
        for (const tilt of [0, 0.5, 1]) {
          const p = validateProfile({ id: "grid", looseness, aggression, bluff: 0.5, stickiness: 0.5, pace, position: 0.5, tilt, attentiveness: 0, whim: 0 });
          expect(validateProfile(inMood(p, { tilt: 1, gear: 0 }))).toEqual(inMood(p, { tilt: 1, gear: 0 }));
          expect(validateProfile(inMood(p, { tilt: 0, gear: 4 }))).toEqual(inMood(p, { tilt: 0, gear: 4 }));
          expect(validateProfile(inMood(p, { tilt: 0, gear: -4 }))).toEqual(inMood(p, { tilt: 0, gear: -4 }));
        }
      }
    }
  }
});

test("a hot Mel plays a hand the cold Mel folds", () => {
  // Six handed with the button on seat 5, so Mel is the small blind and four limpers are in. Position
  // is zeroed: the seat is not the point here, and Mel's shift from it is worth more than her tilt.
  const cold = { ...mel, position: 0 };
  const kjo = ["Kh Jd", "Ah Ks", "9s 9h", "7c 2d", "5h 4h", "Ts Td"];
  const limped = play(start(new Array(6).fill(15_000), kjo, "", 5), "c", "c", "c", "c");
  expect(limped.toAct).toBe(0);

  // K-Jo is seven Chen points, strength 0.3503. Cold Mel's bar here is 0.3842 and hot it is 0.3422:
  // her looseness goes 0.1 -> 0.25, worth 0.042 of bar, and 50 into a pot of 550 is the cheapest
  // price a fold is ever offered at.
  const acts = (p: Profile) => decide(p, playerView(limped, 0), seededRng(3)).action.type;
  expect(acts(cold)).toBe("fold");
  expect(acts(inMood(cold, { tilt: 1, gear: 0 }))).toBe("call");
});

// --- The whim: decide.ts's four plays (docs/bots-design.md section C). A scripted rng, so the exact draw
// that gates a play is under the test's control; see decide.ts for the draw order each spot relies on. ---

/** Returns each value in order, then repeats the last one. */
function sequence(values: number[]): Rng {
  let i = 0;
  const next = () => values[Math.min(i++, values.length - 1)] as number;
  return { next, int: (n: number) => Math.floor(next() * n) };
}

test("play 1, the soft line: a decision within MARGINAL of the bar flips when the draw is below whim, not above", () => {
  // Ace high on a king-high flop facing a pot-sized bet is 0.333 to be best; at looseness and
  // stickiness 0.5 the bar is 0.376 (see "the postflop bar is the price" above), 0.043 below it, inside
  // MARGINAL (0.08): a fold today. The first two rng draws are thinkMs's own (the base jitter and,
  // since the spot is marginal, the tank; both unconditional on whim), the third is play 1's roll on the bar band.
  const dear = heads("Ah 4d", "b650");
  const soft = validateProfile({ id: "soft", looseness: 0.5, aggression: 0, bluff: 0, stickiness: 0.5, pace: 0, position: 0, tilt: 0, attentiveness: 0, whim: 0.3 });
  expect(decide(soft, dear, sequence([0.9, 0.1])).action.type).toBe("call"); // 0.1 < whim 0.3: flips
  expect(decide(soft, dear, sequence([0.9, 0.9])).action.type).toBe("fold"); // 0.9 >= whim 0.3: does not
});

test("play 1 never flips a clear fold, whatever whim draws", () => {
  // 3-4 offsuit on the same board and bet is strength 0, nowhere near the 0.376 bar: outside MARGINAL,
  // so play 1's own gate never even reaches the rng, whatever it would have drawn.
  const clear = heads("3h 4s", "b650");
  const reckless = validateProfile({ id: "reckless", looseness: 0.5, aggression: 0, bluff: 0, stickiness: 0.5, pace: 0, position: 0, tilt: 0, attentiveness: 0, whim: 1 });
  expect(decide(reckless, clear, sequence([0, 0, 0])).action.type).toBe("fold");
});

test("play 2, the bluff-raise: fires under its gates at whim * bluff * bluffScaleOf, and a cap refusal stays a fold", () => {
  // Heads up on the flop (one live opponent, canBluff's own gate), 3-4 offsuit is strength 0 and well
  // below the bar: a fold today. thinkMs's own draw is not marginal here (draw 1), so the next draw is
  // play 2's own roll; attentiveness 0 keeps bluffScaleOf at 1, so the threshold is whim * bluff.
  const clear = heads("3h 4s", "b650");
  const bluffer = validateProfile({ id: "bluffer", looseness: 0.5, aggression: 0, bluff: 0.8, stickiness: 0.5, pace: 0, position: 0, tilt: 0, attentiveness: 0, whim: 0.5 });
  expect(decide(bluffer, clear, sequence([0.9, 0.1])).action.type).toBe("raise"); // 0.1 < 0.5 * 0.8 = 0.4
  expect(decide(bluffer, clear, sequence([0.9, 0.5])).action.type).toBe("fold"); // 0.5 >= 0.4: stays a fold
  expect(decide({ ...bluffer, whim: 0 }, clear, sequence([0, 0])).action.type).toBe("fold"); // whim 0 never fires

  // Same hand, a shallower stack (capped()'s spot): the raise target crosses the stack cap, so the
  // block's own breaksStackCap check refuses it and the decision falls through to the fold it would
  // have been anyway, not to the call or check the cap-refusal path takes elsewhere.
  const shallowCapped = capped("3h 4s", 15_000, "r5000", "b2500");
  const view = playerView(shallowCapped, 0);
  expect(decide(bluffer, view, sequence([0.9, 0.1])).action.type).toBe("fold");
});

test("play 3, the whim open: fires only unopened, within 2 * MARGINAL of the bar, and not under 20 big blinds or from a free check", () => {
  // K-Jo (seven Chen points, strength 0.3503) UTG, six-handed, unopened. At looseness 0.03 the bar
  // sits 0.087 above the hand, outside MARGINAL (so play 1 never touches this spot) but inside
  // 2 * MARGINAL (0.16): a fold today. thinkMs is not marginal here either, so the second draw is
  // play 3's own roll, at whim * looseness.
  const kjoHoles = ["Kh Jd", "Ah Ks", "9s 9h", "7c 2d", "5h 4h", "Ts Td"];
  const opener = validateProfile({ id: "opener", looseness: 0.03, aggression: 0, bluff: 0, stickiness: 0.5, pace: 0, position: 0, tilt: 0, attentiveness: 0, whim: 0.5 });
  const utg = playerView(start(new Array(6).fill(15_000), kjoHoles, "", 3), 0);
  expect(decide(opener, utg, sequence([0.9, 0.01])).action.type).toBe("raise"); // 0.01 < 0.5 * 0.03 = 0.015
  expect(decide(opener, utg, sequence([0.9, 0.9])).action.type).toBe("fold");
  expect(decide({ ...opener, whim: 0 }, utg, sequence([0, 0])).action.type).toBe("fold");

  // The same hand, 15 big blinds effective: under DEEP_STACK_BB (20), where an open is a short stack's
  // shove and not a quirk, so the gate refuses it however the rng draws.
  const shallow = playerView(start(new Array(6).fill(1_500), kjoHoles, "", 3), 0);
  expect(decide(opener, shallow, sequence([0.9, 0.01])).action.type).toBe("fold");

  // The same hand from the big blind with everyone else folded or limped to it: checking is free, so
  // play 3 does not turn that check into a raise.
  const bbFree = playerView(play(start(new Array(6).fill(15_000), kjoHoles, "", 3), "f", "f", "f", "f", "c"), 5);
  expect(bbFree.legal.check).toBe(true);
  expect(decide(opener, bbFree, sequence([0.9, 0.01])).action.type).toBe("check");
});

test("every profile knob is validated", () => {
  expect([...PROFILE_KNOBS]).toEqual(["looseness", "aggression", "bluff", "stickiness", "pace", "position", "tilt", "attentiveness", "whim"]);
  const ok = { id: "b", looseness: 0.5, aggression: 0.5, bluff: 0.5, stickiness: 0.5, pace: 0.5, position: 0.5, tilt: 0.5, attentiveness: 0.5, whim: 0 };
  expect(validateProfile(ok)).toBe(ok);
  for (const knob of PROFILE_KNOBS) {
    expect(() => validateProfile({ ...ok, [knob]: 1.2 })).toThrow(knob);
    expect(() => validateProfile({ ...ok, [knob]: -0.1 })).toThrow(knob);
    expect(() => validateProfile({ ...ok, [knob]: NaN })).toThrow(knob);
  }
});

test("the cast is the five regulars, with ids that are persisted identity", () => {
  expect(CAST.map((m) => m.id)).toEqual(["bot-mel", "bot-doyle", "bot-rita", "bot-sam", "bot-yuki"]);
  expect(CAST.map((m) => m.name)).toEqual(["Mel", "Doyle", "Rita", "Sam", "Yuki"]);
  expect(CAST.every((m) => m.blurb.length > 0)).toBe(true);
  expect(CAST.map((m) => m.looseness)).toEqual([...CAST.map((m) => m.looseness)].sort((a, b) => a - b));
});

// --- The short-stack and short-handed preflop rules (docs/bots-design.md section C, "The shover"). ---

test("preflopEquity matches three published values within a tolerance, since the table is the oracle for everything else", () => {
  expect(preflopEquity(...(parseCards("Ah Ad") as [Card, Card]))).toBeCloseTo(0.85, 1);
  expect(preflopEquity(...(parseCards("7h 2d") as [Card, Card]))).toBeCloseTo(0.35, 1);
  expect(preflopEquity(...(parseCards("Ah Kh") as [Card, Card]))).toBeCloseTo(0.67, 1);
});

/** Heads up, button on seat 0 (small blind, first to act): seat 0 shoves the whole 10 big blind stack. */
const shoveHU = (hole: string) => play(start([1_000, 1_000], ["Ah Kh", hole]), "r1000");

test("rule 1: a 10 big blind heads-up call of a shove is priced by equity, not Chen", () => {
  // Seat 1 (the big blind) has posted 100 of its 1000 and owes 900 more, which is the whole of what is
  // left: the call closes the betting, so rule 1 fires. Pot before the call is 1000 (seat 0's shove) +
  // 100 (seat 1's blind) = 1100, price = 900 / (1100 + 900) = 0.45, and at looseness 0.5, stickiness
  // 0.5 the shove bar is 0.45 * (1 - 0.5 * 0.5) + 0.15 * (1 - 0.5) = 0.4125. Nine-seven offsuit is
  // 0.4656 (src/bots/preflop-equity.ts) and clears it; eight-three offsuit is 0.3764 and does not.
  const call = playerView(shoveHU("9c 7d"), 1);
  const fold = playerView(shoveHU("8c 3d"), 1);
  const me = call.seats[1] as PublicSeat;
  expect(effectiveStack(call, me)).toBeLessThan(20 * call.bigBlind);
  expect(call.legal.call?.to).toBe(1_000);
  expect(900 / (call.pot + 900)).toBeCloseTo(0.45, 6);
  expect(decide(priced(0.5, 0.5), call, seededRng(7)).action.type).toBe("call");
  expect(decide(priced(0.5, 0.5), fold, seededRng(7)).action.type).toBe("fold");
});

test("rule 1 does not reach a deep, six-handed decision: the same hand facing a normal raise is unchanged from today", () => {
  // Six seats dealt in (opponents = 5), so rule 2's shift is zero by construction, and 15,000 (150 big
  // blinds) is far past DEEP_STACK_BB: neither rule 1 nor rule 2 touches this decision, only the
  // untouched Chen bar answering a normal-sized raise (not a call that closes the betting). Nine-seven
  // offsuit is six Chen points, below the tighter three regulars' bar and above the two loosest, found
  // by running the brain rather than derived: the same array the deep, six-max ladder rooms already
  // pin elsewhere in this file.
  const holes = ["9c 7d", "Ah Kh", "Qc Qd", "Jh Td", "5h 4h", "8s 3d"];
  const s = play(start(new Array(6).fill(15_000), holes), "r300", "f", "f");
  expect(s.toAct).toBe(0);
  expect(everyone(s)).toEqual(["fold", "fold", "fold", "call", "call"]);
});

test("rule 2: a heads-up small blind opens a hand the six-handed bar folds", () => {
  // Doyle ("raises when he plays and plays only what he can raise") on A-2 offsuit: six-handed, folded
  // around to him in the small blind, opponents = 5 and rule 2's shift is zero, so the hand is under
  // his bar and he folds. Heads up, opponents = 1 and the shift is SHORT_HANDED * (5 - 1) / 4 =
  // SHORT_HANDED, which drops his bar enough that the same hand opens.
  const [, doyle] = CAST as [CastMember, CastMember];
  const sixHoles = ["Kh 9h", "2c Ad", "Qc Qd", "Jc Td", "5h 6h", "8s 2s"];
  const six = play(start(new Array(6).fill(15_000), sixHoles), "f", "f", "f", "f");
  expect(six.toAct).toBe(1);
  expect(decide({ ...doyle, position: 0 }, playerView(six, 1), seededRng(7)).action.type).toBe("fold");

  const hu = start([1_500, 1_500], ["2c Ad", "Kh 9h"]);
  expect(hu.toAct).toBe(0);
  expect(decide({ ...doyle, position: 0 }, playerView(hu, 0), seededRng(7)).action.type).toBe("raise");
});

test("rule 3: a 10 big blind preflop raise is all in, and a 30 big blind one is not", () => {
  const maniac = validateProfile({ id: "maniac", looseness: 1, aggression: 1, bluff: 0, stickiness: 1, pace: 0, position: 0, tilt: 0, attentiveness: 0, whim: 0 });
  const open = (bb: number) => {
    const stack = bb * 100;
    const s = start([stack, stack, stack], ["As Ad", "Kh Qh", "7s 2c"]);
    return decide(maniac, playerView(s, s.toAct), seededRng(7)).action;
  };
  // 10 big blinds is at or under PUSH_BB (12): the raise the aggression roll already chose is sized to
  // the legal max, the whole 1000 stack, rather than the normal 3x open.
  expect(open(10)).toEqual({ type: "raise", to: 1_000 });
  // 30 is past PUSH_BB: the same aces raise, sized as any deep open is, 3x the big blind.
  expect(open(30)).toEqual({ type: "raise", to: 300 });
});
