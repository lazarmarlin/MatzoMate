import { aiSearch } from "@/lib/ai";
import { normalizeBarcode } from "@/lib/barcode";
import { limitAnswer, limited, limiter, LimitReached } from "@/lib/limits";
import { findByName } from "@/lib/names";
import { hasTellingWord } from "@/lib/product-name";
import { rules } from "@/lib/rules";
import { store } from "@/lib/store";
import { judge } from "@/lib/verdict";
import { nameSearch, toMatch, type NameMatch } from "@/lib/web";

export const maxDuration = 300; // The AI search reads several pages.

const MAX_LENGTH = 120;

/**
 * Finds products that fit a name the person typed or photographed. The best comes first, and they say if it is the
 * right one. `deep` runs the AI search; it holds the barcode, or nothing when there is none.
 */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const name = (query.get("q") ?? "").trim();
  if (name.length > MAX_LENGTH || !hasTellingWord(name)) return Response.json({ error: "invalid_name" }, { status: 400 });
  const deep = query.get("deep");
  const barcode = deep ? normalizeBarcode(deep) : null;
  if (deep && !barcode) return Response.json({ error: "invalid_barcode" }, { status: 400 });
  const spend = limiter(request);
  try {
    if (deep !== null && !aiSearch) return Response.json({ matches: [], ai: false });
    if (deep === null && !nameSearch) return Response.json({ error: "search_unavailable" }, { status: 503 });
    const { results, usedAI, saved } = await findByName(name, { barcode, deep: deep !== null, search: limited(nameSearch, spend, "web") ?? (async () => []), ai: limited(aiSearch, spend, "ai"), store });
    const matches: NameMatch[] = results.map(toMatch).map((match) => ({ ...match, verdict: judge(match.ingredients, rules) }));
    console.log("Name search", JSON.stringify({ name, barcode, deep: deep !== null, saved, matches: matches.map(({ url, verdict }) => `${verdict.status} ${url}`) }));
    // For a normal search, `ai` says if the AI could still find more.
    return Response.json({ matches, ai: aiSearch !== null && (deep !== null || !usedAI) });
  } catch (error) {
    if (error instanceof LimitReached) return limitAnswer();
    console.error("Name search failed", error);
    return Response.json({ error: "search_unavailable" }, { status: 503 });
  }
}
