import { findIngredients, hasBarcode, isCatalog, productTitle, urlHasBarcode } from "./page";
import type { SourceResult } from "./sources";

const TIMEOUT_MS = 15_000;
const MAX_PAGES = 4;

interface Page {
  url: string;
  title: string;
  content?: string | null;
  raw_content?: string | null;
}

async function search(query: string): Promise<Page[]> {
  // Each search costs one Tavily credit.
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.TAVILY_API_KEY}` },
    body: JSON.stringify({
      query,
      max_results: 20,
      include_raw_content: "text",
      exclude_domains: ["openfoodfacts.org"], // Already asked directly.
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Web search answered ${response.status}`);
  return ((await response.json()) as { results?: Page[] }).results ?? [];
}

function readPages(pages: Page[], barcode: string) {
  const matching = pages.filter((page) =>
    urlHasBarcode(page.url, barcode) || hasBarcode(`${page.title}\n${page.content ?? ""}\n${page.raw_content ?? ""}`, barcode));
  const results = matching.flatMap((page): SourceResult[] => {
    const text = page.raw_content ?? "";
    const ingredients = isCatalog(text) ? null : findIngredients(text);
    if (!ingredients || !/^https?:/.test(page.url)) return [];
    return [{
      source: new URL(page.url).hostname.replace(/^www\./, ""),
      url: page.url,
      name: productTitle(page.title),
      brand: null,
      ingredients,
      web: true,
    }];
  });
  const named = matching.find((page) => !isCatalog(page.raw_content ?? ""));
  return { results: results.slice(0, MAX_PAGES), name: named ? productTitle(named.title) : null };
}

/**
 * Looks for product pages that show this exact barcode and an ingredient list.
 * If the barcode alone finds only a name, searches once more with that name.
 */
export async function searchWeb(barcode: string, knownName: string | null): Promise<SourceResult[]> {
  const code = barcode.length === 13 && barcode.startsWith("0") ? barcode.slice(1) : barcode;
  const first = readPages(await search(`${knownName ?? ""} UPC ${code} ingredients`.trim()), barcode);
  if (first.results.length > 0) return first.results;

  const name = knownName ?? first.name;
  if (!name) return [];
  const second = readPages(await search(`${name} ingredients list`), barcode);
  if (second.results.length > 0) return second.results;
  return knownName ? [] : [{ source: "web search", url: "", name, brand: null, ingredients: null, web: true }];
}

export const webSearch = process.env.TAVILY_API_KEY ? searchWeb : null;
