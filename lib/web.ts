import { findIngredients, hasBarcode, isCatalog, isRecipe, productTitle, urlHasBarcode } from "./page";
import { distance, firstWord, isExact, isSpecific, isTelling, nameFromBarcode, sameProduct, similarLists, type Name } from "./product-name";
import type { SourceResult } from "./sources";
import type { Verdict } from "./verdict";

const TIMEOUT_MS = 15_000;
const MAX_PAGES = 4;
const MAX_MATCHES = 6;

/** Sites that list the ingredients of many products, for a second search when the first finds nothing. */
const INGREDIENT_SITES = `spoonfulapp.com nutritionvalue.org ewg.org cooklist.com upcfoodsearch.com allergeninside.com
  instacart.com shoprite.com wegmans.com walmart.com target.com giantfoodstores.com stopandshop.com hannaford.com publix.com
  heb.com kroger.com foodservicedirect.com foodisgood.com gourmetgarage.com thekmp.com fairwaymarket.com foodtown.com
  albertsons.com safeway.com meijer.com hy-vee.com vitacost.com iherb.com traderjoes.com costco.com samsclub.com
  aldi.us worldmarket.com sayweee.com ocado.com tesco.com kosher.com foodlion.com giantfood.com
  incidecoder.com skinsort.com skincarisma.com cosdna.com ulta.com sephora.com sallybeauty.com dermstore.com
  walgreens.com cvs.com riteaid.com dollargeneral.com familydollar.com dailymed.nlm.nih.gov smartlabel.org
  smartlabel.pg.com whatsinproducts.com whatsinsidescjohnson.com grove.co homedepot.com lowes.com acehardware.com`.split(/\s+/);

export interface Page {
  url: string;
  title: string;
  content?: string | null;
  raw_content?: string | null;
}

export async function search(query: string, options: { include_domains?: string[] } = {}): Promise<Page[]> {
  // Each search costs one Tavily credit.
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.TAVILY_API_KEY}` },
    body: JSON.stringify({
      query,
      max_results: 20,
      include_raw_content: "text",
      ...(options.include_domains ? options : { exclude_domains: ["openfoodfacts.org"] }), // Already asked directly.
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    next: { revalidate: 7 * 86_400 }, // The same search again is free.
  });
  if (!response.ok) throw new Error(`Web search answered ${response.status}`);
  const pages = ((await response.json()) as { results?: Page[] }).results ?? [];
  // Shows in the server log why a search found nothing.
  console.log("Web search", JSON.stringify({ query, pages: pages.map(({ url, title, raw_content }) =>
    `${findIngredients(raw_content ?? "", title) ? "list" : "no list"} ${url}`) }));
  return pages;
}

const showsBarcode = (page: Page, barcode: string) =>
  urlHasBarcode(page.url, barcode) || hasBarcode(`${page.title}\n${page.content ?? ""}\n${page.raw_content ?? ""}`, barcode);

function read(page: Page, match: "barcode" | "name" | "maybe"): SourceResult[] {
  const text = page.raw_content ?? "";
  const ingredients = isCatalog(text) ? null : findIngredients(text, page.title);
  if (!ingredients || !/^https?:/.test(page.url)) return [];
  if (match !== "barcode" && isRecipe(page.url, page.title, ingredients)) return [];
  const source = new URL(page.url).hostname.replace(/^www\./, "");
  return [{ source, url: page.url, name: productTitle(page.title), brand: null, ingredients, web: match }];
}

/** Without the barcode, a page counts if its name is the same or specific, or if a second site has a similar list. */
function agreeing(pages: Page[], known: Name): SourceResult[] {
  const results = pages
    .filter((page) => sameProduct(known, productTitle(page.title) ?? "", page.url, page.raw_content ?? ""))
    .flatMap((page) => read(page, "name"));
  if (isSpecific(known.name)) return results;
  return results.filter((result) => (known.brand && isExact(result.name ?? "", known.name))
    || results.some((other) => other.source !== result.source && similarLists(result.ingredients!, other.ingredients!)));
}

/** Pages about similar products, closest first. They may be another flavor. */
function close(pages: Page[], known: Name): SourceResult[] {
  const found = pages.flatMap((page) => {
    const far = distance(known, productTitle(page.title) ?? "", page.url);
    return far === null ? [] : read(page, "maybe").map((result) => ({ far, result }));
  });
  return found.sort((a, b) => a.far - b.far).map(({ result }) => result)
    .filter((result, index, all) => all.findIndex((other) => other.url === result.url) === index)
    .slice(0, MAX_MATCHES);
}

/**
 * Finds ingredients on the web. A page that shows the barcode is enough on its own.
 * Many shops don't show it, so otherwise pages are matched by product name, and the result says so.
 */
export async function searchWeb(barcode: string, listed: Name | null): Promise<SourceResult[]> {
  const code = barcode.length === 13 && barcode.startsWith("0") ? barcode.slice(1) : barcode;
  let nameFailed: unknown = null;
  const lookUpName = () => nameFromBarcode(barcode).catch((error) => {
    if (!listed) throw error; // Without a name nothing can be found, so this isn't a real "not found".
    nameFailed = error;
    console.error("Name lookup failed", error);
    return null;
  });
  // A name such as "Malt Beverage" fits too many products, so ask for a better one first.
  const vague = !listed || !isTelling(listed.name);
  const better = vague ? await lookUpName() : null;
  let known = better ?? listed;
  if (!known) return []; // Searching the web for a bare number finds only unrelated pages.

  const suggestions: SourceResult[] = [];
  for (let round = 0; round < 2; round++) {
    const { name } = known;
    const pages: Page[] = [];
    const searches = [
      () => search(`${name} ingredients ${code}`),
      () => search(name, { include_domains: INGREDIENT_SITES }),
    ];
    for (const run of searches) {
      pages.push(...(await run()));
      const exact = pages.filter((page) => showsBarcode(page, barcode)).flatMap((page) => read(page, "barcode"));
      const found = exact.length > 0 ? exact : agreeing(pages, known);
      if (found.length > 0) return found.slice(0, MAX_PAGES).map((result) => ({ ...result, name }));
    }
    if (isTelling(name)) suggestions.push(...close(pages, known)); // Not sure enough to decide, so the person picks.

    // Another source may know the product by a fuller name.
    const other: Name | null = vague || round > 0 ? null : await lookUpName();
    if (!other || isExact(other.name, name)) break;
    known = other;
  }
  if (nameFailed && suggestions.length === 0) throw nameFailed; // A better name might have found it, so don't save a miss.
  return [
    ...(listed ? [] : [{ source: "web search", url: "", name: known.name, brand: null, ingredients: null, web: "name" as const }]),
    ...suggestions.filter((one, index) => suggestions.findIndex((other) => other.url === one.url) === index).slice(0, MAX_MATCHES),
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
export async function searchByName(typed: string): Promise<SourceResult[]> {
  const known = { name: typed, brand: firstWord(typed) };
  const found = close(await search(`${typed} ingredients`), known);
  return found.length > 0 ? found : close(await search(typed, { include_domains: INGREDIENT_SITES }), known);
}

export const nameSearch = process.env.TAVILY_API_KEY ? searchByName : null;
export const webSearch = process.env.TAVILY_API_KEY ? searchWeb : null;
