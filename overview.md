# Vision Document — Bot-Ladder Poker

*Prepared for the build team. Design-level specification: precise enough to build from, deliberately silent on implementation details not called out in the Architecture section.*

---

## 1. Vision

A No Limit Hold'em cash game you play against AI characters, in any browser, on any device. One number — your chip bankroll — is the score, the risk, and the progression system. Win chips at the table, and bigger tables open up to you. At every new tier you meet a new cast of opponents: distinct characters with faces, personalities, and playing styles that are genuinely different under the hood, and sharper the higher you climb.

No real money. No XP bars, unlock trees, or cosmetics. No multiplayer. The product is one loop executed with unusual polish: a proper poker engine, opponents that feel like people, and a clean, quiet interface that stays out of the way.

The design philosophy for every decision in this document: **small surface area, deep execution quality.** When in doubt, do less, better.

## 2. The Core Loop

1. You have a bankroll (new accounts are gifted **$500** in play chips).
2. The lobby shows a ladder of always-open tables, from micro stakes to nosebleeds. The only gate on any table is affording its buy-in.
3. You choose a table, buy in for an amount within its range, and play 6-max cash poker against five bot characters.
4. You leave whenever you like; your table stack flows back into your bankroll.
5. A bigger bankroll unlocks bigger tables — with new, tougher, more interesting opponents.
6. Every hand you play is recorded completely, and your history is reviewable in context: by session, and by opponent.

The tension that makes the loop work: moving up means putting a meaningful share of your roll on a table against better players. The stakes are earned, so they feel real — even in play chips.

**Safety net:** a **$50 daily bonus**, claimable once per day. This is the recovery path after going broke — you are never locked out, but rebuilding from $50 back to the mid stakes is a genuine climb.

## 3. Bankroll vs. Table Stack

Two distinct numbers, never conflated:

- **Bankroll** — the account-level total. Persists across sessions and devices. Gates table entry. Only ever changes through buy-ins, cash-outs, the welcome gift, and the daily bonus.
- **Table stack** — the chips you bought in with for the current sitting. The only chips in play, and the most you can lose at that table.

Rules:

- Buy-in is chosen at join time, within the table's min–max range; it moves from bankroll to table stack.
- Leaving a table returns the full table stack to the bankroll. Leaving is allowed between hands at any time.
- Between hands, a player may top up their table stack from bankroll, up to the table maximum. Never mid-hand.
- Busting at the table offers a choice: re-buy from bankroll (if affordable) or leave.
- Standard table-stakes poker in all respects: you can never bet more than your table stack, and side pots are handled correctly.

## 4. The Tier Ladder

Eight tables in four groups, every table always open, 6-max, No Limit Hold'em. The buy-in formula is uniform: **minimum 60 big blinds, maximum 150 big blinds.**

| Group | Table | Blinds | Buy-in range |
|---|---|---|---|
| Low Stakes | The Kitchen Table | $0.50 / $1 | $60 – $150 |
| Low Stakes | Back Room | $1 / $2 | $120 – $300 |
| Mid Stakes | The Grind | $2 / $5 | $300 – $750 |
| Mid Stakes | Club Level | $5 / $10 | $600 – $1,500 |
| High Stakes | High Society | $10 / $25 | $1,500 – $3,750 |
| High Stakes | The Vault | $25 / $50 | $3,000 – $7,500 |
| Elite | Whale Waters | $50 / $100 | $6,000 – $15,000 |
| Elite | Nosebleeds | $100 / $250 | $15,000 – $37,500 |

*(Table names are proposals — placeholder-quality until branding settles; the structure and numbers are the spec.)*

Notes:

- A new player's $500 comfortably plays The Kitchen Table and can just reach Back Room. The full climb to a Nosebleeds minimum buy-in is a 30× bankroll journey.
- Each table card in the lobby carries a distinct identity: name, its own chip-color art, blinds, and buy-in range. One tap to join.
- There is no gating other than bankroll. No levels, no unlocks, no waiting.

## 5. The Bots

### 5.1 Architecture: one brain, many personalities

There is **one decision engine** — a single competent baseline that evaluates hand strength and equity, understands position, pot odds, and stack depth, and produces reasonable poker decisions. Every bot is a **personality profile**: a configuration applied to that baseline. Adding a character is authoring a config and its art, not engineering.

