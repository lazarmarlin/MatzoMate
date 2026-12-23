import { LimitReached } from "./limits";
import type { Rule } from "./list";
import { searchName, type Name } from "./product-name";
import { OptionalSourceFailed, type SourceResult } from "./sources";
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
  /** Products matched by name, the best first. The app shows the first and asks if it is the right one. */
  matches?: NameMatch[];
  /** The AI search: "next" when it could still find this product, "done" when it ran, also if it found this, "failed" when it couldn't. */
  ai?: "next" | "done" | "failed";
  /** True when a search was left out, because the visitor or everyone together used up the day's searches. */
  limited?: boolean;
  /** True when this came from the shared database instead of a new search. */
  saved?: boolean;
}

type Source = (barcode: string) => Promise<SourceResult | null>;
type WebSearch = (barcode: string, known: Name | null) => Promise<SourceResult[]>;

const DAY = 86_400_000;
// Lazar wants every searched product kept for at least 90 days.
const KEEP_FOUND = 90 * DAY;
const KEEP_FOUND_ON_WEB = 180 * DAY; // Finding these again costs a search.
const KEEP_MISSING = 90 * DAY; // A miss costs up to four searches.
/** Raise this when the search improves, so that products it missed are looked up again. What it found is kept. */
export const SEARCH_VERSION = 10;

export class SourcesUnavailable extends Error {}

/** Judges one result. A partial list without chametz says nothing about the ingredients it lacks. */
function verdictOf(result: SourceResult, rules: Rule[]): Verdict {
  const verdict = judge(result.ingredients, rules);
  return result.partial && verdict.status !== "chametz" ? { status: "unknown", ingredients: [], extracts: verdict.extracts } : verdict;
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
  const decided = best !== undefined && best.verdict.status !== "unknown";
  // A name can fit another product too, so the person confirms it. A barcode needs no confirmation.
  const matches = decided && best.result.web !== "name" ? [] : [
    ...judged.filter(({ result, verdict }) => result.web === "name" && verdict.status !== "unknown").map(({ result }) => result),
    ...results.filter((result) => result.web === "maybe").sort((a, b) => Number(b.ai ?? false) - Number(a.ai ?? false)),
  ];
  return {
    barcode,
    name: best?.result.name ?? judged.find(({ result }) => result.name)?.result.name ?? null,
    brand: best?.result.brand ?? results.find((result) => result.brand)?.brand ?? null,
    source: best?.result.source ?? null,
    url: best?.result.url || null,
    web: best?.result.web === "maybe" ? null : best?.result.web ?? null,
    ...(matches.length > 0 && { matches: matches.map((result) => ({ ...toMatch(result), verdict: judge(result.ingredients, rules) })) }),
    ...(best?.result.ai && { ai: "done" as const }),
    ...(best?.verdict ?? { status: "unknown", ingredients: [], extracts: [] }),
  };
}

interface Options {
  rules: Rule[];
  sources: Source[];
  web?: WebSearch | null;
  /** The AI search, or null when there is no key for it. */
  ai?: WebSearch | null;
  /** Runs the AI search if the rest falls short. Otherwise the result only says that it could run. */
  deep?: boolean;
  store: Store | null;
  /** Gets the products that were found, so that they can be saved under their names too. */
  onFound?: (results: SourceResult[]) => Promise<void>;
}

const nameOf = (results: SourceResult[]): Name | null => {
  const known = results.find((result) => result.name && result.web !== "maybe");
  const name = searchName(known?.name ?? null, known?.brand ?? null);
  return name ? { name, brand: known?.brand ?? null } : null;
};

