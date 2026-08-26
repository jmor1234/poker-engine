"use client";

import { useEffect, useRef, useState } from "react";
import type { Account } from "../../src/account";
import { type Card, RANKS, rank, suit } from "../../src/cards";
import { category } from "../../src/evaluate";
import { buyInRange, LADDER } from "../../src/ladder";
import { apply } from "../../src/reducer";
import { type Rng, seededRng } from "../../src/rng";
import { HERO_SEAT, type Session, startNextHand } from "../../src/table";
import type { Action, Cents, Event, HandState } from "../../src/types";
import { playerView } from "../../src/view";
import { leave, open, settle, sit } from "../actions";
import { BOTS } from "./bots";
import { step } from "./driver";

const TABLE = LADDER[0] as (typeof LADDER)[number];
const NEXT_HAND_PAUSE_MS = 2200;
const SUIT_GLYPHS = ["♣", "♦", "♥", "♠"];
const SUIT_NAMES = ["clubs", "diamonds", "hearts", "spades"];

/**
 * The whole screen and the hand loop. The browser runs the engine for the hand in progress and calls the server only
 * to move money: `sit`, `settle`, `leave`. The sitting is never stored here; every action rebuilds it on the server
 * from the ledger and the saved hands, and the screen's copy is only what the last answer said.
 */
