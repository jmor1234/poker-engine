"use client";

import { useRouter } from "next/navigation";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import type { Account } from "../../src/account";
import { type CastMember, memberOf } from "../../src/bots/cast";
import { afterHand, COLD, inMood, type Mood } from "../../src/bots/mood";
import { observe, type Reads } from "../../src/bots/reads";
import { type Card, RANKS, rank, suit } from "../../src/cards";
import { category } from "../../src/evaluate";
import { narrateLive } from "../../src/history";
import { blindsAt, buyInRange, levelAt } from "../../src/ladder";
import { apply } from "../../src/reducer";
import { type Rng, seededRng } from "../../src/rng";
import { HERO_SEAT, over, placement, type Session, type SessionSummary, startNextHand } from "../../src/table";
import type { Action, Cents, Event, HandState } from "../../src/types";
import { playerView } from "../../src/view";
import { addChips, leave, open, sessionText, settle } from "../actions";
import { cents, dollars, messageOf, whole } from "../format";
import { step } from "./driver";
import { hueOf, lastMove, presets } from "./labels";

const NEXT_HAND_PAUSE_MS = 2200;
const SUIT_GLYPHS = ["♣", "♦", "♥", "♠"];
const SUIT_NAMES = ["clubs", "diamonds", "hearts", "spades"];

/**
 * The whole screen and the hand loop. The browser runs the engine for the hand in progress and calls the server only
 * to move money: `sit`, `settle`, `leave`. The sitting is never stored here; every action rebuilds it on the server
 * from the ledger and the saved hands, and the screen's copy is only what the last answer said.
 */
