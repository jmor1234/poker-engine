// Plays whole sit-and-go tournaments through the table layer itself (join, startNextHand, finishHand,
// over), one hero at a time against a table's own cast, and prints how the hero fares. Unlike
// ladder-study and the other bot studies, which drive the reducer directly, this one is the acceptance
// check for docs/tournament-design.md's "The study": it exercises the tournament rules (rising blinds,
// no refill, bust removal, the end) exactly as a real sitting would.
//   node --experimental-strip-types scripts/sng-study.ts [tournaments] [table ...]
import { CAST, seatedAt } from "../src/bots/cast.ts";
import { decide } from "../src/bots/decide.ts";
import { afterHand, COLD, inMood, type Mood } from "../src/bots/mood.ts";
import type { Profile } from "../src/bots/profile.ts";
import { observe, type Reads } from "../src/bots/reads.ts";
import { LEVELS, TOURNAMENTS, type TableConfig } from "../src/ladder.ts";
import { apply } from "../src/reducer.ts";
import { hashOf, seededRng } from "../src/rng.ts";
import type { Action, HandState, PlayerView } from "../src/types.ts";
import { playerView } from "../src/view.ts";
import { HERO_SEAT, finishHand, join, over, placement, startNextHand, type Session } from "../src/table.ts";
import { PATTERN_PROFILE, PRESSURE, RIVER } from "../test/bots/patterns.ts";
import type { Script } from "../test/bots/simulate.ts";

const tournaments = Number(process.argv[2] ?? 200);
const tableIds = process.argv.slice(3);
const tables = tableIds.length > 0 ? tableIds.map((id) => byId(id)) : [...TOURNAMENTS];

if (!positive(tournaments)) {
  console.error("node --experimental-strip-types scripts/sng-study.ts [tournaments] [table ...]");
  process.exit(1);
}

function positive(n: number): boolean {
  return Number.isFinite(n) && n > 0;
}

function byId(id: string): TableConfig {
  const table = TOURNAMENTS.find((t) => t.id === id);
  if (!table) throw new Error(`no tournament table ${id}`);
  return table;
}

/** A cap on hands for one tournament. Hit only as a finding: the bots stalling out instead of busting. */
const HAND_CAP = 400;

/** Profile heroes borrow ladder-study's three; the scripted heroes are the ones cheap to wire here. */
interface Hero {
  label: string;
  profile: Profile;
  script?: Script;
}

function knobsOf(id: string, profiles: Profile[]): Profile {
  const found = profiles.find((p) => p.id === id);
  if (!found) throw new Error(`no cast profile ${id}`);
  const { looseness, aggression, bluff, stickiness, pace, position, tilt } = found;
  return { id: "hero", looseness, aggression, bluff, stickiness, pace, position, tilt, attentiveness: 0, whim: 0 };
}

// bot-sam and bot-yuki live in the kitchen cast; borrowing their knobs for the station and maniac
// heroes does not depend on which table is under study, so their profiles are pulled once, up front.
const HEROES: Hero[] = [
  { label: "solid", profile: { id: "hero", looseness: 0.4, aggression: 0.7, bluff: 0.1, stickiness: 0.2, pace: 0, position: 1, tilt: 0, attentiveness: 0, whim: 0 } },
  { label: "station", profile: knobsOf("bot-sam", [...CAST]) },
  { label: "maniac", profile: knobsOf("bot-yuki", [...CAST]) },
  { label: "pressure", profile: PATTERN_PROFILE, script: PRESSURE },
  { label: "river", profile: PATTERN_PROFILE, script: RIVER },
];

interface TournamentResult {
  won: boolean;
  placement: number;
  hands: number;
  neverVoluntaryAllIn: boolean;
  stuck: boolean;
  endLevel: number;
}

