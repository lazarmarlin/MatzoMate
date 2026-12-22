import { rules } from "@/lib/rules";
import { hasTellingWord } from "@/lib/product-name";
import { judge } from "@/lib/verdict";
import { nameSearch, type NameMatch } from "@/lib/web";

export const maxDuration = 30;

const MAX_LENGTH = 120;

/**
 * Finds products that fit a name the person typed. They pick the right one themselves.
 * Nothing is saved for others, because a wrong name would give everyone the wrong ingredients.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { name?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (name.length > MAX_LENGTH || !hasTellingWord(name)) return Response.json({ error: "invalid_name" }, { status: 400 });
  if (!nameSearch) return Response.json({ error: "search_unavailable" }, { status: 503 });
  try {
    const found = await nameSearch(name);
    const matches: NameMatch[] = found.map((match) => ({ ...match, verdict: judge(match.ingredients, rules) }));
    return Response.json({ matches });
  } catch (error) {
    console.error("Name search failed", error);
    return Response.json({ error: "search_unavailable" }, { status: 503 });
  }
}
