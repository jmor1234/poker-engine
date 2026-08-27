import { open } from "./actions";
import { currentUserId, signIn, signOut } from "./auth";
import { Lobby } from "./lobby/Lobby";
import { Table } from "./table/Table";

/** Error codes the sign-in redirect can carry. The URL never supplies text, only a key into this table. */
const ERRORS: Record<string, string> = {
  signin: "That email and password did not match.",
};

export default async function Page({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const userId = await currentUserId();
  if (!userId) return <SignIn code={(await searchParams).error} />;
  try {
    const { account, session } = await open();
    // The one place the two screens meet: a sitting or the ladder, decided on the server from stored state.
    return session ? <Table account={account} session={session} signOut={signOut} /> : <Lobby account={account} signOut={signOut} />;
  } catch (e) {
    // The store or the rebuilt sitting refused. Say so on the page; signing out is the one move that always works.
    return (
      <main>
        <p role="alert">{e instanceof Error ? e.message : String(e)}</p>
        <form action={signOut}>
          <button type="submit">Sign out</button>
        </form>
      </main>
    );
  }
}

/** Sign-in only. The one account is made by hand in the Supabase dashboard, so the welcome gift cannot be farmed. */
function SignIn({ code }: { code: string | undefined }) {
  // hasOwn, not a plain lookup: `?error=__proto__` must fall through to the default text, not to an inherited value.
  const message = code === undefined ? undefined : Object.hasOwn(ERRORS, code) ? ERRORS[code] : "Sign-in failed. Try again.";
  return (
    <main>
      <form action={signIn}>
        <label>
          Email
          <input type="email" name="email" autoComplete="email" required />
        </label>
        <label>
          Password
          <input type="password" name="password" autoComplete="current-password" required />
        </label>
        <button type="submit">Sign in</button>
      </form>
      {message ? <p role="alert">{message}</p> : null}
    </main>
  );
}