Profile knobs (indicative, not exhaustive):

- **Looseness** — how wide a range of hands they play preflop.
- **Aggression** — betting/raising vs. checking/calling tendency.
- **Bluff frequency** — how often they fire without the goods.
- **Call-down stickiness** — how hard it is to bluff them.
- **Positional awareness** — whether they adjust properly by seat.
- **Tilt** — behavior shift after losing a big pot (looser, angrier, for a while).
- **Timing profile** — action speed and its variance. Bots sometimes snap-act and sometimes tank on hard decisions; nothing reads more human than thinking time.

### 5.2 Difficulty is subtraction of flaws

Low-tier bots are the baseline engine with large deliberate flaws dialed in — too loose, too passive, bluffing at the wrong times, ignoring position. Climbing the ladder, the flaws shrink and the values sharpen. Elite bots approach the engine's honest best play while still expressing a style. Difficulty is therefore free: it falls out of the same config system, with no separate "hard mode" engineering.

### 5.3 Characters, not opponents

- **Each tier has its own cast** of roughly **8 characters** (64 total across the ladder). Moving up means walking into a new room and meeting new faces. No character appears in more than one tier. Shipped: the top two tiers, Whale Waters and the Nosebleeds, have a cast of twelve each, drawn five at a sitting; the six tiers below have a fixed five, and growing them to a drawn pool is a later increment if wanted.
- Every character has: a name, an illustrated face/outfit in a consistent art style, distinct in-game presence (avatar animation/reactions), and a **tappable profile** — a short blurb describing who they are as a person and how they tend to play.
- The blurb is the game handing you a starting read; playing against them is how you confirm and refine it. Personality must be real in the play, not just the art: the blurb and the config must agree.
- Five bots are seated per table, drawn from the tier's cast, so repeat sessions vary in lineup.

### 5.4 What makes them feel human

Readable identity plus imperfection. A player forms a read ("Wade bluffs too much," "Jenny only raises with the goods"), adjusts, and the read pays off because the character is consistent. Supporting behaviors: human-like timing, occasional showdowns that reveal how they played a hand, tilt after big losses, and stable identity across every session (Wade is always Wade).

## 6. The Table Experience

The presentation grammar, proven by Stack Poker, adopted with our own skin:

- **Layout** — vertical oval felt table on a dark background; portrait-first responsive design that also sits comfortably on a desktop screen. Hero always bottom-center.
- **Your cards** — rendered large and instantly readable at the bottom, with your table stack beside them.
- **Opponents** — avatar portrait, name, and live stack for each seat. Folded players go **translucent** with a FOLD tag; live players stay full-color. One glance shows who's in the hand.
- **Turn indicator** — a colored ring around the acting player's avatar.
- **Bets** — chip graphics plus a small pill tag by the bettor ("BET $150", "CALL $50", "RAISE $400").
- **Pot** — total pot displayed large at table center; current-street money as a smaller "In Pot" pill beneath the board cards.
- **Dealer button** — small D marker travelling seat to seat.
- **Actions** — three large thumb-friendly pills, shown only on your turn: Fold (red), Check/Call (neutral), Bet/Raise (green), with a simple sizing control on bet/raise.
- **Showdown** — losing/calling bots' hole cards revealed; a single celebratory "YOU WIN +$490" moment. Restrained, satisfying, fast.
- **Chrome** — minimal header: Leave, table info (stakes, seats), session stats, settings. Nothing else on screen.
- **Bot profiles** — tap any avatar mid-game to see the character's blurb and your history against them.

Pace matters: hands should move briskly (bot timing profiles notwithstanding), with animation used to communicate state changes, never to delay the player.

## 7. Data, History, and Review

### 7.1 Record everything, from day one

The engine is event-driven: to play a hand at all it generates the full sequence of events (deal, actions, board cards, showdown, result). **Every completed hand is persisted** as one compact record: the event list plus a setup snapshot — table, stakes, seated bot IDs, starting stacks, positions. This costs almost nothing to capture and cannot be retrofitted later. It is the non-negotiable data decision of the project.

### 7.2 Context is a query, not a feature

No hand record needs to "contain" its context, because context is assembled at review time by pulling related records:

