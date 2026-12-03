"use client";

import { useRouter } from "next/navigation";
import { type CSSProperties, Fragment, useState } from "react";
import type { Account } from "../../src/account";
import { buyInRange, LADDER, TOURNAMENTS } from "../../src/ladder";
import { open, sit } from "../actions";
import { cents, dollars, messageOf, whole } from "../format";

/** Overview section 4's four groups, in ladder order, two rooms each. Position is the key; `LADDER` does not change. */
const GROUPS = ["Low Stakes", "Mid Stakes", "High Stakes", "Elite"];

/**
 * One chip colour per rung and the rim around it, in ladder order: grey-white at the Kitchen up to black with a gold
 * rim at Nosebleeds. This is the cheapest form of the spec's per-table chip art, and where the art will replace it.
 */
const CHIP_COLOURS: readonly (readonly [chip: string, rim: string])[] = [
  ["#d8d5cb", "rgba(255,255,255,.14)"],
  ["#c53339", "rgba(255,255,255,.14)"],
  ["#2f6ed2", "rgba(255,255,255,.14)"],
  ["#2f9e5b", "rgba(255,255,255,.14)"],
  ["#7a4bc6", "rgba(255,255,255,.14)"],
  ["#e0b23c", "rgba(255,255,255,.14)"],
  ["#c2762c", "rgba(255,255,255,.14)"],
  ["#1c1c20", "#f0c04a"],
];

/** One shared chip colour for the three sit-and-gos: they are not paired into `GROUPS`/`CHIP_COLOURS`'s eight-table
 * positions, so one distinct token stands in for per-table art until the sit-and-go gets its own. */
const SNG_CHIP: readonly [chip: string, rim: string] = ["#7a1f2b", "#f0c04a"];

/**
 * The ladder is the game: the bankroll, then eight rooms in two columns under their group heading, each with its
 * price on it. A room the roll cannot reach is locked and still shows its minimum, so the next one is always in sight.
 *
 * No sitting is held here. A successful `sit` refreshes the page, which re-reads on the server and renders the table;
 * this component's only state is which card is open and what is typed in it.
 */
export function Lobby({
  account,
  signOut,
  keepAccount,
  alert,
  notice,
}: {
  account: Account;
  signOut: () => Promise<void>;
  /** Present for a guest: attaches an email and password to the account being played. */
  keepAccount?: ((form: FormData) => Promise<void>) | undefined;
  /** Fixed texts for the outcome of saving the account, chosen on the server. */
  alert?: string | undefined;
  notice?: string | undefined;
}) {
  const router = useRouter();
  // The form opens itself when the last attempt to save was refused, so the message sits beside its fields.
  const [saving, setSaving] = useState(alert !== undefined && keepAccount !== undefined);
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
    <main className="screen lobby">
      <header className="bar">
        <div className="bar-left">
          <span className="roll-label">Bankroll</span>
          <span className="roll">{dollars(account.bankroll)}</span>
        </div>
        <div className="bar-right">
          <a href="/history" className="small">
            History
          </a>
          {keepAccount ? (
            // A guest has no Sign out: it would throw the account away. Saving it comes first.
            <button type="button" className="small" aria-expanded={saving} onClick={() => setSaving((v) => !v)}>
              Save account
            </button>
          ) : (
            <form action={signOut}>
              <button type="submit" className="small">
                Sign out
              </button>
            </form>
          )}
        </div>
      </header>

      {keepAccount && saving ? (
        <form action={keepAccount} className="keep">
          <p className="hint">
            You are playing as a guest, so your chips live on this device. Add an email and password to sign in anywhere.
          </p>
          <label className="field">
            Email
            <input type="email" name="email" autoComplete="email" required />
          </label>
          <label className="field">
            Password
            <input type="password" name="password" autoComplete="new-password" minLength={6} required />
          </label>
          <button type="submit" className="primary">
            Save account
          </button>
          {alert ? (
            <p className="alert" role="alert">
              {alert}
            </p>
          ) : null}
        </form>
      ) : null}

      {notice ? (
        <p className="hint saved" role="status">
          {notice}
        </p>
      ) : null}

      {error ? (
        <p className="alert" role="alert">
          {error}
          <button type="button" className="small" onClick={() => void onReload()} disabled={busy}>
            Reload
          </button>
        </p>
      ) : null}

      <div className="ladder">
        {LADDER.map((table, i) => {
          const { min, max } = buyInRange(table);
          const top = Math.min(max, account.bankroll);
          const live = account.bankroll >= min;
          const expanded = openTable === table.id;
          const [chip, rim] = CHIP_COLOURS[i] ?? ["#d8d5cb", "rgba(255,255,255,.14)"];
          return (
            <Fragment key={table.id}>
              {i % 2 === 0 ? <h2 className="group">{GROUPS[Math.floor(i / 2)]}</h2> : null}
              <section className={`room${live ? "" : " locked"}${expanded ? " open" : ""}`}>
                <span className="disc" style={{ "--chip": chip, "--rim": rim } as CSSProperties} aria-hidden="true" />
                <span className="room-name">{table.name}</span>
                <span className="room-blinds">
                  {whole(table.smallBlind)} / {whole(table.bigBlind)}
                </span>
                <span className="room-price">
                  {live ? `Buy-in ${whole(min)} – ${whole(max)}` : `Min buy-in ${whole(min)}`}
                </span>
                {live ? (
                  <button type="button" className="neutral full" aria-expanded={expanded} onClick={() => onPick(table.id, top)}>
                    {expanded ? "Close" : "Join"}
                  </button>
                ) : (
                  <button type="button" className="full locked-pill" disabled>
                    Locked
                  </button>
                )}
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
              </section>
            </Fragment>
          );
        })}
      </div>

      <h2 className="group">Sit &amp; Go</h2>
      <div className="ladder">
        {TOURNAMENTS.map((table) => {
          const buyIn = table.sng!.buyIn;
          const live = account.bankroll >= buyIn;
          return (
            <section key={table.id} className={`room${live ? "" : " locked"}`}>
              <span className="disc" style={{ "--chip": SNG_CHIP[0], "--rim": SNG_CHIP[1] } as CSSProperties} aria-hidden="true" />
              <span className="room-name">{table.name}</span>
              <span className="room-blinds">Buy-in {whole(buyIn)}</span>
              <span className="room-price">Winner takes {whole(buyIn * 6)}</span>
              {live ? (
                <button type="button" className="neutral full" onClick={() => void onSit(table.id, buyIn)} disabled={busy}>
                  Join
                </button>
              ) : (
                <button type="button" className="full locked-pill" disabled>
                  Locked
                </button>
              )}
            </section>
          );
        })}
      </div>
    </main>
  );
}
