import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { assertUserId } from "../src/account";

/**
 * The Supabase client for this request, reading and writing the request's cookies. Env is read here rather than at
 * module load so a build needs no Supabase project.
 */
async function client() {
  const jar = await cookies();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be set");
  return createServerClient(url, key, {
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (written) => {
        // Cookies are writable in a server action and read-only during a render. A refresh that lands in a render is
        // dropped here and redone by the next action; the cost is a sign-in form after the access token expires.
        try {
          for (const { name, value, options } of written) jar.set(name, value, options);
        } catch {
          return;
        }
      },
    },
  });
}

/**
 * The signed-in user, or undefined. `getClaims` verifies the token's signature; reading the stored session would not.
 * A guest is a Supabase anonymous user: a real account with a real id and bankroll, reachable only from the browser
 * that holds its session until an email and password are attached to it.
 */
export async function currentUser(): Promise<{ id: string; guest: boolean } | undefined> {
  const supabase = await client();
  const { data } = await supabase.auth.getClaims();
  const sub = data?.claims.sub;
  if (sub === undefined) return undefined;
  assertUserId(sub);
  return { id: sub, guest: data?.claims.is_anonymous === true };
}

export async function currentUserId(): Promise<string | undefined> {
  return (await currentUser())?.id;
}

/** Every action starts here. The user id comes from the verified token and from nowhere else. */
export async function requireUserId(): Promise<string> {
  const userId = await currentUserId();
  if (!userId) throw new Error("not signed in");
  return userId;
}

export async function signIn(form: FormData): Promise<void> {
  "use server";
  const supabase = await client();
  const { error } = await supabase.auth.signInWithPassword({
    email: String(form.get("email") ?? ""),
    password: String(form.get("password") ?? ""),
  });
  // A short code, never the provider's text: the page maps codes to fixed strings, so nothing from the URL is rendered.
  if (error) redirect("/?error=signin");
  redirect("/");
}

/**
 * One click to a seat: no email, no password. A browser that already holds a session keeps it, since a second guest
 * would strand the first one's chips.
 */
export async function playAsGuest(): Promise<void> {
  "use server";
  if (!(await currentUserId())) {
    const supabase = await client();
    const { error } = await supabase.auth.signInAnonymously();
    if (error) redirect("/?error=guest");
  }
  redirect("/");
}

/** Shorter than this and Supabase refuses the password; checked here so a refusal cannot land between two writes. */
const MIN_PASSWORD = 6;

export async function signUp(form: FormData): Promise<void> {
  "use server";
  const supabase = await client();
  // No options object, so any confirmation link goes to the project's Site URL, which no user input can reach.
  const { data, error } = await supabase.auth.signUp({
    email: String(form.get("email") ?? ""),
    password: String(form.get("password") ?? ""),
  });
  // The project runs with Confirm email off, so a new account is signed in at once and play starts. With it off
  // Supabase's own endpoint says whether an address is registered, so this form saying so tells nobody anything new.
  if (error) redirect(error.code === "user_already_exists" || error.code === "email_exists" ? "/?error=exists" : "/?error=signup");
  // Confirm email turned back on in the dashboard: there is no session until the link is clicked, and the page says so.
  if (!data.session) redirect("/?notice=confirm");
  redirect("/");
}

/**
 * A guest attaches an email and a password to the account they are already playing on. The user id does not change,
 * so the bankroll, the open sitting and the hand history carry over untouched.
 */
export async function keepAccount(form: FormData): Promise<void> {
  "use server";
  await requireUserId();
  const email = String(form.get("email") ?? "");
  const password = String(form.get("password") ?? "");
  if (password.length < MIN_PASSWORD) redirect("/?error=keep");
  const supabase = await client();
  const { error: emailError } = await supabase.auth.updateUser({ email });
  if (emailError) redirect(emailError.code === "email_exists" ? "/?error=taken" : "/?error=keep");
  const { error: passwordError } = await supabase.auth.updateUser({ password });
  if (passwordError) redirect("/?error=keep");
  // The token in hand still says anonymous until it is reissued.
  await supabase.auth.refreshSession();
  redirect("/?notice=kept");
}

export async function signOut(): Promise<void> {
  "use server";
  const supabase = await client();
  await supabase.auth.signOut();
  redirect("/");
}
