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

export const THANKS = "Great. Text me the next product any time.";
export const WHICH = "That's all I found. Reply with the brand, product and flavor and I'll search again, or check the label on the package.";

const MAX_LIST = 300;
const list = ({ ingredients }: Verdict) => (ingredients.length > 0 ? [`Ingredients: ${short(ingredients.map((item) => item.text).join(", "), MAX_LIST)}`] : []);

/** The answer for a barcode that a source has, so there is no doubt about the product. */
export function product(result: CheckResult): string {
  const name = result.name ? fullName(result.name, result.brand) : null;
  if (result.status === "unknown") {
    return [`${VERDICT.unknown}: ${name ?? `barcode ${result.barcode}`}`, "I couldn't find its ingredients.",
      name ? "Check the label on the package." : "Text a photo of the front of the package and I'll search by name."].join("\n");
  }
  return [`${VERDICT[result.status]}: ${name ?? `barcode ${result.barcode}`}`, ...found(result), ...advice(result.status), ...list(result),
    `From ${result.source}. Compare with the package.`].join("\n");
}

export const fullName = (name: string, brand: string | null) =>
  short(brand && !name.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ${name}` : name, 80);

/** The answer for a product that was only matched by name. `mixed` says that other matches have chametz and this one doesn't. */
export function guess(match: NameMatch, mixed: boolean): string {
  return [`My best match: ${short(match.name, 80)}`, VERDICT[match.verdict.status], ...found(match.verdict), ...advice(match.verdict.status),
    ...(mixed ? ["Careful: a similar product does contain chametz."] : []), ...list(match.verdict),
    `From ${match.source}.`, "Is this the right product and flavor? Reply YES or NO."].join("\n");
}

export const notFound = (name: string) => `Unknown: ${short(name, 80)}\nI couldn't find its ingredients. Check the label on the package.`;
