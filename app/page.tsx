import { open } from "./actions";
import { currentUser, keepAccount, playAsGuest, signIn, signOut, signUp } from "./auth";
import { errorText, noticeText } from "./format";
import { Lobby } from "./lobby/Lobby";
import { Table } from "./table/Table";

type Param = string | string[] | undefined;
/** A repeated query key arrives as an array; that is nobody's code, so it reads as none. */
const one = (value: Param) => (Array.isArray(value) ? undefined : value);

export default async function Page({ searchParams }: { searchParams: Promise<{ error?: Param; notice?: Param }> }) {
  const user = await currentUser();
  const { error, notice } = await searchParams;
  if (!user) return <SignIn code={one(error)} notice={one(notice)} />;
  try {
    const { account, session } = await open();
    // The one place the two screens meet: a sitting or the ladder, decided on the server from stored state.
    return session ? (
      <Table account={account} session={session} signOut={signOut} guest={user.guest} />
    ) : (
      <Lobby
        account={account}
        signOut={signOut}
        // A guest's only key to the account is this browser, so the lobby offers to attach an email to it.
        keepAccount={user.guest ? keepAccount : undefined}
        alert={errorText(one(error))}
        notice={noticeText(one(notice))}
      />
    );
  } catch (e) {
    // The store or the rebuilt sitting refused. Say so on the page; signing out is the one move that always works.
    return (
      <main className="screen narrow">
        <p className="alert" role="alert">
          {e instanceof Error ? e.message : String(e)}
        </p>
        <form action={signOut}>
          <button type="submit" className="full">
            Sign out
          </button>
        </form>
      </main>
    );
  }
}

/** Play at once as a guest, or sign in to an account, or create one. No step waits on an email. */
function SignIn({ code, notice }: { code: string | undefined; notice: string | undefined }) {
  const message = errorText(code);
  const note = noticeText(notice);
  return (
    <main className="screen narrow">
      <div>
        <h1 className="wordmark">Bot-Ladder Poker</h1>
        <p className="tagline">Hold&apos;em against characters. Play chips, real reads.</p>
      </div>
      <form action={playAsGuest} className="auth-form">
        <button type="submit" className="primary">
          Play now
        </button>
        <p className="hint">No sign-up. Your play chips are saved on this device.</p>
      </form>
      <p className="divider">or use an account</p>
      <form action={signIn} className="auth-form">
        <label className="field">
          Email
          <input type="email" name="email" autoComplete="email" required />
        </label>
        <label className="field">
          Password
          <input type="password" name="password" autoComplete="current-password" required />
        </label>
        <button type="submit" className="neutral">
          Sign in
        </button>
        <button type="submit" formAction={signUp}>
          Create account
        </button>
      </form>
      {message ? (
        <p className="alert" role="alert">
          {message}
        </p>
      ) : null}
      {!message && note ? (
        <p className="hint" role="status">
          {note}
        </p>
      ) : null}
    </main>
  );
}
