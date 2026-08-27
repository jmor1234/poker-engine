"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Account } from "../../src/account";
import { buyInRange, LADDER } from "../../src/ladder";
import { open, sit } from "../actions";
import { cents, dollars, messageOf } from "../format";

/**
 * The ladder is the game: the bankroll, then eight rungs top to bottom with their price on them. A rung the roll
 * cannot reach is dimmed and still shows its minimum, so the next one is always in sight.
 *
 * No sitting is held here. A successful `sit` refreshes the page, which re-reads on the server and renders the table;
 * this component's only state is which card is open and what is typed in it.
 */
export function Lobby({ account, signOut }: { account: Account; signOut: () => Promise<void> }) {
  const router = useRouter();
  const [openTable, setOpenTable] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function onPick(tableId: string, top: number) {
    setOpenTable((current) => (current === tableId ? null : tableId));
    setTyped((top / 100).toFixed(2));
  }

  async function onSit(tableId: string, amount: number) {
    setBusy(true);
    setError(null);
    try {
      await sit(tableId, amount);
      // Left busy on purpose: the refresh re-reads the sitting and this screen is replaced by the table.
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }

  async function onReload() {
    setBusy(true);
    try {
      await open();
      router.refresh();
      setError(null);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="screen">
      <header className="bar">
        <div className="bar-left">
          <span className="roll-label">Bankroll</span>
          <span className="roll">{dollars(account.bankroll)}</span>
        </div>
        <div className="bar-right">
          <form action={signOut}>
            <button type="submit">Sign out</button>
          </form>
        </div>
      </header>

      {error ? (
        <p className="alert" role="alert">
          {error}
          <button type="button" onClick={() => void onReload()} disabled={busy}>
            Reload
          </button>
        </p>
      ) : null}

      <ul className="ladder">
        {LADDER.map((table) => {
          const { min, max } = buyInRange(table);
          const top = Math.min(max, account.bankroll);
          const live = account.bankroll >= min;
          const expanded = openTable === table.id;
          return (
            <li key={table.id} className={`rung${live ? "" : " locked"}${expanded ? " open" : ""}`}>
              <RungFace table={table} live={live} expanded={expanded} min={min} max={max} onPick={() => onPick(table.id, top)} />
              {expanded ? (
                <div className="buyin">
                  <input
                    type="number"
                    step="0.01"
                    min={(min / 100).toFixed(2)}
                    max={(top / 100).toFixed(2)}
                    value={typed}
                    aria-label={`buy-in at ${table.name}, in dollars`}
                    onChange={(e) => setTyped(e.target.value)}
                  />
                  <button type="button" className="primary" onClick={() => void onSit(table.id, cents(typed, min, top))} disabled={busy}>
                    Sit for {dollars(cents(typed, min, top))}
                  </button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </main>
  );
}

function RungFace({
  table,
  live,
  expanded,
  min,
  max,
  onPick,
}: {
  table: (typeof LADDER)[number];
  live: boolean;
  expanded: boolean;
  min: number;
  max: number;
  onPick: () => void;
}) {
  const face = (
    <>
      <span className="rung-name">{table.name}</span>
      <span className="rung-blinds">
        {dollars(table.smallBlind)} / {dollars(table.bigBlind)}
      </span>
      <span className="rung-price">{live ? `Buy in ${dollars(min)} to ${dollars(max)}` : `Min buy-in ${dollars(min)}`}</span>
    </>
  );
  if (!live) return <div className="rung-face">{face}</div>;
  return (
    <button type="button" className="rung-face" aria-expanded={expanded} onClick={onPick}>
      {face}
    </button>
  );
}
