import { getStore } from "../store";

/**
 * Called once a day by the cron in vercel.json. The Supabase project is on the free plan, which pauses a project
 * that sees no activity for about a week, and a paused project means a dead game for whoever opens the link next.
 * One read through the store and one request to the auth service count as activity for both.
 *
 * Open to anyone on purpose: it reads one row that does not exist and returns nothing about anybody.
 */
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const store = await getStore();
  await store.getAccount("keepalive");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const auth = url && key ? (await fetch(`${url}/auth/v1/health`, { headers: { apikey: key }, cache: "no-store" })).status : undefined;
  return Response.json({ ok: true, auth });
}
