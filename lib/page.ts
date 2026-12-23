/** Kroger's stores put the barcode without its last digit in the address of each product. */
const KROGER_STORES =
  /(?:^|\.)(?:kroger|ralphs|harristeeter|qfc|fredmeyer|smithsfoodanddrug|frysfood|kingsoopers|citymarket|dillons|marianos|picknsave|metromarket|food4less|foodsco|bakersplus|gerbes|jaycfoods|pay-less)\.com$/;

function decode64(text: string): string {
  try {
    return atob(text);
  } catch {
    return "";
  }
}

const bareDigits = (barcode: string) => barcode.replace(/^0+/, "");

/** True when the text has this exact barcode, with or without leading zeros, spaces or dashes. */
export function hasBarcode(text: string, barcode: string): boolean {
  const digits = [...bareDigits(barcode)].join("[ -]?");
  return new RegExp(`(?<!\\d)(?:0[ -]?)*${digits}(?!\\d)`).test(text);
}

export function urlHasBarcode(address: string, barcode: string): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  if (hasBarcode(url.pathname + url.search, barcode)) return true;
  // Some sites put the barcode in the address as base64.
  if (url.pathname.split("/").some((part) => /^[\w+-]{8,}(?:=|%3D){0,2}$/i.test(part) && hasBarcode(decode64(decodeURIComponent(part)), barcode))) return true;
  const withoutCheckDigit = barcode.slice(0, -1).padStart(13, "0");
  return barcode.length === 13 && barcode.startsWith("0") && KROGER_STORES.test(url.hostname)
    && url.pathname.split("/").includes(withoutCheckDigit);
}

/** A page with many barcodes is a catalog, where the ingredients may belong to another product. */
export function isCatalog(text: string): boolean {
  const labelled = text.matchAll(/\b(?:UPC|EAN|GTIN|barcode)\b[^\d\n]{0,12}(\d[\d -]{6,16}\d)/gi);
  return new Set([...labelled].map((match) => bareDigits(match[1].replace(/\D/g, "")))).size > 3;
}

// What usually comes after the list on a product page.
const AFTER_LIST =
  /\s(?:nutrition(?:al)?\s+(?:facts|information|info)|directions|serving size|storage|how to (?:use|store|prepare)|preparation|distributed by|manufactured (?:by|for)|product (?:details|description|of)|other information|questions\?|keep out of reach|country of origin|disclaimer|warnings?|reviews|allergen (?:info|information)|about this item|specifications)\b/i;
const CUT_OFF = /(?:…|\.\.\.|\b(?:read|show|see|view) (?:more|all|full)\b.*)$/i;

/** The names of other tabs, which some shops print between the word "Ingredients" and the list. */
const TABS =
  "(?:nutrition(?:al)?(?: facts| information| info)?|(?:customer )?reviews?|warnings?|directions|(?:product )?(?:details|description)|overview|allergens?|specifications)";
const TAB = new RegExp(`^${TABS}$`, "i");
/** The same tabs when the page came as one long line. */
const TABS_IN_LINE = new RegExp(`(^|[\\n.|!] ?)(ingredients)((?: ${TABS})+) (?=[A-Z])`, "gi");

/** Recipes list ingredients too, but not those of a product. */
export const isRecipe = (url: string, title: string, list: string): boolean =>
  /[/-]recipes?\b/i.test(url) || /\brecipes?$/i.test(title) || /\b(?:cups?|teaspoons?|tablespoons?|tsp|tbsp)\b/i.test(list);

