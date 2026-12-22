import { aiSearch } from "@/lib/ai";
import { normalizeBarcode } from "@/lib/barcode";
import { SEARCH_VERSION } from "@/lib/lookup";
import { hasTellingWord } from "@/lib/product-name";
import { rules } from "@/lib/rules";
import { store } from "@/lib/store";
import { judge } from "@/lib/verdict";
import { nameSearch, toMatch, type NameMatch } from "@/lib/web";

export const maxDuration = 300; // The AI search reads several pages.

const MAX_LENGTH = 120;

/**
 * Finds products that fit a name the person typed. The best comes first, and they say if it is the right one. With `deep` and the
 * barcode, the AI searches. Without a barcode, `deep` is empty. A find is saved for others only when its page shows the barcode, because a wrong
 * name would give everyone the wrong ingredients.
 */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const name = (query.get("q") ?? "").trim();
  if (name.length > MAX_LENGTH || !hasTellingWord(name)) return Response.json({ error: "invalid_name" }, { status: 400 });
  const deep = query.get("deep");
  const barcode = deep ? normalizeBarcode(deep) : null;
  if (deep && !barcode) return Response.json({ error: "invalid_barcode" }, { status: 400 });
  try {
    let found;
    if (deep !== null) {
      if (!aiSearch) return Response.json({ matches: [], ai: false });
      const results = await aiSearch(barcode, { name, brand: null });
      const sure = results.filter((result) => result.web === "barcode");
      if (barcode && sure.length > 0) {
        await store?.put(barcode, sure, SEARCH_VERSION, true).catch((error) => console.error("Saving product failed", error));
      }
      // The app shows the first one, so those that surely fit go before the others.
      found = [...results.filter((result) => result.web !== "maybe"), ...results.filter((result) => result.web === "maybe")].map(toMatch);
    } else {
      if (!nameSearch) return Response.json({ error: "search_unavailable" }, { status: 503 });
      found = await nameSearch(name);
    }
    const matches: NameMatch[] = found.map((match) => ({ ...match, verdict: judge(match.ingredients, rules) }));
    console.log("Name search", JSON.stringify({ name, barcode, matches: matches.map(({ url, verdict }) => `${verdict.status} ${url}`) }));
    return Response.json({ matches, ai: aiSearch !== null });
  } catch (error) {
    console.error("Name search failed", error);
    return Response.json({ error: "search_unavailable" }, { status: 503 });
  }
}
