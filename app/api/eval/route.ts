// Temporary: measures the search on many barcodes. Nothing is saved.
import { lookup } from "@/lib/lookup";
import { rules } from "@/lib/rules";
import { openFoodFacts, usda } from "@/lib/sources";
import { findIngredients } from "@/lib/page";
import { search, webSearch } from "@/lib/web";

export const maxDuration = 60;

const near = (text: string, size: number) => [...text.matchAll(/ingredients?/gi)].slice(0, 3)
  .map((m) => JSON.stringify(text.slice(Math.max(0, m.index - 30), m.index + size))).join(" ~ ");

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const query = params.get("near"); // Pages that mention ingredients but gave no list.
  if (query) {
    const pages = await search(query);
    return new Response(pages.filter((page) => !findIngredients(page.raw_content ?? "") && /ingredients?/i.test(page.raw_content ?? ""))
      .map((page) => `${page.url.slice(0, 80)} | ${page.title.slice(0, 60)} | ${near(page.raw_content!, 220)}`).join("\n"));
  }
  const skip = params.has("webonly"); // Hide the databases' ingredients, to compare them with what the web says.
  const codes = (params.get("codes") ?? "").split(",").slice(0, 12);
  const lines = await Promise.all(codes.map(async (code) => {
    const truth: string[] = [];
    const wrap = (source: typeof usda) => async (barcode: string) => {
      const found = await source(barcode).catch((error) => { truth.push(`ERR ${error}`); return null; });
      if (found?.ingredients) truth.push(found.ingredients);
      return found && skip ? { ...found, ingredients: null } : found;
    };
    try {
      const r = await lookup(code, { rules, sources: [wrap(openFoodFacts), wrap(usda)], web: webSearch, store: null });
      const list = r.ingredients.map((item) => item.text).join(", ").slice(0, 110);
      const maybe = (r.matches ?? []).map((m) => `${m.name.slice(0, 60)} @${m.source}`).join(" ; ");
      return `${code} ${r.brand ?? "-"} | ${r.name} => ${r.status} ${r.web ?? (r.source && list ? "db" : "")} ${r.web ? r.url?.slice(0, 90) : ""} [${list}]${skip || truth[0]?.startsWith("ERR") ? ` TRUTH[${truth[0]?.slice(0, 110)}]` : ""}${maybe ? ` MAYBE ${maybe}` : ""}`;
    } catch (error) {
      return `${code} ERROR ${error}`;
    }
  }));
  return new Response(lines.join("\n"));
}