const isOpen = (text: string) =>
  /[,;:(&]$/.test(text) || (text.match(/[([]/g) ?? []).length > (text.match(/[)\]]/g) ?? []).length;

/**
 * Finds the ingredient list on a product page. Returns null when there is none, when it looks
 * cut short, or when the page has several different lists, because a guess could hide chametz.
 */
export function findIngredients(page: string, title = ""): string | null {
  const text = page.replace(/\r/g, "").replace(/[*#>`]+/g, "").replace(/[ \t\u00a0]+/g, " ")
    .replace(TABS_IN_LINE, (_, before: string, heading: string, tabs: string) => `${before}\n${heading}\n${tabs.trim()}\n`)
    .replace(/(^|\n)\| ?Ingredients ?\|[ |]*\n[-| ]+\n((?:\|.*\|[ ]*(?:\n(?!-)|$))+)/gi, (_, before: string, rows: string) =>
      `${before}Ingredients: ${rows.split(/[|\n]/).map((cell) => cell.trim()).filter((cell) => /\p{L}/u.test(cell)).join(", ")}.\n\n`);
  // Drug labels give the active ingredients apart, sometimes far from the others. They can be alcohol.
  const active = text.match(/(?<![a-z])active ingredients?\b(?: ?\([^)\n]*\))?[ ]*[:\n-]?\s*(\S[^]{1,250}?)(?=\s*(?:\n[ ]*\n|\bpurposes?\b|\buses?\b|\bwarnings?\b|\binactive\b|$))/i)?.[1]
    .replace(/\s+/g, " ").replace(/[.,]$/, "");
  const found: string[] = [];
  const key = (list: string) => list.toLowerCase().replace(/[^\p{L}\d]/gu, "");

  for (const heading of text.matchAll(/(?:^|[\n.|!])[ ]*(?:(?:full|product|list of|inactive) )?ingredients?(?: list| statement)?[ ]*(?::|-|\n)\s*/gi)) {
    const lines = text.slice(heading.index + heading[0].length, heading.index + 6000).split("\n").map((line) => line.trim());
    let tabs = 0;
    const isTab = (line: string) => TAB.test(line) || new RegExp(`^${TABS}(?: ${TABS})*$`, "i").test(line);
    while (lines.length > 0 && (!lines[0] || isTab(lines[0]))) if (lines.shift()) tabs++;
    let list = "";
    for (let i = 0; i < lines.length; i++) {
      list = `${list} ${lines[i]}`.replace(/\s+/g, " ").trim();
      if (!list || isOpen(list)) continue;
      // A list can be wrapped over lines. When in doubt read on: too much text is safer than too little.
      const next = lines[i + 1] ?? "";
      const wrapped = /^\p{Ll}/u.test(next) || (!list.endsWith(".") && (next.match(/,/g) ?? []).length >= 2);
      if (!wrapped && !/^(?:contains|may contain|inactive ingredients?)\b/i.test(next)) break;
    }
    list = list.replace(/^ingredients?\s*:\s*/i, "");
    const end = ` ${list}`.search(AFTER_LIST);
    if (end >= 0) list = ` ${list}`.slice(0, end).trim();
    if (CUT_OFF.test(list) || isOpen(list)) return null;

    // Only the active ingredients. The others are elsewhere on the page, or missing.
    if (/^active ingredient/i.test(list) && !/\binactive\b/i.test(list)) continue;

    const items = list.split(/[,;]/);
    // Behind other tabs the text may belong to any of them, so ask for a clearer list.
    const looksLikeList = items.length >= (tabs > 0 ? 4 : 2) && list.length / items.length < 60 && !/\b(?:you|your|our|we)\b/i.test(list);
    // "Ingredient list: Bread Crumbs, Panko, Plain" is the name of the product.
    if (looksLikeList && !key(title).includes(key(list))) found.push(list);
  }

  const longest = found.sort((a, b) => b.length - a.length)[0];
  if (!longest) return null;
  if (!found.every((list) => key(longest).includes(key(list)))) return null;
  // A strength tells real active ingredients from advertising.
  return active && /\d ?(?:%|mg|mcg|ppm)/.test(active) && !key(longest).includes(key(active)) ? `${active}, ${longest}` : longest;
}

/**
 * Finds a list that someone copied from a page, and returns it as the page has it. Null when it isn't there, or
 * when it isn't near the word "ingredients", or when the page shows that it goes on before or after what was copied, because the rest could be chametz.
 */
export function completeList(page: string, copied: string): string | null {
  const words = copied.match(/[\p{L}\d]+/gu) ?? [];
  if (words.length < 1 || words.length > 1500) return null;
  // Only spaces and signs may differ.
  const pattern = new RegExp(`(?<![\\p{L}\\d])${words.join("[^\\p{L}\\d]+")}(?![\\p{L}\\d])`, "giu");
  const found: string[] = [];
  for (const match of page.matchAll(pattern)) {
    const before = page.slice(Math.max(0, match.index - 300), match.index).replace(/[\s*_]+$/, "");
    const after = page.slice(match.index + match[0].length, match.index + match[0].length + 400);
    const goesOn = /^[\s*_)\]]*(?:[,;(&…]|\.\.|and\b|inactive ingredient|(?:read|show|see|view) (?:more|all|full)\b)/i.test(after);
    if (!/ingredient/i.test(before + match[0]) || /[,;(&]$/.test(before) || goesOn || CUT_OFF.test(match[0])) continue;
    const allergens = /^[\s*_.)\]]*((?:may )?contains?\b[^.\n]*)/i.exec(after)?.[1];
    const list = match[0].replace(/^ *#.*$/gm, " ").replace(/\\/g, "").replace(/\ballergens?(?: information| info)? ?:/gi, " ");
    found.push(list.replace(/\s+/g, " ").trim() + (allergens ? `. ${allergens.trim()}` : ""));
  }
  const longest = found.sort((a, b) => b.length - a.length)[0];
  return longest ?? null;
}

/** "Osem Bissli, 2.5 oz | Shop Name" becomes "Osem Bissli, 2.5 oz". */
export const productTitle = (title: string): string | null =>
  /^https?:/.test(title) ? null : title.split(/\s+[|–—]\s+|\s+-\s+(?=[^-]*$)/)[0].trim().slice(0, 120) || null;