export async function lookup(barcode: string, { rules, sources, web, ai, deep, store, onFound }: Options): Promise<CheckResult> {
  const enough = (result: SourceResult) => decides(result, rules);
  const onlyWeb = (results: SourceResult[]) => !results.some((result) => enough(result) && !result.web);
  const save = (results: SourceResult[], usedAI: boolean) => Promise.all([
    // A database problem must not stop a lookup.
    store?.put(barcode, results, SEARCH_VERSION, usedAI).catch((error) => console.error("Saving product failed", error)),
    results.some(enough) && onFound?.(results.filter(enough)),
  ]);
  // Without a name there is nothing to search for.
  const named = (results: SourceResult[]) => results.some((result) => result.name);

  /** The result, after the AI search if it is needed and wanted. `usedAI` says that it ran before. */
  async function finish(results: SourceResult[], { usedAI, searched, keep, extra }: {
    usedAI: boolean; searched: boolean; keep: boolean; extra?: Partial<CheckResult>;
  }): Promise<CheckResult> {
    const answer = (all: SourceResult[], state?: CheckResult["ai"]): CheckResult =>
      ({ ...combine(barcode, all, rules), searched: searched && named(all), ...extra, ...(state && { ai: state }) });
    if (!ai || results.some(enough)) return answer(results);
    if (usedAI) return answer(results, "done");
    if (!deep) return answer(results, "next");
    try {
      const found = await ai(barcode, nameOf(results));
      const all = [...results.filter((result) => !found.some(({ url }) => url === result.url)), ...found];
      if (keep || all.some(enough)) await save(all, true);
      return { ...answer(all, "done"), saved: undefined };
    } catch (error) {
      if (error instanceof LimitReached) return { ...answer(results, "failed"), limited: true };
      console.error("AI search failed", error);
      return answer(results, "failed"); // Not saved, so the next scan tries again.
    }
  }

  let saved = await store?.get(barcode).catch((error) => {
    console.error("Reading saved product failed", error);
    return null;
  });
  // Search again for what an older version of the search missed.
  if (saved && saved.version < SEARCH_VERSION && !saved.results.some(enough)) saved = null;
  if (saved) {
    const withIngredients = saved.results.filter(enough);
    const keep = withIngredients.length === 0 ? KEEP_MISSING
      : withIngredients.every((result) => result.web) ? KEEP_FOUND_ON_WEB : KEEP_FOUND;
    if (Date.now() - saved.savedAt.getTime() < keep) {
      return finish(saved.results, { usedAI: saved.ai ?? false, searched: onlyWeb(saved.results), keep: true, extra: { saved: true } });
    }
  }

  const settled = await Promise.allSettled(sources.map((source) => source(barcode)));
  const results: SourceResult[] = [];
  let failed = 0;
  let skipped = false;
  for (const outcome of settled) {
    if (outcome.status === "rejected") {
      if (outcome.reason instanceof OptionalSourceFailed) skipped = true;
      else failed++;
      console.error("Source failed", outcome.reason);
    } else if (outcome.value) results.push(outcome.value);
  }

  let searched = false;
  let webFailed = false;
  let limited = false;
  // The web search costs money and is less certain, so it runs only when the databases fall short.
  if (web && !results.some(enough)) {
    searched = true;
    try {
      results.push(...(await web(barcode, nameOf(results))));
    } catch (error) {
      webFailed = true;
      if (error instanceof LimitReached) limited = true;
      else console.error("Web search failed", error);
    }
  }

  const complete = results.some(enough);
  if (!complete && saved?.results.some(enough)) {
    return combine(barcode, saved.results, rules); // Old ingredients beat none, so don't overwrite them.
  }
  // "Not found" would be a guess here. The AI search can still make up for the web search.
  if (!complete && (failed > 0 || (webFailed && !ai && !limited))) throw new SourcesUnavailable();
  // Save "not found" only when the web was searched too, or turning web search on would change nothing.
  const keep = complete || (Boolean(web) && !webFailed && !skipped);
  if (keep) await save(results, false);
  return finish(results, { usedAI: false, searched: searched && !webFailed, keep, ...(limited && !complete && { extra: { limited } }) });
}
