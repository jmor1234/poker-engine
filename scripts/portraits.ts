/**
 * Generate the cast's faces from `art/portraits.md`: one image per character. The full-size original goes to
 * `art/faces/<id>.png` (gitignored, 1.5 MB each) and the face the app serves to `public/faces/<id>.webp` at 256 px.
 * A character whose original exists is not generated again, only resized, so delete the original to redo a face.
 *
 *   node --experimental-strip-types scripts/portraits.ts [--limit N] [id ...]
 *
 * Reads OPENAI_API_KEY from .env.local. Fifty-four faces at medium quality cost a few dollars.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { config } from "dotenv";
import OpenAI from "openai";
import sharp from "sharp";
import { CASTS } from "../src/bots/cast.ts";

config({ path: ".env.local", quiet: true });

const MODEL = "gpt-image-1.5";
const SRC = "art/faces";
const OUT = "public/faces";
const SIZE = 256;

interface Portrait {
  id: string;
  name: string;
  prompt: string;
}

/** Each character is a `### Name (bot-id)` heading followed by one fenced block holding the whole prompt. */
function parse(markdown: string): Portrait[] {
  const out: Portrait[] = [];
  const re = /^### (.+?) \((bot-[a-z]+)\)\s*\n\s*```\n([\s\S]*?)\n```/gm;
  for (const [, name, id, prompt] of markdown.matchAll(re)) out.push({ name: name ?? "", id: id ?? "", prompt: (prompt ?? "").trim() });
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const limitAt = args.indexOf("--limit");
  const limit = limitAt >= 0 ? Number(args[limitAt + 1]) : Infinity;
  const ids = args.filter((a, i) => a !== "--limit" && (limitAt < 0 || i !== limitAt + 1));

  const castTotal = Object.values(CASTS).reduce((n, cast) => n + cast.length, 0);
  const all = parse(readFileSync("art/portraits.md", "utf8"));
  if (all.length !== castTotal) throw new Error(`expected ${castTotal} prompts, parsed ${all.length}`);
  const wanted = ids.length ? all.filter((p) => ids.includes(p.id)) : all;
  const missing = wanted.filter((p) => !existsSync(`${SRC}/${p.id}.png`));
  const todo = missing.slice(0, limit);
  console.log(`${wanted.length} wanted, ${wanted.length - missing.length} originals on disk, generating ${todo.length}`);

  mkdirSync(SRC, { recursive: true });
  mkdirSync(OUT, { recursive: true });
  const client = new OpenAI();
  for (const p of todo) {
    const started = Date.now();
    const result = await client.images.generate({ model: MODEL, prompt: p.prompt, size: "1024x1024", quality: "medium", output_format: "png", n: 1 });
    const b64 = result.data?.[0]?.b64_json;
    if (!b64) throw new Error(`${p.id}: no image in the answer`);
    writeFileSync(`${SRC}/${p.id}.png`, Buffer.from(b64, "base64"));
    console.log(`${p.id} (${p.name}) ${((Date.now() - started) / 1000).toFixed(1)}s`);
  }

  // Every original that has no served face yet, whether generated now or earlier.
  let resized = 0;
  for (const p of wanted) {
    const src = `${SRC}/${p.id}.png`;
    const out = `${OUT}/${p.id}.webp`;
    if (!existsSync(src) || existsSync(out)) continue;
    await sharp(src).resize(SIZE, SIZE).webp({ quality: 82 }).toFile(out);
    resized += 1;
  }
  console.log(`${resized} faces written to ${OUT}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
