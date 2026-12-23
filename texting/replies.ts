import type { CheckResult } from "../lib/lookup.ts";
import type { Flag, Verdict } from "../lib/verdict.ts";
import type { NameMatch } from "../lib/web.ts";

const HEADING = { chametz: "\u203c CHAMETZ FOUND \u203c", none_found: "\u2705 NO CHAMETZ FOUND \u2705" };
const FLAG: Record<Exclude<Flag, "chametz">, string> = {
  trace: "May contain chametz", check: "Can be made from chametz", kitniyot: "Kitniyot",
};
const MAX_LIST = 1200;

const short = (text: string, length: number) => (text.length > length ? `${text.slice(0, length - 3).trimEnd()}...` : text);

/** The layout that Lazar chose. `question` is set when the product was only matched by name. */
function report({ status, ingredients, extracts: named = [] }: Verdict & { extracts?: string[] }, name: string, source: string, question?: { mixed: boolean }): string {
  if (status === "unknown") return [`UNKNOWN: ${name}`, "I couldn't find its ingredients. Check the label on the package.", ...(question ? [ASK] : [])].join("\n\n");
  const items = (flag: Flag) => ingredients.filter((item) => item.flag === flag).map((item) => item.text);
  const chametz = items("chametz");
  const extracts = named.filter((extract) => !chametz.includes(extract));
  const others = (Object.keys(FLAG) as (keyof typeof FLAG)[]).flatMap((flag) => {
    const rest = items(flag).filter((item) => flag === "trace" || !extracts.includes(item)); // Those have their own notice.
    return rest.length > 0 ? [`${FLAG[flag]}: ${rest.join(", ")}`] : [];
  });
  return [
    [HEADING[status], question ? `My best match: ${name}` : name, ...chametz.map((item) => `- ${item}`)].join("\n"),
    ...(extracts.length > 0 ? [`${EXTRACTS}\n\n${extracts.map((extract) => `- ${extract}`).join("\n")}`] : []),
    ...(others.length > 0 ? [`ALSO CHECK:\n${others.join("\n")}`] : []),
    ...(status === "none_found" ? ["This doesn't make it kosher for Passover. Look for a certification on the package."] : []),
    ...(question?.mixed ? ["Careful: a similar product does contain chametz."] : []),
    `FULL INGREDIENTS LIST:\n${short(ingredients.map((item) => item.text).join(", "), MAX_LIST)}`,
    `Source: ${source}`,
    ...(question ? [ASK] : []),
  ].join("\n\n");
}
const EXTRACTS = "This product has extracts! Extracts commonly contain alcohol and must be determined to be safe on a case by case basis!";
const ASK = "Is this the right product and flavor? Reply YES or NO.";

export const INTRO = `Welcome to Matzo Mate! I check a product's ingredients for chametz.

HOW IT WORKS:
1. Text me a photo of the barcode, the barcode number, or a photo of the front of the package.
2. I look up the ingredients and text you what I find.
3. If I'm not sure it's the right product, I ask.

I can't always be sure so make sure to double and triple check. Text STOP to stop.`;
export const HELP = "Text me a photo of a product's barcode or front, or type the barcode number, and I'll look for chametz in its ingredients.";
export const INCOMPLETE = "That number isn't a complete barcode. Include the small digits at both ends, or text a photo of the barcode.";
export const BAD_PHOTO = "I couldn't read that photo. Try again with the barcode, or the whole front of the package, sharp and well lit.";
export const LOOKING = "Not in the usual places. I'm searching deeper, which can take a few minutes.";
export const FAILED = "I couldn't check that just now. Please try again in a few minutes.";
export const LIMIT = "You've reached today's limit. Please try again tomorrow, and check the package until then.";

export const THANKS = "Great! Saving those results.";
export const WHICH = "That's all I found. Reply with the brand, product and flavor and I'll search again, or check the label on the package.";

/** The answer for a barcode that a source has, so there is no doubt about the product. */
export function product(result: CheckResult): string {
  const name = result.name ? fullName(result.name, result.brand) : `barcode ${result.barcode}`;
  if (result.status === "unknown" && !result.name) {
    return `UNKNOWN: ${name}\n\nI couldn't find this product. Text a photo of the front of the package and I'll search by name.`;
  }
  return report(result, name, result.source ?? "the web");
}

export const fullName = (name: string, brand: string | null) =>
  short(brand && !name.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ${name}` : name, 80);

/** The answer for a product that was only matched by name. `mixed` says that other matches have chametz and this one doesn't. */
export const guess = (match: NameMatch, mixed: boolean) => report(match.verdict, short(match.name, 80), match.source, { mixed });

export const notFound = (name: string) =>
  `UNKNOWN: ${short(name, 80)}\n\nI couldn't find its ingredients. If I got the name wrong, reply with the brand, product and flavor. Otherwise check the label on the package.`;
