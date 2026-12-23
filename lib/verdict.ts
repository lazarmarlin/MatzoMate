import type { Rule } from "./list";

export type Status = "chametz" | "none_found" | "unknown";
export type Flag = "chametz" | "check" | "kitniyot" | "trace";

export interface Ingredient {
  text: string;
  flag: Flag | null;
  /** The entries in the ingredient list that matched. */
  matched: string[];
}

export interface Verdict {
  status: Status;
  ingredients: Ingredient[];
  /** Every extract, as the label has it. They get a notice of their own, whatever the verdict is. */
  extracts: string[];
}

const TRACE =
  /\b(?:may (?:also )?contain|(?:made|produced|processed|manufactured|packaged|packed) (?:in|on) (?:a |an |the |shared )?(?:facility|facilities|equipment|line|plant)|traces? of)\b/i;

/** Splits label text into ingredients. Sub-ingredients in brackets are kept as their own items. */
export function splitIngredients(text: string): { text: string; trace: boolean }[] {
  const items: { text: string; trace: boolean }[] = [];
  const seen = new Set<string>();
  // A full stop ends a sentence unless it is inside a number such as 2.5%.
  for (const sentence of text.replace(/\s+/g, " ").split(/\.(?!\d)/)) {
    const at = sentence.search(TRACE);
    const parts: [string, boolean][] =
      at < 0 ? [[sentence, false]] : [[sentence.slice(0, at), false], [sentence.slice(at), true]];
    for (const [part, trace] of parts) {
      for (const raw of part.split(/[,;:()[\]{}•|]/)) {
        const item = raw
          .replace(/[*†‡_]/g, "")
          .replace(/^\s*(?:ingredients?|contains?|and|or)\b\s*/i, "")
          .trim();
        if (!/\p{L}{2}/u.test(item)) continue;
        if (/^(?:less than |contains )?\d+(?:\.\d+)?\s*% or less(?: of)?(?: each)?(?: of)?(?: the following)?$/i.test(item)) continue;
        const key = `${trace}:${item.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({ text: item, trace });
      }
    }
  }
  return items;
}

const EXTRACT = /\bextracts?\b/i;
export const isExtract = (text: string) => EXTRACT.test(text);

/** Lists the extracts. "Rosmarinus Officinalis (Rosemary) Leaf Extract" stays one name, although brackets split a list. */
function extractsIn(text: string): string[] {
  const joined = text.replace(/([^,;:.()]+)\(([^,;()]*)\)(?=[^,;:.()]*\bextracts?\b)/gi, "$1\u0001$2\u0002");
  return splitIngredients(joined).map((item) => item.text.replace("\u0001", "(").replace("\u0002", ")")).filter(isExtract);
}

function matchItem(text: string, rules: Rule[]): { flag: Flag | null; matched: string[] } {
  let rest = text.replace(/[‘’]/g, "'");
  const hits: Rule[] = [];
  for (const rule of rules) {
    let hit = false;
    // Blank out what matched, so that a shorter entry can't match the same words again.
    rest = rest.replace(rule.pattern, (words) => {
      hit = true;
      return "\u0000".repeat(words.length);
    });
    if (hit && rule.group !== "allowed") hits.push(rule);
  }
  for (const group of ["chametz", "check", "kitniyot"] as const) {
    if (hits.some((rule) => rule.group === group)) {
      return { flag: group, matched: hits.filter((rule) => rule.group === group).map((rule) => rule.term) };
    }
  }
  return { flag: null, matched: [] };
}

export function judge(text: string | null | undefined, rules: Rule[]): Verdict {
  const ingredients = splitIngredients(text ?? "").map(({ text: item, trace }): Ingredient => {
    const { flag, matched } = matchItem(item, rules);
    return { text: item, matched, flag: trace && flag === "chametz" ? "trace" : flag };
  });
  const extracts = extractsIn(text ?? "");
  if (ingredients.length === 0) return { status: "unknown", ingredients, extracts };
  return {
    status: ingredients.some((item) => item.flag === "chametz") ? "chametz" : "none_found",
    ingredients,
    extracts,
  };
}
