import { currentUserId, signIn, signOut } from "./auth";

export default async function Page({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const userId = await currentUserId();
  if (!userId) return <SignIn error={(await searchParams).error} />;
  return (
    <main>
      <p>Signed in.</p>
      <form action={signOut}>
        <button type="submit">Sign out</button>
      </form>
    </main>
  );
}

/** Sign-in only. The one account is made by hand in the Supabase dashboard, so the welcome gift cannot be farmed. */
function SignIn({ error }: { error: string | undefined }) {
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
      {error ? <p role="alert">{error}</p> : null}
    </main>
  );
}