export function Table({
  account: opened,
  session: seated,
  signOut,
  guest = false,
}: {
  account: Account;
  session: Session;
  signOut: () => Promise<void>;
  /** A guest signing out would lose the account, so the table does not offer it; the lobby offers to save it. */
  guest?: boolean;
}) {
  const router = useRouter();
  const [account, setAccount] = useState(opened);
  const [session, setSession] = useState<Session | undefined>(seated);
  const [hand, setHand] = useState<HandState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [leaveAfterHand, setLeaveAfterHand] = useState(false);
  const [forfeitArmed, setForfeitArmed] = useState(false);
  const [betInput, setBetInput] = useState("");
  const [sizingOpen, setSizingOpen] = useState(false);
  const [refill, setRefill] = useState(false);
  const [blurbSeat, setBlurbSeat] = useState<number | null>(null);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  // Which of the two copy buttons is showing "Copied" or "Copy failed", and for how much longer.
  const [copyFlash, setCopyFlash] = useState<{ which: "hand" | "session"; label: string } | null>(null);

  const leaveAfterHandRef = useRef(false);
  const rngRef = useRef<Rng | null>(null);
  const settledRef = useRef<string | null>(null);
  const moodsRef = useRef<Mood[]>([]);
  const readsRef = useRef<Reads>({});
  const pauseRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyFlashRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const forfeitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const busted = session !== undefined && seatStack(session) === 0;
  // `over` already answers undefined for a cash table, so this is the one check for both "is it a tournament" and
  // "has it ended" that the deal gate, the forfeit guard and the action bar all read.
  const tournamentResult = session ? over(session) : undefined;
  // A resumed sitting seats whoever its records say sat, and the screen must show those faces.
  // A member's index is its seat minus one. The seats cannot change without the sitting being left, so the opening
  // answer still names them once the state's session has gone.
  const members = (session ?? seated).seats.slice(1).map((s) => memberOf(s.playerId));
  const talking = blurbSeat === null ? undefined : members[blurbSeat - 1];
  // The names `narrate`'s callers build: "You" at seat 0, every other seat its cast member's name.
  const names = ["You", ...members.map((m) => m.name)];

  // The blurb belongs to the sitting: leaving or busting out closes it.
  useEffect(() => {
    if (!session) setBlurbSeat(null);
  }, [session]);

  // Tilt and the reads belong to the sitting too, so a bust-and-re-sit starts everyone cold and unread. A refresh
  // forgets both: nothing about a mood or a read is money, and neither ever leaves the browser.
  useEffect(() => {
    moodsRef.current = [];
    readsRef.current = {};
  }, [session?.sessionId]);

  // A refresh mid-hand abandons that hand: nothing was settled, so the sitting is exactly as it was at hand start.
  useEffect(() => {
    if (!session || hand || busted || error || leaveAfterHand || refill || tournamentResult) return;
    const seed = Math.floor(Math.random() * 0x100000000);
    rngRef.current = seededRng(seed);
    try {
      setHand(startNextHand(session, seed));
    } catch (e) {
      setError(messageOf(e));
    }
  }, [session, hand, busted, error, leaveAfterHand, refill, tournamentResult]);

  // One turn at a time: a bot's action lands after the think time the engine chose, the hero's waits on the pills.
  useEffect(() => {
    const rng = rngRef.current;
    if (!hand || hand.street === "complete" || !rng) return;
    const next = step(hand, members.map((m, i) => inMood(m, moodsRef.current[i + 1] ?? COLD)), rng, readsRef.current);
    if (next.kind !== "bot") return;
    const timer = setTimeout(() => setHand((h) => (h === hand ? apply(h, next.action, next.thinkMs) : h)), next.thinkMs);
    return () => clearTimeout(timer);
  }, [hand]);

  // One settle per completed hand, keyed by its handId so a re-render cannot send it twice. The continuation is not
  // tied to this effect's lifetime: its own setSession would otherwise cancel the pause before the next hand starts.
  useEffect(() => {
    if (!hand || hand.street !== "complete" || settledRef.current === handIdOf(hand)) return;
    settledRef.current = handIdOf(hand);
    void settleOnce(hand);
    // Seat 0 is the hero, who has no profile and never tilts, though the hero is read like anyone else. Both of these
    // count a hand once, which is what the settledRef gate above buys: if the settle-failure path ever re-enters a
    // hand, moods and reads must be re-derived from the sitting's hands, not incremented again here.
    // rngRef.current is set whenever a hand exists (the effect above sets it before starting one), so a
    // completed hand always has one; the mood roll for the next hand's gear draws from the same stream
    // that dealt and decided this one.
    moodsRef.current = afterHand([undefined, ...members], moodsRef.current, hand, rngRef.current as Rng);
    readsRef.current = observe(readsRef.current, hand);
  }, [hand]);

  useEffect(
    () => () => {
      if (pauseRef.current) clearTimeout(pauseRef.current);
      if (copyFlashRef.current) clearTimeout(copyFlashRef.current);
      if (forfeitTimerRef.current) clearTimeout(forfeitTimerRef.current);
    },
    [],
  );

  /**
   * One attempt, then one re-read. A lost success answer looks exactly like a failure here, and the server has
   * already advanced the sitting, so `open()` resolves it with no user action: it answers with the sitting as it
   * truly stands and the next hand deals from there. Only a re-read that also fails is put in front of the player.
   * A leave asked for during the hand is honoured here, once the money for that hand has moved.
   */
  async function settleOnce(state: HandState) {
    try {
      const result = await settle(state);
      setSession(result.session);
      if (leaveAfterHandRef.current) return void onLeave();
      pauseRef.current = setTimeout(() => setHand(null), NEXT_HAND_PAUSE_MS);
    } catch {
      try {
        take(await open());
        settledRef.current = null;
        setHand(null);
        if (leaveAfterHandRef.current) void onLeave();
      } catch (e) {
        setError(messageOf(e));
        clearLeaveAfterHand();
      }
    }
  }

  /** Every answer that carries the sitting lands here. No sitting means the ladder, which the refreshed page renders. */
  function take(result: { account: Account; session?: Session }) {
    setAccount(result.account);
    setSession(result.session);
    if (!result.session) router.refresh();
  }

  function clearLeaveAfterHand() {
    leaveAfterHandRef.current = false;
    setLeaveAfterHand(false);
  }

  const view = hand && hand.street !== "complete" && hand.toAct === HERO_SEAT ? playerView(hand, HERO_SEAT) : null;
  const sizing = view ? (view.legal.raise ?? view.legal.bet) : undefined;
  const sized = sizing ? cents(betInput, sizing.min, sizing.max) : 0;

  // Every turn starts closed and at the minimum. `hand` is the key because a hand changing is also the only way the
  // turn changes: the hero acting produces a new state, and so does every bot the loop runs before it comes back.
  useEffect(() => {
    setBetInput(sizing ? (sizing.min / 100).toFixed(2) : "");
    setSizingOpen(false);
  }, [hand]);

  // An open profile belongs to the hand it was opened in and never survives into the next one. The key is the hand's
  // id, not the state object: `hand` is new after every single action, so resetting on it would close the card under
  // the player as soon as anyone acted.
  useEffect(() => {
    setBlurbSeat(null);
  }, [hand && handIdOf(hand)]);

  /**
   * Asked for while a hand exists (in play, or complete and not yet settled), the leave waits: the flag is read by
   * `settleOnce` once that hand's money has moved. Guarding on `hand` covers the frame between a hand completing and
   * the settle effect arming.
   *
   * On a tournament that has not ended, leaving is a forfeit: the first press only arms a confirmation, reverting on
   * its own after a few seconds, and just the second press within that window falls through to the leave path below
   * (which still defers to after a hand in progress, as it always has). A finished tournament and a cash table skip
   * the guard and behave as today.
   */
  function onLeaveClick() {
    if (session?.table.sng && !tournamentResult) {
      if (!forfeitArmed) {
        setForfeitArmed(true);
        if (forfeitTimerRef.current) clearTimeout(forfeitTimerRef.current);
        forfeitTimerRef.current = setTimeout(() => setForfeitArmed(false), 4000);
        return;
      }
      setForfeitArmed(false);
      if (forfeitTimerRef.current) clearTimeout(forfeitTimerRef.current);
    }
    if (hand) {
      leaveAfterHandRef.current = true;
      setLeaveAfterHand(true);
      return;
    }
    void onLeave();
  }

  async function onLeave() {
    setBusy(true);
    setError(null);
    if (pauseRef.current) clearTimeout(pauseRef.current);
    try {
      const result = await leave();
      setAccount(result.account);
      setSummary(result.summary);
      settledRef.current = null;
      setHand(null);
      setSession(undefined);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      clearLeaveAfterHand();
      setBusy(false);
    }
  }

  async function onReload() {
    setBusy(true);
    try {
      take(await open());
      settledRef.current = null;
      setHand(null);
      setError(null);
      clearLeaveAfterHand();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  function act(action: Action) {
    setHand((h) => (h && h === hand ? apply(h, action) : h));
  }

  function onSize() {
    if (!sizing || !view) return;
    const to = cents(betInput, sizing.min, sizing.max);
    act(view.legal.raise ? { type: "raise", to } : { type: "bet", to });
  }

  // Refill: from a busted stack it must reach the table minimum, otherwise any amount up to the maximum, and never
  // more than the bankroll. An empty range is the one case with nothing to offer, so the control does not appear.
  const range = session ? buyInRange(session.table) : { min: 0, max: 0 };
  const addMin = busted ? range.min : 1;
  const addMax = session ? Math.min(range.max - seatStack(session), account.bankroll) : 0;
  const canAdd = !session?.table.sng && addMax >= addMin;
  // A refill asked for waits here until no hand is on the table, which is only after the last one's settle has
  // landed and the pause has cleared it, so the amount is `addMax` against the settled stack, and the pending flag
  // holds the next deal. A busted hero has no hand either, so a press then posts at once.
  useEffect(() => {
    if (!refill || hand || busy || !session) return;
    // The hand since the press may have left nothing to add (the hero won back to the maximum): nothing to post.
    if (!canAdd) return setRefill(false);
    void doRefill();
  }, [refill, hand, busy, session, addMax, canAdd]);

  /**
   * The top-up and the re-buy are one move. A lost success answer looks exactly like a failure here, so a failure is
   * resolved the way a settle's is: re-read once and take that answer, since a stale move or session means it landed.
   */
  async function doRefill() {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      take(await addChips(session.sessionId, session.moves, addMax));
    } catch {
      try {
        take(await open());
      } catch (e) {
        setError(messageOf(e));
      }
    } finally {
      setBusy(false);
      setRefill(false);
    }
  }

  // Left the table: the summary the leave answered with, once; then the refresh asks the server, which answers with the ladder.
  if (!session) {
    if (!summary)
      return (
        <main className="screen">
          <p className="notice">Cashing out.</p>
        </main>
      );
    const sign = Math.sign(summary.net);
    return (
      <main className="screen narrow summary">
        <div>
          <h1 className="table-name">{summary.tableName}</h1>
          <p className="tagline">Session over</p>
        </div>
        {summary.placement !== undefined ? (
          <p className={`net${summary.placement === 1 ? " gold" : ""}`}>
            {summary.placement === 1 ? `1st place, ${dollars(summary.prize ?? 0)} won` : `Out in ${ordinal(summary.placement)} place`}
          </p>
        ) : (
          <p className={`net${sign > 0 ? " win" : sign < 0 ? " leave" : ""}`}>
            {sign > 0 ? "+" : sign < 0 ? "-" : ""}
            {dollars(Math.abs(summary.net))}
          </p>
        )}
        <dl className="tally">
          <div>
            <dt>Hands</dt>
            <dd>{summary.hands}</dd>
          </div>
          <div>
            <dt>Won</dt>
            <dd>{summary.won}</dd>
          </div>
          <div>
            <dt>Lost</dt>
            <dd>{summary.lost}</dd>
          </div>
        </dl>
        <button
          type="button"
          className="primary full"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            router.refresh();
          }}
        >
          Back to the lobby
        </button>
      </main>
    );
  }

  // A cash table's blinds never move; `blindsAt` answers the table's own config for one. A tournament's level is the
  // same clamp `blindsAt` applies internally, read here only for its number.
  const blinds = blindsAt(session.table, session.handsPlayed);
  const level = levelAt(session.table, session.handsPlayed);

  /** Flashes a copy button's label for a moment, then returns it to its resting label. */
  function flashCopy(which: "hand" | "session", label: string) {
    setCopyFlash({ which, label });
    if (copyFlashRef.current) clearTimeout(copyFlashRef.current);
    copyFlashRef.current = setTimeout(() => setCopyFlash(null), 1500);
  }

  /** The live hand's narration, hero's cards only (plus anyone a showdown has already revealed). */
  function liveNarration(): string | null {
    if (!hand || !session) return null;
    return narrateLive(hand, names, session.table.name).join("\n");
  }

  async function onCopyHand() {
    const text = liveNarration();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      flashCopy("hand", "Copied");
    } catch {
      flashCopy("hand", "Copy failed");
    }
  }

  async function onCopySession() {
    if (!session) return;
    try {
      const saved = await sessionText(session.sessionId);
      const live = liveNarration();
      await navigator.clipboard.writeText(live ? (saved ? `${saved}\n\n${live}` : live) : saved);
      flashCopy("session", "Copied");
    } catch {
      flashCopy("session", "Copy failed");
    }
  }

  // The hero's row has two homes: under the felt, and, while the sizing sheet is up, at the top of that sheet. The
  // player is choosing an amount with their own cards and stack in front of them either way.
  const heroRow = (
    <section className="hero-row">
      <span className={`face hero-face${view ? " acting" : ""}`} aria-hidden="true" />
      <HoleCards hand={hand} />
      <span className="mine">
        <span className="mine-label">Your stack</span>
        <span className="stack">{dollars(hand?.seats[HERO_SEAT]?.stack ?? seatStack(session))}</span>
        <span className="mine-copy">
          <button type="button" className="text" disabled={!hand} onClick={onCopyHand}>
            {copyFlash?.which === "hand" ? copyFlash.label : "Copy hand"}
          </button>
          <button type="button" className="text" onClick={onCopySession}>
            {copyFlash?.which === "session" ? copyFlash.label : "Copy session"}
          </button>
        </span>
      </span>
    </section>
  );

  return (
    <main className="screen table-screen">
      <header className="bar table-bar">
        <button type="button" className="leave small" onClick={onLeaveClick} disabled={busy || leaveAfterHand}>
          {leaveAfterHand ? "Leaving after this hand" : forfeitArmed ? "Forfeit? Press again" : "Leave"}
        </button>
        <div className="bar-center">
          <span className="table-name">{session.table.name}</span>
          <span className="blinds">
            {whole(blinds.smallBlind)} / {whole(blinds.bigBlind)}
          </span>
          {level !== undefined ? <span className="level">Level {level + 1}</span> : null}
        </div>
        <div className="bar-right">
          {canAdd ? (
            <button type="button" className="small" onClick={() => setRefill(true)} disabled={busy || refill}>
              {refill ? "Refilling after this hand" : `Refill ${dollars(addMax)}`}
            </button>
          ) : null}
          {guest ? null : (
            <form action={signOut}>
              <button type="submit" className="text">
                Sign out
              </button>
            </form>
          )}
        </div>
      </header>

      {error ? (
        <p className="alert" role="alert">
          {error}
          <button type="button" className="small" onClick={onReload} disabled={busy}>
            Reload
          </button>
        </p>
      ) : null}

      {talking ? (
        <section className="blurb">
          <img className="blurb-face" src={`/faces/${talking.id}.webp`} alt="" width={256} height={256} />
          <span className="blurb-text">
            <span className="blurb-name">{talking.name}</span>
            <span className="blurb-room">{session.table.name} regular</span>
            <span className="blurb-line">{talking.blurb}</span>
          </span>
          <button type="button" className="blurb-close" aria-label="Close profile" onClick={() => setBlurbSeat(null)}>
            <span aria-hidden="true">×</span>
          </button>
        </section>
      ) : null}

      <Felt hand={hand} session={session} members={members} blurbSeat={blurbSeat} onName={(seat) => setBlurbSeat((s) => (s === seat ? null : seat))} />

      {/* The sheet takes the row's place in the column: it is absolute, so nothing above it moves, and the row rides
          on the sheet's surface instead of being covered by it. */}
      {view && sizing && sizingOpen ? (
        <section className="sizing">
          {heroRow}
          <div className="sizing-head">
            <span className="sizing-label">{view.legal.raise ? "Raise amount" : "Bet amount"}</span>
            <span className="sizing-amount">
              <span aria-hidden="true">$</span>
              <input
                type="number"
                step="0.01"
                min={(sizing.min / 100).toFixed(2)}
                max={(sizing.max / 100).toFixed(2)}
                value={betInput}
                aria-label={view.legal.raise ? "raise to, in dollars" : "bet to, in dollars"}
                onChange={(e) => setBetInput(e.target.value)}
              />
            </span>
          </div>
          <input
            className="sizing-slider"
            type="range"
            min={sizing.min}
            max={sizing.max}
            step={session.table.smallBlind}
            value={sized}
            disabled={sizing.min === sizing.max}
            aria-label={view.legal.raise ? "raise amount slider" : "bet amount slider"}
            /* The filled portion is the track's own gradient stop, so the one number React owns is the percentage. */
            style={{ "--fill": `${sizing.max > sizing.min ? ((sized - sizing.min) / (sizing.max - sizing.min)) * 100 : 100}%` } as CSSProperties}
            onChange={(e) => setBetInput((Number(e.target.value) / 100).toFixed(2))}
          />
          <div className="sizing-presets">
            {presets(view, session.table.smallBlind).map((preset) => (
              <button
                key={preset.name}
                type="button"
                className="preset"
                aria-pressed={preset.amount === sized}
                onClick={() => setBetInput((preset.amount / 100).toFixed(2))}
              >
                <span>{preset.name}</span>
                <span className="preset-amount">{dollars(preset.amount)}</span>
              </button>
            ))}
          </div>
        </section>
      ) : (
        heroRow
      )}

      <section className="act">
        {tournamentResult ? (
          <p className="notice" role="status">
            {tournamentResult === "won"
              ? `You won the tournament, ${dollars(session.table.sng!.buyIn * 6)}`
              : `Out in ${ordinal(placement(session) ?? 1)} place`}
          </p>
        ) : busted ? (
          <p className="notice" role="status">
            {canAdd ? "You are out of chips. Refill or leave." : `You are out of chips, and a re-buy here is ${dollars(range.min)}.`}
          </p>
        ) : view ? (
          <div className="pills">
            <button type="button" className="danger action" onClick={() => act({ type: "fold" })}>
              Fold
            </button>
            <button type="button" className="neutral action" onClick={() => act(view.legal.check ? { type: "check" } : { type: "call" })}>
              {view.legal.check ? "Check" : `Call ${dollars((view.legal.call?.to ?? 0) - heroCommitted(hand))}`}
            </button>
            {/* Two taps: the first opens the sizing panel, the second sends the amount it is showing. */}
            {sizing ? (
              <button type="button" className="primary action" aria-expanded={sizingOpen} onClick={() => (sizingOpen ? onSize() : setSizingOpen(true))}>
                {view.legal.raise ? "Raise" : "Bet"}
                {sizingOpen ? (view.legal.raise ? ` to ${dollars(sized)}` : ` ${dollars(sized)}`) : ""}
              </button>
            ) : null}
          </div>
        ) : null}
      </section>
    </main>
  );
}

