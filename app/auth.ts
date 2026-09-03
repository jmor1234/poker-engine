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

/** The signed-in user id, or undefined. `getClaims` verifies the token's signature; reading the stored session would not. */
export async function currentUserId(): Promise<string | undefined> {
  const supabase = await client();
  const { data } = await supabase.auth.getClaims();
  const sub = data?.claims.sub;
  if (sub === undefined) return undefined;
  assertUserId(sub);
  return sub;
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

export async function signUp(form: FormData): Promise<void> {
  "use server";
  const supabase = await client();
  // No options object, so the confirmation link goes to the project's Site URL, which no user input can reach.
  const { data, error } = await supabase.auth.signUp({
    email: String(form.get("email") ?? ""),
    password: String(form.get("password") ?? ""),
  });
  // A weak password, a bad address, a rate limit. An already-registered address is not one of these: it lands on the
  // same notice as a fresh address, or the form is an oracle for whether an account exists.
  if (error && error.code !== "user_already_exists" && error.code !== "email_exists") redirect("/?error=signup");
  // With Confirm email off, Supabase hands back a session for an address nobody has proved they own. It is not kept,
  // so the outcome is the same notice whatever the dashboard says, and sign-in is the one door into an account.
  if (data.session) await supabase.auth.signOut();
  redirect("/?notice=confirm");
}

export async function signOut(): Promise<void> {
  "use server";
  const supabase = await client();
  await supabase.auth.signOut();
  redirect("/");
}
