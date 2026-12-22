import type { Rule } from "./list";
import type { SourceResult } from "./sources";
import type { Store } from "./store";
import { judge, type Verdict } from "./verdict";

export interface CheckResult extends Verdict {
  barcode: string | null;
  name: string | null;
  brand: string | null;
  source: string | null;
  url: string | null;
}

type Source = (barcode: string) => Promise<SourceResult | null>;

const DAY = 86_400_000;
const KEEP_FOUND = 30 * DAY;
const KEEP_MISSING = DAY;

export class SourcesUnavailable extends Error {}

/** Picks the result to show. If the sources disagree, the one that found chametz wins. */
export function combine(barcode: string, results: SourceResult[], rules: Rule[]): CheckResult {
  const rank = { chametz: 0, none_found: 1, unknown: 2 };
  const judged = results
    .map((result) => ({ result, verdict: judge(result.ingredients, rules) }))
    .sort((a, b) => rank[a.verdict.status] - rank[b.verdict.status]);
  const best = judged[0];
  return {
    barcode,
    name: best?.result.name ?? results.find((result) => result.name)?.name ?? null,
    brand: best?.result.brand ?? results.find((result) => result.brand)?.brand ?? null,
    source: best?.result.source ?? null,
    url: best?.result.url ?? null,
    ...(best?.verdict ?? { status: "unknown", ingredients: [] }),
  };
}

export async function lookup(
  barcode: string,
  { rules, sources, store }: { rules: Rule[]; sources: Source[]; store: Store | null },
): Promise<CheckResult> {
  // A database problem must not stop a lookup.
  const saved = await store?.get(barcode).catch((error) => {
    console.error("Reading saved product failed", error);
    return null;
  });
  if (saved) {
    const keep = saved.results.some((result) => result.ingredients) ? KEEP_FOUND : KEEP_MISSING;
    if (Date.now() - saved.savedAt.getTime() < keep) return combine(barcode, saved.results, rules);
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

  if (failed > 0 && !results.some((result) => result.ingredients)) {
    if (saved) return combine(barcode, saved.results, rules); // Old data beats none.
    throw new SourcesUnavailable(); // "Not found" would be a guess here.
  }
  // Save only complete answers, so that a source that was down gets asked again.
  if (failed === 0) {
    await store?.put(barcode, results).catch((error) => console.error("Saving product failed", error));
  }
  return combine(barcode, results, rules);
}
