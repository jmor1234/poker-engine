import { open } from "./actions";
import { currentUserId, signIn, signOut, signUp } from "./auth";
import { errorText } from "./format";
import { Lobby } from "./lobby/Lobby";
import { Table } from "./table/Table";

type Param = string | string[] | undefined;
/** A repeated query key arrives as an array; that is nobody's code, so it reads as none. */
const one = (value: Param) => (Array.isArray(value) ? undefined : value);

export default async function Page({ searchParams }: { searchParams: Promise<{ error?: Param; notice?: Param }> }) {
  const userId = await currentUserId();
  if (!userId) {
    const { error, notice } = await searchParams;
    return <SignIn code={one(error)} notice={one(notice)} />;
  }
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

/** Sign in, or create an account, confirmed by email. */
function SignIn({ code, notice }: { code: string | undefined; notice: string | undefined }) {
  const message = errorText(code);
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
        <button type="submit" formAction={signUp}>
          Create account
        </button>
      </form>
      {message ? <p role="alert">{message}</p> : null}
      {!message && notice === "confirm" ? <p role="status">Check your email for a confirmation link. Sign in after you have clicked it.</p> : null}
    </main>
  );
}
