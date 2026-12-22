import type { CheckResult } from "../lib/lookup.ts";
import type { Flag, Verdict } from "../lib/verdict.ts";
import type { NameMatch } from "../lib/web.ts";

const VERDICT = { chametz: "Contains chametz", none_found: "No chametz found", unknown: "Unknown" };
const FLAG: Record<Flag, string> = {
  chametz: "Chametz", trace: "May contain", check: "Can be made from chametz", kitniyot: "Kitniyot",
};
const MAX_ITEMS = 4;

const short = (text: string, length: number) => (text.length > length ? `${text.slice(0, length - 3).trimEnd()}...` : text);

function found({ ingredients }: Verdict): string[] {
  return (Object.keys(FLAG) as Flag[]).flatMap((flag) => {
    const items = ingredients.filter((item) => item.flag === flag).map((item) => short(item.text, 40));
    if (items.length === 0) return [];
    const more = items.length > MAX_ITEMS ? ` and ${items.length - MAX_ITEMS} more` : "";
    return [`${FLAG[flag]}: ${items.slice(0, MAX_ITEMS).join(", ")}${more}`];
  });
}

const advice = (status: Verdict["status"]) =>
  status === "none_found" ? ["This doesn't make it kosher for Passover. Look for a certification on the package."] : [];

export const HELP = "Matzo Mate: text a photo of a product's barcode or front, or type the barcode number, and I'll look for chametz in its ingredients.";
export const INCOMPLETE = "That number isn't a complete barcode. Include the small digits at both ends, or text a photo of the barcode.";
export const BAD_PHOTO = "I couldn't read that photo. Try again with the barcode, or the whole front of the package, sharp and well lit.";
export const LOOKING = "Not in the usual places. I'm searching deeper, which can take a few minutes.";
export const FAILED = "I couldn't check that just now. Please try again in a few minutes.";
export const LIMIT = "You've reached today's limit. Please try again tomorrow, and check the package until then.";

export function product(result: CheckResult): string {
  const name = result.name ? short([result.brand && !result.name.toLowerCase().includes(result.brand.toLowerCase()) ? result.brand : "", result.name].filter(Boolean).join(" "), 80) : null;
  if (result.status === "unknown") {
    return [`${VERDICT.unknown}: ${name ?? `barcode ${result.barcode}`}`, "I couldn't find its ingredients.",
      name ? "Check the label on the package." : "Text a photo of the front of the package and I'll search by name."].join("\n");
  }
  return [`${VERDICT[result.status]}: ${name ?? `barcode ${result.barcode}`}`, ...found(result), ...advice(result.status),
    result.web === "name" ? `Matched by name on ${result.source}, so make sure it's the same product and flavor.`
      : `Ingredients from ${result.source}. Compare them with the package.`].join("\n");
}

export function picked(match: NameMatch): string {
  return [`${VERDICT[match.verdict.status]}: ${short(match.name, 80)}`, ...found(match.verdict), ...advice(match.verdict.status),
    `You picked this from ${match.source}. Compare the ingredients with the package.`].join("\n");
}

export function choices(matches: NameMatch[], { read, more }: { read?: string; more: boolean }): string {
  return [read ? `I read: ${short(read, 80)}` : "I'm not sure which product this is.",
    "Which one is it? The flavor has to match. Reply with its number:",
    ...matches.map((match, index) => `${index + 1}. ${short(match.name, 60)} (${match.source})`),
    more ? "0. None of these, search deeper" : "If it isn't here, check the label on the package."].join("\n");
}

export const notFound = (name: string) => `Unknown: ${short(name, 80)}\nI couldn't find its ingredients. Check the label on the package.`;
