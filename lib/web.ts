import { findIngredients, hasBarcode, isCatalog, isRecipe, productTitle, urlHasBarcode } from "./page";
import { extraWords, isSpecific, isTelling, nameFromBarcode, similarLists, titleMatches } from "./product-name";
import type { SourceResult } from "./sources";
import type { Verdict } from "./verdict";

const TIMEOUT_MS = 15_000;
const MAX_PAGES = 4;
const MAX_MATCHES = 6;

export interface Page {
  url: string;
  title: string;
  content?: string | null;
  raw_content?: string | null;
}

export async function search(query: string, options: { exact_match?: boolean } = {}): Promise<Page[]> {
  // Each search costs one Tavily credit.
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.TAVILY_API_KEY}` },
    body: JSON.stringify({
      query,
      ...options,
      max_results: 20,
      include_raw_content: "text",
      exclude_domains: ["openfoodfacts.org"], // Already asked directly.
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    next: { revalidate: 7 * 86_400 }, // The same search again is free.
  });
  if (!response.ok) throw new Error(`Web search answered ${response.status}`);
  const pages = ((await response.json()) as { results?: Page[] }).results ?? [];
  // Shows in the server log why a search found nothing.
  console.log("Web search", JSON.stringify({ query, pages: pages.map(({ url, raw_content }) =>
    `${findIngredients(raw_content ?? "") ? "list" : "no list"} ${url}`) }));
  return pages;
}

const showsBarcode = (page: Page, barcode: string) =>
  urlHasBarcode(page.url, barcode) || hasBarcode(`${page.title}\n${page.content ?? ""}\n${page.raw_content ?? ""}`, barcode);

function read(page: Page, match: "barcode" | "name" | "maybe"): SourceResult[] {
  const text = page.raw_content ?? "";
  const ingredients = isCatalog(text) ? null : findIngredients(text);
  if (!ingredients || !/^https?:/.test(page.url)) return [];
  if (match !== "barcode" && isRecipe(page.url, page.title, ingredients)) return [];
  const source = new URL(page.url).hostname.replace(/^www\./, "");
  return [{ source, url: page.url, name: productTitle(page.title), brand: null, ingredients, web: match }];
}

/** Without the barcode, a page counts if the name is specific or if a second site has a similar list. */
function agreeing(pages: Page[], name: string): SourceResult[] {
  const results = pages.filter((page) => titleMatches(productTitle(page.title) ?? "", name)).flatMap((page) => read(page, "name"));
  if (isSpecific(name)) return results;
  return results.filter((result) =>
    results.some((other) => other.source !== result.source && similarLists(result.ingredients!, other.ingredients!)));
}

/** Pages whose title has every word of the name, closest first. They may be another brand or flavor. */
function close(pages: Page[], name: string): SourceResult[] {
  const found = pages.flatMap((page) => {
    const site = `${page.title} ${page.url.split("/")[2]?.replace(/[.-]/g, " ")}`;
    const extra = extraWords(productTitle(page.title) ?? "", name, site);
    return extra === null ? [] : read(page, "maybe").map((result) => ({ extra, result }));
  });
  return found.sort((a, b) => a.extra - b.extra).map(({ result }) => result)
    .filter((result, index, all) => all.findIndex((other) => other.url === result.url) === index)
    .slice(0, MAX_MATCHES);
}

/**
 * Finds ingredients on the web. A page that shows the barcode is enough on its own.
 * Many shops don't show it, so otherwise pages are matched by product name, and the result says so.
 */
export async function searchWeb(barcode: string, knownName: string | null): Promise<SourceResult[]> {
  const code = barcode.length === 13 && barcode.startsWith("0") ? barcode.slice(1) : barcode;
  let name = knownName;
  // A name such as "Malt Beverage" fits too many products, so ask for a better one.
  if (!name || !isTelling(name)) {
    name = (await nameFromBarcode(barcode).catch((error) => {
      console.error("Name lookup failed", error);
      return null;
    })) ?? name;
  }

  const pages = await search(name ? `${name} ingredients ${code}` : `UPC ${code} ingredients`);
  const confirmed = (from: Page[]) =>
    from.filter((page) => showsBarcode(page, barcode)).flatMap((page) => read(page, "barcode")).slice(0, MAX_PAGES);
  const exact = confirmed(pages);
  if (exact.length > 0) return exact;

  if (!name) {
    // The barcode led to a page that names the product but has no ingredients, so search for the name.
    const named = pages.find((page) => showsBarcode(page, barcode) && !isCatalog(page.raw_content ?? ""));
    name = named ? productTitle(named.title) : null;
    if (!name) return [];
    const more = await search(`${name} ingredients`);
    const second = confirmed(more);
    if (second.length > 0) return second;
    pages.push(...more);
  }
  const byName = agreeing(pages, name);
  if (byName.length > 0) return byName.slice(0, MAX_PAGES).map((result) => ({ ...result, name }));
  return [
    ...(knownName ? [] : [{ source: "web search", url: "", name, brand: null, ingredients: null, web: "name" as const }]),
    ...(isTelling(name) ? close(pages, name) : []), // Not sure enough to decide, so the person picks.
  ];
}

export interface FoundByName {
  name: string;
  source: string;
  url: string;
  ingredients: string;
}
export interface NameMatch extends FoundByName {
  verdict: Verdict;
}

export const toMatch = ({ name, source, url, ingredients }: SourceResult): FoundByName =>
  ({ name: name ?? source, source, url, ingredients: ingredients! });

/** Finds products by a name the person typed. They pick the right one. */
export async function searchByName(typed: string): Promise<FoundByName[]> {
  return close(await search(`${typed} ingredients`), typed).map(toMatch);
}

export const nameSearch = process.env.TAVILY_API_KEY ? searchByName : null;
export const webSearch = process.env.TAVILY_API_KEY ? searchWeb : null;