export function Table({ account: opened, session: seated, signOut }: { account: Account; session: Session | undefined; signOut: () => Promise<void> }) {
  const [account, setAccount] = useState(opened);
  const [session, setSession] = useState<Session | undefined>(seated);
  const [hand, setHand] = useState<HandState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [settling, setSettling] = useState(false);
  const [betInput, setBetInput] = useState("");

  const rngRef = useRef<Rng | null>(null);
  const settledRef = useRef<HandState | null>(null);

  const busted = session !== undefined && seatStack(session) === 0;
  const inHand = hand !== null && hand.street !== "complete";

  // A refresh mid-hand abandons that hand: nothing was settled, so the sitting is exactly as it was at hand start.
  useEffect(() => {
    if (!session || hand || busted || error) return;
    const seed = Math.floor(Math.random() * 0x100000000);
    rngRef.current = seededRng(seed);
    settledRef.current = null;
    try {
      setHand(startNextHand(session, seed));
    } catch (e) {
      setError(messageOf(e));
    }
  }, [session, hand, busted, error]);

  // One turn at a time: a bot's action lands after the think time the engine chose, the hero's waits on the pills.
  useEffect(() => {
    const rng = rngRef.current;
    if (!hand || hand.street === "complete" || !rng) return;
    const next = step(hand, BOTS, rng);
    if (next.kind !== "bot") return;
    const timer = setTimeout(() => setHand((h) => (h === hand ? apply(h, next.action, next.thinkMs) : h)), next.thinkMs);
    return () => clearTimeout(timer);
  }, [hand]);

  // One attempt. A failure is shown as it is: Retry sends the same hand again, Reload asks the server what is true.
  useEffect(() => {
    if (!hand || hand.street !== "complete" || !session || error || settledRef.current === hand) return;
    settledRef.current = hand;
    let live = true;
    setSettling(true);
    void (async () => {
      try {
        const result = await settle(hand);
        if (!live) return;
        setSession(result.session);
        setSettling(false);
        await pause(NEXT_HAND_PAUSE_MS);
        if (live) setHand(null);
      } catch (e) {
        if (!live) return;
        settledRef.current = null;
        setSettling(false);
        setError(messageOf(e));
      }
    })();
    return () => {
      live = false;
    };
  }, [hand, session, error]);

  const view = hand && hand.street !== "complete" && hand.toAct === HERO_SEAT ? playerView(hand, HERO_SEAT) : null;
  const sizing = view ? (view.legal.raise ?? view.legal.bet) : undefined;

  useEffect(() => {
    setBetInput(sizing ? (sizing.min / 100).toFixed(2) : "");
  }, [hand]);

  async function onSit() {
    setBusy(true);
    setError(null);
    try {
      const result = await sit();
      setAccount(result.account);
      setSession(result.session);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function onLeave() {
    setBusy(true);
    setError(null);
    try {
      setAccount(await leave());
      settledRef.current = null;
      setHand(null);
      setSession(undefined);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function onReload() {
    setBusy(true);
    try {
      const result = await open();
      setAccount(result.account);
      setSession(result.session);
      settledRef.current = null;
      setHand(null);
      setError(null);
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
    const to = clamp(Math.round(Number(betInput) * 100), sizing.min, sizing.max);
    act(view.legal.raise ? { type: "raise", to } : { type: "bet", to });
  }

  const range = buyInRange(TABLE);
  const shortOfBuyIn = account.bankroll < range.min;

  return (
    <main className="screen">
      <header className="bar">
        <div className="bar-left">
          <span className="table-name">{TABLE.name}</span>
          <span className="blinds">
            {dollars(TABLE.smallBlind)} / {dollars(TABLE.bigBlind)}
          </span>
        </div>
        <div className="bar-right">
          <span className="bankroll">{dollars(account.bankroll)}</span>
          <button type="button" onClick={onLeave} disabled={busy || !session || inHand || settling}>
            Leave
          </button>
          <form action={signOut}>
            <button type="submit">Sign out</button>
          </form>
        </div>
      </header>

      {error ? (
        <p className="alert" role="alert">
          {error}
          {hand && hand.street === "complete" ? (
            <button type="button" onClick={() => setError(null)} disabled={busy}>
              Retry
            </button>
          ) : null}
          <button type="button" onClick={onReload} disabled={busy}>
            Reload
          </button>
        </p>
      ) : null}

      {!session ? (
        <section className="lobby">
          <p>
            {shortOfBuyIn
              ? `A seat costs at least ${dollars(range.min)}. Come back tomorrow for the daily bonus.`
              : `Buy in for ${dollars(Math.min(account.bankroll, range.max))} against five regulars.`}
          </p>
          <button type="button" className="primary" onClick={onSit} disabled={busy || shortOfBuyIn}>
            Sit down
          </button>
        </section>
      ) : (
        <Felt hand={hand} session={session} />
      )}

      {session ? (
        <section className="controls">
          <HoleCards hand={hand} />
          {busted ? (
            <p className="notice">You are out of chips.</p>
          ) : hand && hand.street === "complete" ? (
            <p className="notice">{resultLine(hand.events)}</p>
          ) : view ? (
            <div className="pills">
              <button type="button" onClick={() => act({ type: "fold" })}>
                Fold
              </button>
              <button type="button" onClick={() => act(view.legal.check ? { type: "check" } : { type: "call" })}>
                {view.legal.check ? "Check" : `Call ${dollars((view.legal.call?.to ?? 0) - heroCommitted(hand))}`}
              </button>
              {sizing ? (
                <>
                  <div className="size">
                    <input
                      type="number"
                      step="0.01"
                      min={(sizing.min / 100).toFixed(2)}
                      max={(sizing.max / 100).toFixed(2)}
                      value={betInput}
                      aria-label={view.legal.raise ? "raise to, in dollars" : "bet to, in dollars"}
                      onChange={(e) => setBetInput(e.target.value)}
                    />
                    <button type="button" onClick={() => setBetInput((sizing.max / 100).toFixed(2))}>
                      Max
                    </button>
                  </div>
                  <button type="button" className="primary" onClick={onSize}>
                    {view.legal.raise ? "Raise to" : "Bet"} {dollars(clamp(Math.round(Number(betInput) * 100), sizing.min, sizing.max))}
                  </button>
                </>
              ) : null}
            </div>
          ) : (
            <p className="notice">&nbsp;</p>
          )}
        </section>
      ) : null}
    </main>
  );
}

function Felt({ hand, session }: { hand: HandState | null; session: Session }) {
  const shown = hand ? revealed(hand.events) : new Map<number, readonly Card[]>();
  const pot = hand ? hand.seats.reduce((t, s) => t + s.handCommitted, 0) : 0;
  const button = hand ? hand.button : session.button;

  return (
    <section className="felt">
      <div className="center">
        <div className="board">
          {hand?.board.map((c) => <CardGlyph key={c} card={c} />)}
          {!hand?.board.length ? <span className="board-empty">&nbsp;</span> : null}
        </div>
        <div className="pot">Pot {dollars(pot)}</div>
      </div>
      {session.seats.map((setup, i) => {
        const seat = hand?.seats[i];
        const acting = hand !== null && hand.street !== "complete" && hand.toAct === i;
        const cards = shown.get(i);
        return (
          <div key={setup.playerId} className={`seat seat-${i}${seat?.status === "folded" ? " folded" : ""}${acting ? " acting" : ""}`}>
            <div className="name">
              {i === HERO_SEAT ? "You" : (BOTS[i - 1]?.name ?? setup.playerId)}
              {button === i ? <span className="button-chip">D</span> : null}
            </div>
            <div className="stack">{dollars(seat ? seat.stack : setup.stack)}</div>
            {cards ? (
              <div className="revealed">
                {cards.map((c) => (
                  <CardGlyph key={c} card={c} />
                ))}
              </div>
            ) : null}
            {seat && seat.streetCommitted > 0 ? <div className="chip">{dollars(seat.streetCommitted)}</div> : null}
          </div>
        );
      })}
    </section>
  );
}

function HoleCards({ hand }: { hand: HandState | null }) {
  const cards = hand?.seats[HERO_SEAT]?.holeCards;
  if (!cards) return null;
  return (
    <div className="hole">
      {cards.map((c) => (
        <CardGlyph key={c} card={c} big />
      ))}
    </div>
  );
}

function CardGlyph({ card, big }: { card: Card; big?: boolean }) {
  const s = suit(card);
  return (
    <span className={`card suit-${SUIT_NAMES[s]}${big ? " big" : ""}`}>
      {RANKS[rank(card) - 2]}
      {SUIT_GLYPHS[s]}
    </span>
  );
}

/** Cards a seat turned over at showdown, so the felt can show them while the result is read. */
function revealed(events: readonly Event[]): Map<number, readonly Card[]> {
  const shown = new Map<number, readonly Card[]>();
  for (const e of events) if (e.type === "showdown") for (const h of e.hands) shown.set(h.seat, h.cards);
  return shown;
}

function resultLine(events: readonly Event[]): string {
  const won = new Map<number, Cents>();
  for (const e of events) if (e.type === "potAwarded") won.set(e.seat, (won.get(e.seat) ?? 0) + e.amount);
  const shown = revealed(events);
  const parts = [...won].map(([seat, amount]) => {
    const who = seat === HERO_SEAT ? "You win" : `${BOTS[seat - 1]?.name ?? `Seat ${seat}`} wins`;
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

function dollars(cents: Cents): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function clamp(n: number, min: number, max: number): number {
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : min;
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