function Felt({
  hand,
  session,
  members,
  blurbSeat,
  onName,
}: {
  hand: HandState | null;
  session: Session;
  members: readonly CastMember[];
  blurbSeat: number | null;
  onName: (seat: number) => void;
}) {
  const shown = hand ? revealed(hand.events) : new Map<number, readonly Card[]>();
  const pot = hand ? hand.seats.reduce((t, s) => t + s.handCommitted, 0) : 0;
  const button = hand ? hand.button : session.button;
  const over = hand !== null && hand.street === "complete";
  // The hero's net for the hand: the stack now against the stack dealt in, both on the completed state (the reducer
  // zeroes `handCommitted` at completion, so it cannot be read back). The pot awarded is the gross, not the profit,
  // and a won side pot can still leave the hand a loss, so the net alone decides which result the hero reads.
  const started = hand?.events[0];
  const heroNet = hand && started?.type === "handStarted" ? (hand.seats[HERO_SEAT]?.stack ?? 0) - (started.setup.seats[HERO_SEAT]?.stack ?? 0) : 0;

  return (
    <section className="felt">
      <div className="center">
        {over ? (
          <div className="result" role="status">
            {heroNet > 0 ? (
              <>
                <span className="win">YOU WIN</span>
                <span className="won">+{dollars(heroNet)}</span>
              </>
            ) : (
              <>
                <span className="result-line">{resultLine(hand.events, members)}</span>
                {heroNet < 0 ? <span className="lost">-{dollars(-heroNet)}</span> : null}
              </>
            )}
          </div>
        ) : (
          <div className="result">
            {/* Keyed by the amount: a changed pot is a new element, so the bump plays on every gather. */}
            <span key={pot} className="pot">
              {dollars(pot)}
            </span>
            <span className="pot-label">Pot</span>
          </div>
        )}
        <div className="board">
          {[0, 1, 2, 3, 4].map((slot) => {
            const card = hand?.board[slot];
            return card === undefined ? <span key={slot} className="slot" /> : <CardGlyph key={slot} card={card} />;
          })}
        </div>
      </div>
      {session.seats.map((setup, i) => {
        const seat = hand?.seats[i];
        const acting = hand !== null && hand.street !== "complete" && hand.toAct === i;
        const folded = seat?.status === "folded";
        // The hero's cards have a home: the row under the felt shows them large, so seat 0 never draws them again.
        const cards = i === HERO_SEAT ? undefined : shown.get(i);
        // A folded seat wears its FOLD tag instead of a pill, so the last move it made is not asked for.
        const move = hand && !folded ? lastMove(hand.events, i) : null;
        const name = members[i - 1]?.name ?? setup.playerId;
        return (
          <div key={setup.playerId} className={`seat seat-${i}${folded ? " folded" : ""}${acting ? " acting" : ""}`}>
            {/* The whole column is the hit target: a player who taps the face means the same thing as one who taps the name. */}
            {i === HERO_SEAT ? null : (
              <button type="button" className="seat-open" aria-expanded={blurbSeat === i} aria-label={`${name}, profile`} onClick={() => onName(i)}>
                <span className="who">{name}</span>
                <span className="avatar">
                  <span className="face" style={{ "--hue": hueOf(setup.playerId) } as CSSProperties}>
                    {name.slice(0, 1)}
                    <img className="portrait" src={`/faces/${setup.playerId}.webp`} alt="" width={256} height={256} />
                  </span>
                  {folded ? <span className="fold-tag">FOLD</span> : null}
                </span>
                <span className="stack">{dollars(seat ? seat.stack : setup.stack)}</span>
              </button>
            )}
            {cards ? (
              <div className="revealed">
                {cards.map((c) => (
                  <CardGlyph key={c} card={c} />
                ))}
              </div>
            ) : null}
            {button === i ? (
              <span className="dealer" aria-hidden="true">
                D
              </span>
            ) : null}
            {move ? (
              <span className="bet">
                {move.amount > 0 ? <span className="chip" aria-hidden="true" /> : null}
                {move.label === "CHECK" || move.label === "FOLD" ? move.label : `${move.label} ${dollars(move.amount)}`}
              </span>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

function HoleCards({ hand }: { hand: HandState | null }) {
  const cards = hand?.seats[HERO_SEAT]?.holeCards;
  return <div className="hole">{cards ? cards.map((c) => <CardGlyph key={c} card={c} big />) : null}</div>;
}

/** A face: the rank with its suit under it, and the same suit large and faint behind the lower corner. */
function CardGlyph({ card, big }: { card: Card; big?: boolean }) {
  const s = suit(card);
  return (
    <span className={`card suit-${SUIT_NAMES[s]}${big ? " big" : ""}`}>
      <span className="rank">{rank(card) === 10 ? "10" : RANKS[rank(card) - 2]}</span>
      <span className="pip">{SUIT_GLYPHS[s]}</span>
      <span className="ghost" aria-hidden="true">
        {SUIT_GLYPHS[s]}
      </span>
    </span>
  );
}

/** Cards a seat turned over at showdown, so the felt can show them while the result is read. */
function revealed(events: readonly Event[]): Map<number, readonly Card[]> {
  const shown = new Map<number, readonly Card[]>();
  for (const e of events) if (e.type === "showdown") for (const h of e.hands) shown.set(h.seat, h.cards);
  return shown;
}

function resultLine(events: readonly Event[], members: readonly CastMember[]): string {
  const won = new Map<number, Cents>();
  for (const e of events) if (e.type === "potAwarded") won.set(e.seat, (won.get(e.seat) ?? 0) + e.amount);
  const shown = revealed(events);
  const parts = [...won].map(([seat, amount]) => {
    const who = seat === HERO_SEAT ? "You win" : `${members[seat - 1]?.name ?? `Seat ${seat}`} wins`;
    const hand = shown.size > 1 ? events.flatMap((e) => (e.type === "showdown" ? e.hands.filter((h) => h.seat === seat) : []))[0] : undefined;
    return `${who} ${dollars(amount)}${hand ? ` with ${category(hand.rank)}` : ""}`;
  });
  return parts.join(", ") || "Hand over";
}

function heroCommitted(hand: HandState | null): Cents {
  return hand?.seats[HERO_SEAT]?.streetCommitted ?? 0;
}

function seatStack(session: Session): Cents {
  return session.seats[HERO_SEAT]?.stack ?? 0;
}

/** 1st, 2nd, 3rd, 4th, 5th, 6th: the only placements a six-seat sitting can produce, so no teens exception is needed. */
function ordinal(n: number): string {
  const suffixes: Record<number, string> = { 1: "st", 2: "nd", 3: "rd" };
  return `${n}${suffixes[n] ?? "th"}`;
}

/** The engine's name for this hand: one string per (sitting, hand index), so it keys the settle that belongs to it. */
function handIdOf(state: HandState): string {
  const started = state.events[0];
  return started?.type === "handStarted" ? (started.setup.handId ?? "") : "";
}
