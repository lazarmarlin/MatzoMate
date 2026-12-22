import type { Rule } from "./list";
import { searchName, type Name } from "./product-name";
import type { SourceResult } from "./sources";
import type { Store } from "./store";
import { judge, type Verdict } from "./verdict";
import { toMatch, type NameMatch } from "./web";

export interface CheckResult extends Verdict {
  barcode: string | null;
  name: string | null;
  brand: string | null;
  source: string | null;
  url: string | null;
  web: "barcode" | "name" | null;
  /** True when the databases had no ingredients, so the web was searched. */
  searched?: boolean;
  /** Close products from the web search, for the person to pick from. */
  matches?: NameMatch[];
  /** True when this came from the shared database instead of a new search. */
  saved?: boolean;
}

type Source = (barcode: string) => Promise<SourceResult | null>;
type WebSearch = (barcode: string, known: Name | null) => Promise<SourceResult[]>;

const DAY = 86_400_000;
const KEEP_FOUND = 30 * DAY;
const KEEP_FOUND_ON_WEB = 180 * DAY; // Finding these again costs a search.
const KEEP_MISSING = 30 * DAY; // A miss costs up to four searches.
/** Raise this when the search improves, so that products it missed or got wrong are looked up again. */
export const SEARCH_VERSION = 7;

export class SourcesUnavailable extends Error {}

/** Judges one result. A partial list without chametz says nothing about the ingredients it lacks. */
function verdictOf(result: SourceResult, rules: Rule[]): Verdict {
  const verdict = judge(result.ingredients, rules);
  return result.partial && verdict.status !== "chametz" ? { status: "unknown", ingredients: [] } : verdict;
}
const decides = (result: SourceResult, rules: Rule[]) =>
  result.web !== "maybe" && verdictOf(result, rules).status !== "unknown";

/** Picks the result to show. If the sources disagree, the one that found chametz wins. */
export function combine(barcode: string, results: SourceResult[], rules: Rule[]): CheckResult {
  const rank = { chametz: 0, none_found: 1, unknown: 2 };
  const judged = results
    .filter((result) => result.web !== "maybe")
    .map((result) => ({ result, verdict: verdictOf(result, rules) }))
    .sort((a, b) => rank[a.verdict.status] - rank[b.verdict.status]);
  const best = judged[0];
  const maybe = best && best.verdict.status !== "unknown" ? [] : results.filter((result) => result.web === "maybe");
  return {
    barcode,
    name: best?.result.name ?? judged.find(({ result }) => result.name)?.result.name ?? null,
    brand: best?.result.brand ?? results.find((result) => result.brand)?.brand ?? null,
    source: best?.result.source ?? null,
    url: best?.result.url || null,
    web: best?.result.web === "maybe" ? null : best?.result.web ?? null,
    ...(maybe.length > 0 && { matches: maybe.map((result) => ({ ...toMatch(result), verdict: judge(result.ingredients, rules) })) }),
    ...(best?.verdict ?? { status: "unknown", ingredients: [] }),
  };
}

export async function lookup(
  barcode: string,
  { rules, sources, web, store }: {
    rules: Rule[];
    sources: Source[];
    web?: WebSearch | null;
    store: Store | null;
  },
): Promise<CheckResult> {
  const enough = (result: SourceResult) => decides(result, rules);
  const onlyWeb = (results: SourceResult[]) => !results.some((result) => enough(result) && !result.web);
  // A database problem must not stop a lookup.
  // Without a name there is nothing to search for.
  const named = (results: SourceResult[]) => results.some((result) => result.name);
  let saved = await store?.get(barcode).catch((error) => {
    console.error("Reading saved product failed", error);
    return null;
  });
  // Forget what an older version of the web search found or missed. Food database results stay valid.
  if (saved && saved.version < SEARCH_VERSION && onlyWeb(saved.results)) saved = null;
  if (saved) {
    const withIngredients = saved.results.filter(enough);
    const keep = withIngredients.length === 0 ? KEEP_MISSING
      : withIngredients.every((result) => result.web) ? KEEP_FOUND_ON_WEB : KEEP_FOUND;
    if (Date.now() - saved.savedAt.getTime() < keep) return { ...combine(barcode, saved.results, rules), searched: onlyWeb(saved.results) && named(saved.results), saved: true };
  }

  const settled = await Promise.allSettled(sources.map((source) => source(barcode)));
  const results: SourceResult[] = [];
  let failed = 0;
  for (const outcome of settled) {
    if (outcome.status === "rejected") {
      failed++;
      console.error("Source failed", outcome.reason);
    } else if (outcome.value) results.push(outcome.value);
  }

  let searched = false;
  // The web search costs money and is less certain, so it runs only when the databases fall short.
  if (web && !results.some(enough)) {
    searched = true;
    try {
      const known = results.find((result) => result.name);
      const name = searchName(known?.name ?? null, known?.brand ?? null);
      results.push(...(await web(barcode, name ? { name, brand: known?.brand ?? null } : null)));
    } catch (error) {
      failed++;
      console.error("Web search failed", error);
    }
  }

  const complete = results.some(enough);
  if (!complete && saved?.results.some(enough)) {
    return combine(barcode, saved.results, rules); // Old ingredients beat none, so don't overwrite them.
  }
  if (failed > 0 && !complete) {
    throw new SourcesUnavailable(); // "Not found" would be a guess here.
  }
  // Save "not found" only when the web was searched too, or turning web search on would change nothing.
  if (complete || web) {
    await store?.put(barcode, results, SEARCH_VERSION).catch((error) => console.error("Saving product failed", error));
  }
  return { ...combine(barcode, results, rules), searched: searched && named(results) };
}
