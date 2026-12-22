import { SEARCH_VERSION } from "./lookup";
import { isTelling, nameKey, searchName, type Name } from "./product-name";
import type { SourceResult } from "./sources";
import type { Saved, Store } from "./store";

const DAY = 86_400_000;
const KEEP_FOUND = 180 * DAY;
const KEEP_MISSING = 7 * DAY; // The AI may find it on another try.

const report = (error: unknown) => console.error("Product database failed", error);

function isFresh({ results, version, savedAt, ai }: Saved): boolean {
  return (version >= SEARCH_VERSION || (ai === true && results.length > 0))
    && Date.now() - savedAt.getTime() < (results.length > 0 ? KEEP_FOUND : KEEP_MISSING);
}

interface Options {
  /** Null when the person has no barcode. */
  barcode: string | null;
  /** Runs the AI search instead of the normal one. */
  deep: boolean;
  search: (name: string) => Promise<SourceResult[]>;
  ai: ((barcode: string | null, known: Name | null) => Promise<SourceResult[]>) | null;
  store: Store | null;
}

/**
 * Finds products that fit a name, best first, and saves them under that name for everyone. They stay suggestions:
 * a name never changes what a barcode shows, unless the page that was found has that barcode on it.
 */
export async function findByName(name: string, { barcode, deep, search, ai, store }: Options): Promise<{
  results: SourceResult[];
  /** True when the AI search has run for this name. */
  usedAI: boolean;
  saved: boolean;
}> {
  const key = nameKey(name);
  const row = await store?.get(key).catch(report);
  const known = row && isFresh(row) ? row : null;
  if (known && (known.ai || (!deep && known.results.length > 0))) return { results: known.results, usedAI: known.ai ?? false, saved: true };

  if (!deep || !ai) {
    const results = await search(name);
    if (results.length > 0) await store?.put(key, results, SEARCH_VERSION, false).catch(report);
    return { results, usedAI: false, saved: false };
  }
  const found = await ai(barcode, { name, brand: null });
  const exact = found.filter((result) => result.web === "barcode");
  if (barcode && exact.length > 0) await store?.put(barcode, exact, SEARCH_VERSION, true).catch(report);
  // The app shows the first one, so those that surely fit go before the others.
  const results = [
    ...found.filter((result) => result.web !== "maybe"),
    ...found.filter((result) => result.web === "maybe"),
    ...(known?.results ?? []).filter(({ url }) => !found.some((result) => result.url === url)),
  ];
  await store?.put(key, results, SEARCH_VERSION, true).catch(report);
  return { results, usedAI: true, saved: false };
}

/** Saves products that were found by barcode under their names too, so that a name or a photo finds them. */
export async function saveNames(results: SourceResult[], store: Store): Promise<void> {
  const byKey = new Map<string, SourceResult[]>();
  for (const result of results) {
    const name = searchName(result.name, result.brand);
    if (name && isTelling(name)) byKey.set(nameKey(name), [...(byKey.get(nameKey(name)) ?? []), { ...result, name }]);
  }
  await Promise.all([...byKey].map(async ([key, found]) => {
    const row = await store.get(key);
    if (!row || !isFresh(row) || row.results.length === 0) await store.put(key, found, SEARCH_VERSION, false);
  })).catch(report);
}
