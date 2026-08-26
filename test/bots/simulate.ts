import { decide } from "../../src/bots/decide.ts";
import { afterHand, inMood, type Mood } from "../../src/bots/mood.ts";
import type { Profile } from "../../src/bots/profile.ts";
import { apply, startHand } from "../../src/reducer.ts";
import { seededRng } from "../../src/rng.ts";
import { playerView } from "../../src/view.ts";

/** The sixth seat, standing in for the hero so the table is full. Middle of the road on every knob. */
export const GUEST: Profile = {
  id: "sim-guest",
  looseness: 0.5,
  aggression: 0.5,
  bluff: 0.1,
  stickiness: 0.5,
  pace: 0.3,
  position: 0.5,
  tilt: 0.5,
};

export interface SeatStats {
  id: string;
  hands: number;
  /** Fractions of hands dealt. */
  vpip: number;
  pfr: number;
  preflopAllIn: number;
  showdown: number;
  /** Fraction of hands played on tilt. */
  tilted: number;
}

/**
 * Play `hands` seeded hands with `decide` driving every seat, stacks reset each hand so the numbers
 * describe the profiles and not who happened to run good. Two rng streams: one deals, one decides,
 * so a change to how often the bots act does not reshuffle the cards they are dealt. The tuning
 * tool: read the absolute numbers, assert only the orderings.
 */
export function simulate(profiles: readonly Profile[], hands: number, seed: number, stack = 15_000): SeatStats[] {
  const deal = seededRng(seed);
  const brain = seededRng(seed + 0x9e3779b9);
  const n = profiles.length;
  const count = { vpip: new Array(n).fill(0), pfr: new Array(n).fill(0), allIn: new Array(n).fill(0), showdown: new Array(n).fill(0), tilted: new Array(n).fill(0) };
  let moods: Mood[] = new Array<Mood>(n).fill(0);

  for (let h = 0; h < hands; h++) {
    const hot = profiles.map((p, i) => inMood(p, moods[i] ?? 0));
    const voluntary = new Array(n).fill(false);
    const raised = new Array(n).fill(false);
    const allIn = new Array(n).fill(false);
    let s = startHand(
      { smallBlind: 50, bigBlind: 100, button: h % n, seats: profiles.map((p) => ({ playerId: p.id, stack })) },
      deal,
    );

    while (s.street !== "complete") {
      const preflop = s.street === "preflop";
      const seat = s.toAct;
      const d = decide(hot[seat] as Profile, playerView(s, seat), brain);
      if (preflop && d.action.type !== "fold" && d.action.type !== "check") {
        voluntary[seat] = true;
        if (d.action.type !== "call") raised[seat] = true;
      }
      s = apply(s, d.action, d.thinkMs);
      if (preflop && s.seats[seat]?.status === "allIn") allIn[seat] = true;
    }

    moods = afterHand(profiles, moods, s);

    const shown = s.events.flatMap((e) => (e.type === "showdown" ? e.hands.map((x) => x.seat) : []));
    for (let i = 0; i < n; i++) {
      if (voluntary[i]) count.vpip[i]++;
      if (raised[i]) count.pfr[i]++;
      if (allIn[i]) count.allIn[i]++;
      if (shown.includes(i)) count.showdown[i]++;
      // inMood hands back the profile itself when the mood is cold, so this is "played this hand hot"
      if (hot[i] !== profiles[i]) count.tilted[i]++;
    }
  }

  return profiles.map((p, i) => ({
    id: p.id,
    hands,
    vpip: count.vpip[i] / hands,
    pfr: count.pfr[i] / hands,
    preflopAllIn: count.allIn[i] / hands,
    showdown: count.showdown[i] / hands,
    tilted: count.tilted[i] / hands,
  }));
}