- **Session context** — hands are ordered; the hands around this one are the session story (stack trajectory, what Gary did to you ten hands ago).
- **Opponent context** — bots are stable identities, so "my history vs. Wade" is a clean lookup: every recorded hand with Wade seated, aggregated into tendencies and results.
- **Situational context** — filters over the log: position, pot size, action faced, tier.

### 7.3 V1 review surface (deliberately small)

1. **Session review** — scroll the hands of a session; tap any hand to replay it through the table UI exactly as it happened.
2. **Per-bot pages** — each character's profile shows your lifetime results and hand history against them, beside their personality blurb.

Everything more ambitious (leak detection, spot filtering, "you overfold to Jenny") is a future query over data being collected from day one — explicitly out of v1.

## 8. Accounts & Persistence

- Sign-in required; bankroll, hand history, and settings sync across devices (start on the phone, continue on the laptop).
- Initially a single-user product in practice, but built as ordinary multi-account auth from the start — no shortcuts that would need undoing.
- Virtual chips only, no cash value, no purchases in v1. This is a game and training product, not gambling.

## 9. Design Principles

1. **One number does everything.** Bankroll is score, gate, and progression. Resist adding parallel currencies or meters.
2. **The engine must be beyond reproach.** Correct hand evaluation, side pots, blinds, and action rules — always. The moment the poker feels wrong, the chips stop mattering.
3. **Bots are characters.** Identity in the art, and in the play. Never five reskins of the same script at one table.
4. **Calm, legible, restrained UI.** Dark, clean, few screens. Do the simple things extremely well; add nothing that doesn't earn its place.
5. **Record now, surface later.** Data completeness is a day-one requirement; review features grow over time.

## 10. Architecture & Stack

- **App:** Next.js + TypeScript + React, ShadCN/UI for chrome (dialogs, settings, profiles); the table itself is custom UI. One responsive web app across phone, tablet, and desktop.
- **Poker engine:** a pure TypeScript package — game state in, legal actions and events out. No rendering, no I/O, no timers. Bot personality profiles are configs consumed by this package. This purity is what makes it exhaustively testable and future-proof.
- **Game execution:** entirely client-side in v1. Bots-only and no real money means no server authority is needed; the browser runs the engine and syncs completed hands and bankroll changes to the backend. If human multiplayer ever arrives, the pure engine package moves server-side without a rewrite — that is the one door deliberately left open.
- **Backend:** Supabase — Postgres via Drizzle ORM, and Supabase Auth for cross-device sign-in. Tables (indicative): users/bankroll, sessions, hands (setup snapshot + event list as JSONB, indexed by session and seated bots), bot catalog (profiles + metadata).
- **Testing:** Vitest for the engine (hand evaluation, pot math, action legality — exhaustively) and unit-level UI logic; Playwright for end-to-end flows (sign in, buy in, play hands, leave, bankroll updates, replay a hand).
- **Not in the stack for v1:** Redis/KV (no live shared state to justify it), any game server, any real-money infrastructure.

## 11. V1 Scope

**In:**

- 6-max NLHE cash against bots; 8-table ladder as specified
- Bankroll/table-stack economy; $500 welcome, $50 daily bonus
- 8 tiers × ~8 characters with profiles, art, distinct play
- Full hand recording; session review with replay; per-bot history pages
- Accounts with cross-device sync

**Out (explicitly deferred, with the door left open):**

- Human multiplayer — deferred; pure engine package keeps it possible
- XP / levels / cosmetics — deferred; lifetime stats (already collected) are its future substrate
- Heads-up and other formats — deferred; trivial for the engine when wanted
- Advanced analytics and leak detection — future queries over day-one data
- LLM-generated table chat — garnish, later, without touching the engine
- Purchases, monetization — not in scope

## 12. Name Candidates

For reaction, not decision — the working title can settle late:

- **Felt** — the table itself; short, clean, ownable.
- **Heater** — poker slang for a hot streak; energetic, memorable.
- **Table Stakes** — the actual rule the economy is built on; double meaning.
- **The Ladder** — names the progression loop itself.
- **Run It** — poker slang ("run it twice"); imperative, punchy.

---

*End of document. Open items for the owner: final name, table-name theming, art direction reference for the character illustrations.*
