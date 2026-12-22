// Words that don't say which product this is.
const GENERIC = new Set(
  `the and for with from pack packs count size bag box can cans bottle jar case each per oz ounce ounces fl gram grams kg
  lb lbs pound ml liter litre kosher food foods grocery product products brand snack snacks drink drinks beverage beverages
  non alcoholic alcohol free flavor flavored flavour flavoured natural new shop store buy online delivery ingredients price
  biere sans alcool avec boisson aux des les goût gout saveur`.split(/\s+/),
);

function words(text: string): Set<string> {
  const plain = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’]/g, "");
  return new Set((plain.match(/[a-z]{3,}/g) ?? []).map((word) => word.replace(/(?<=[a-z]{3})s$/, "")).filter((word) => !GENERIC.has(word)));
}

// Comparing with the joined words too, because "Vitamalt" and "Vita Malt" are the same.
function lacks(from: Set<string>, other: Set<string>): string[] {
  const joined = [...other].join("");
  return [...from].filter((word) => !other.has(word) && !(word.length >= 4 && joined.includes(word)));
}

/**
 * True when a page title describes the same product as the name. The title may lack up to a third of the
 * name's telling words, but may not add any, because an added word is often another flavor: "Osem Smokey
 * Bissli" fits "Osem Bissli Smokey Wheat Snacks", but "Osem Bissli Onion Wheat Snacks" does not.
 */
export function titleMatches(title: string, name: string): boolean {
  const inTitle = words(title);
  const inName = words(name);
  if (inName.size < 2) return false;
  return lacks(inName, inTitle).length <= inName.size / 3 && lacks(inTitle, inName).length === 0;
}

export const hasTellingWord = (name: string) => words(name).size > 0;

/**
 * How many words a title adds to a name, or null when it lacks one of the name's words.
 * The site may supply missing words, because shops leave their own brand out of the title.
 */
export function extraWords(title: string, name: string, site: string): number | null {
  const [inTitle, inName] = [words(title), words(name)];
  if (inName.size === 0 || lacks(inName, words(`${title} ${site}`)).length > 0) return null;
  return lacks(inTitle, inName).length;
}

/** The name to search for, or null when it says no more than the brand, as in "Soda" by "Rocky Mountain Soda". */
export function searchName(name: string | null, brand: string | null): string | null {
  if (!name) return null;
  if (!brand) return name;
  const ofBrand = words(brand);
  if (![...words(name)].some((word) => !ofBrand.has(word))) return null;
  return name.toLowerCase().includes(brand.toLowerCase()) ? name : `${brand} ${name}`;
}

/** True when the name tells products apart at all, unlike "Malt Beverage". */
export const isTelling = (name: string) => words(name).size >= 2;

/** A name with this many telling words is specific enough to trust a single page. */
export const isSpecific = (name: string) => words(name).size >= 3;

/** Shares most of its ingredients with the other list, so both probably describe the same product. */
export function similarLists(a: string, b: string): boolean {
  const items = (list: string) =>
    new Set(list.toLowerCase().split(/[,;:()[\]{}.]/).map((item) => item.trim()).filter((item) => /[a-z]{3}/.test(item)));
  const [first, second] = [items(a), items(b)];
  const shared = [...first].filter((item) => second.has(item)).length;
  return shared >= 2 && shared / Math.min(first.size, second.size) >= 0.5;
}

/** Asks UPCitemdb which product a barcode belongs to. It has names for many products, but no ingredients. */
export async function nameFromBarcode(barcode: string): Promise<string | null> {
  const code = barcode.length === 13 && barcode.startsWith("0") ? barcode.slice(1) : barcode;
  const response = await fetch(`https://api.upcitemdb.com/prod/trial/lookup?upc=${code}`, {
    signal: AbortSignal.timeout(6000),
    next: { revalidate: 30 * 86_400 }, // Only 100 lookups a day are free.
  });
  if (response.status === 404 || response.status === 400) return null;
  if (!response.ok) throw new Error(`UPCitemdb answered ${response.status}`);
  const { items = [] } = (await response.json()) as { items?: { title?: string; brand?: string }[] };
  const item = items[0];
  if (!item?.title) return null;
  const { title, brand } = item;
  return searchName(title, brand ?? null);
}
