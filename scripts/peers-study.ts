// Every member of a drawn room's pool against its own room: many draws of five (`seatedAt` with a fresh session id
// per draw), a GUEST in the sixth seat, stacks carrying, and each member's VPIP, PFR, showdown rate and BB/100 summed
// over the draws it was seated in. The check that a new character plays at its peers' level: VPIP and PFR place a
// member against its blurb and its room; BB/100 per member swings by tens between independent sets of draws at this
// size, so read it by group (new against original), across two sets with different `tag`s, never one member alone.
// docs/bots-design.md, "The draw". Read the numbers; this asserts nothing.
//   node --experimental-strip-types scripts/peers-study.ts [draws] [hands] [tag] [room ...]
import { CASTS, seatedAt } from "../src/bots/cast.ts";
import { GUEST, simulateTable } from "../test/bots/simulate.ts";

const draws = Number(process.argv[2] ?? 60);
const hands = Number(process.argv[3] ?? 3000);
const tag = process.argv[4] ?? "peers";
const rooms = process.argv.slice(5).length > 0 ? process.argv.slice(5) : ["whale", "nosebleeds"];
if (!(draws > 0) || !(hands > 0)) {
  console.error("node --experimental-strip-types scripts/peers-study.ts [draws] [hands] [tag] [room ...]");
  process.exit(1);
}

const pct = (x: number) => `${(x * 100).toFixed(1).padStart(5)}%`;
for (const room of rooms) {
  const sums = new Map<string, { hands: number; vpip: number; pfr: number; showdown: number; netBB: number }>();
  for (let d = 1; d <= draws; d++) {
    const cast = seatedAt(room, `${tag}-${room}-${d}`);
    const { rows, table } = simulateTable([...cast, GUEST], hands, d, 15_000, true);
    cast.forEach((m, i) => {
      const r = rows[i]!;
      const s = sums.get(m.id) ?? { hands: 0, vpip: 0, pfr: 0, showdown: 0, netBB: 0 };
      // `net` is the seat's mean per hand, in chips
      s.hands += r.hands;
      s.vpip += r.vpip * r.hands;
      s.pfr += r.pfr * r.hands;
      s.showdown += r.showdown * r.hands;
      s.netBB += (r.net * r.hands) / table.bigBlind;
      sums.set(m.id, s);
    });
  }
  console.log(`\n${room}: ${draws} draws of five, ${hands} hands each, tag ${tag}, a GUEST in the sixth seat, stacks carry`);
  const seen = (CASTS[room] ?? []).filter((m) => sums.has(m.id));
  seen.sort((a, b) => sums.get(b.id)!.netBB / sums.get(b.id)!.hands - sums.get(a.id)!.netBB / sums.get(a.id)!.hands);
  for (const m of seen) {
    const s = sums.get(m.id)!;
    console.log(
      `  ${m.name.padEnd(8)} hands ${String(s.hands).padStart(6)}  VPIP ${pct(s.vpip / s.hands)}  PFR ${pct(s.pfr / s.hands)}  showdown ${pct(s.showdown / s.hands)}  BB/100 ${((s.netBB / s.hands) * 100).toFixed(1).padStart(7)}`,
    );
  }
}