/** One tournament, played to `over` or the hand cap. */
function runTournament(table: TableConfig, hero: Hero, seed: number): TournamentResult {
  const sng = table.sng;
  if (!sng) throw new Error(`${table.id} is not a tournament table`);
  const sessionId = `sng-${seed}`;
  const cast = seatedAt(sng.castOf, sessionId);
  const botIds = cast.map((c) => c.id);
  const heroId = "hero";

  const move = join(table, sessionId, heroId, botIds, sng.buyIn, sng.buyIn);
  let session: Session = move.session;

  const profileById = new Map<string, Profile>([[heroId, hero.profile], ...cast.map((c): [string, Profile] => [c.id, c])]);
  const moodByPlayer = new Map<string, Mood>([...profileById.keys()].map((id) => [id, COLD]));
  let reads: Reads = {};
  const brain = seededRng(hashOf(`${sessionId}-brain`));

  let neverVoluntaryAllIn = true;
  let stuck = false;

  while (!over(session)) {
    if (session.handsPlayed >= HAND_CAP) {
      stuck = true;
      break;
    }
    const dealSeed = hashOf(`${sessionId}#${session.handsPlayed}`);
    let state: HandState = startNextHand(session, dealSeed);

    const seatIds = session.seats.map((s) => s.playerId);
    const seatProfiles = seatIds.map((id) => profileById.get(id) as Profile);
    const seatMoods = seatIds.map((id) => moodByPlayer.get(id) ?? COLD);
    const hot = seatProfiles.map((p, i) => inMood(p, seatMoods[i] as Mood));

    while (state.street !== "complete") {
      const seat = state.toAct;
      const view: PlayerView = playerView(state, seat);
      const isHeroTurn = seatIds[seat] === heroId;
      const action: Action = isHeroTurn && hero.script ? hero.script(view) : decide(hot[seat] as Profile, view, brain, reads).action;
      state = apply(state, action, 0);
      if (isHeroTurn && state.seats[seat]?.status === "allIn") neverVoluntaryAllIn = false;
    }

    const nextMoods = afterHand(seatProfiles, seatMoods, state, brain);
    seatIds.forEach((id, i) => moodByPlayer.set(id, nextMoods[i] as Mood));
    reads = observe(reads, state);

    const result = finishHand(session, state);
    session = result.session;
  }

  const endLevel = Math.min(Math.floor(session.handsPlayed / sng.handsPerLevel), LEVELS.length - 1);
  return {
    won: over(session) === "won",
    placement: placement(session) ?? session.seats.length,
    hands: session.handsPlayed,
    neverVoluntaryAllIn,
    stuck,
    endLevel,
  };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const BASELINE = 1 / 6;

for (const table of tables) {
  console.log(`\n=== ${table.name} (${table.id}), ${tournaments} tournaments ===`);
  const rows = HEROES.map((hero) => {
    const results: TournamentResult[] = [];
    for (let i = 1; i <= tournaments; i++) results.push(runTournament(table, hero, i));

    const stuckCount = results.filter((r) => r.stuck).length;
    const completed = results.filter((r) => !r.stuck);
    const n = completed.length;
    const wins = completed.filter((r) => r.won).length;
    const winRate = n > 0 ? wins / n : 0;
    const se = n > 0 ? Math.sqrt((winRate * (1 - winRate)) / n) : 0;
    const meanPlacement = n > 0 ? completed.reduce((t, r) => t + r.placement, 0) / n : 0;
    const meanHands = n > 0 ? completed.reduce((t, r) => t + r.hands, 0) / n : 0;
    const neverAllIn = n > 0 ? completed.filter((r) => r.neverVoluntaryAllIn).length / n : 0;
    const meanEndLevel = n > 0 ? completed.reduce((t, r) => t + r.endLevel, 0) / n : 0;
    const lastLevel = n > 0 ? completed.filter((r) => r.endLevel === LEVELS.length - 1).length : 0;

    return {
      hero: hero.label,
      "win rate": pct(winRate),
      "SE": pct(se),
      "vs 1-in-6": pct(winRate - BASELINE),
      "mean placement": meanPlacement.toFixed(2),
      "mean hands": meanHands.toFixed(1),
      "never voluntary all-in": pct(neverAllIn),
      "mean end level": meanEndLevel.toFixed(2),
      "hit last level": lastLevel,
      "stuck (>400 hands)": stuckCount,
    };
  });
  console.table(rows);
}
