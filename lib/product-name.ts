// Words that don't say which product this is.
const GENERIC = new Set(
  `the and for with from pack packs count size bag box can cans bottle jar case each per oz ounce ounces fl gram grams kg
  lb lbs pound ml liter litre kosher food foods grocery product products brand snack snacks drink drinks beverage beverages
  non alcoholic alcohol free flavor flavored flavour flavoured natural new shop store buy online delivery ingredients price
  calorie nutrition fact company inc llc corp
  save order pickup near same day instacart walmart
  biere sans alcool avec boisson aux des les goût gout saveur`.split(/\s+/),
);

/** The end of a maker's name, as in "Paskesz Candy Company" or "Wegmans Food Markets, Inc". */
const MAKER = /\b(?:candy|food|foods|baking|bakery) (?:company|co|markets?|products)\b/g;

function words(text: string): Set<string> {
  const plain = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’]/g, "").replace(MAKER, " ");
  return new Set((plain.match(/[a-z]{3,}/g) ?? []).map((word) => word.replace(/(?<=[a-z]{3})s$/, "")).filter((word) => !GENERIC.has(word)));
}

/** The words of `from` that `other` doesn't have. "Vitamalt" has "Vita Malt", and "creamy" counts as "cream". */
function lacks(from: Set<string>, other: Set<string>): string[] {
  const joined = [...other].join("");
  const alike = (a: string, b: string) => {
    const [short, long] = a.length < b.length ? [a, b] : [b, a];
    return short.length >= 4 && long.startsWith(short) && long.length - short.length <= 2;
  };
  return [...from].filter((word) => !other.has(word) && !(word.length >= 4 && joined.includes(word))
    && ![...other].some((one) => alike(word, one)));
}

export interface Name {
  name: string;
  brand: string | null;
}

/**
 * True when a page describes the same product as the name. Its title may not add a word, because that is
 * often another flavor: "Osem Bissli Onion" isn't "Osem Bissli Smokey". The title may lack up to a third
 * of the words if the page has them elsewhere. The brand has to be in the title or the address, because
 * another brand's pickles have other ingredients.
 */
export function sameProduct({ name, brand }: Name, title: string, address: string, text: string): boolean {
  const [inTitle, inName] = [words(title), words(name)];
  if (inName.size < 2) return false;
  if (brand && !hasBrand(brand, `${title} ${spaced(address)}`)) return false;
  const missing = lacks(inName, inTitle);
  return missing.length <= inName.size / 3 && lacks(inTitle, inName).length === 0
    && lacks(new Set(missing), words(`${spaced(address)} ${text}`)).length === 0;
}

const spaced = (address: string) => address.replace(/[^a-z\d]+/gi, " ");

export function hasBrand(brand: string, text: string): boolean {
  const ofBrand = words(brand);
  return ofBrand.size === 0 || lacks(ofBrand, words(text)).length < ofBrand.size;
}

/** True when the title has the words of the name and no others. */
export function isExact(title: string, name: string): boolean {
  const [inTitle, inName] = [words(title), words(name)];
  return inName.size >= 2 && lacks(inName, inTitle).length === 0 && lacks(inTitle, inName).length === 0;
}

/** The first telling word of a typed name. People type the brand first, so a page without it is another brand's. */
export const firstWord = (name: string): string | null => [...words(name)][0] ?? null;

/** Names with the same words get the same key: "Spiko Blueberry 250ml" and "blueberry spiko". */
export function nameKey(name: string): string {
  const lower = name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  // "V8" and "7up" tell products apart, but sizes don't.
  const mixed = (lower.match(/[a-z\d]+/g) ?? []).filter((word) => /\d/.test(word) && /[a-z]/.test(word)
    && !/^\d+(?:ml|cl|l|oz|g|gr|kg|lbs?|ct|pk|x\d*)$/.test(word));
  const telling = words(name);
  // With a single telling word, the others matter too.
  const all = telling.size < 2 ? lower.match(/[a-z\d]+/g) ?? [] : [...telling, ...mixed];
  return `name:${[...new Set(all)].sort().join(" ")}`;
}

export const hasTellingWord = (name: string) => words(name).size > 0;

/**
 * How far a page is from a name: the words its title adds, plus those it lacks, which weigh more.
 * Null when it is too far to suggest: another brand, or a title with one word instead of another, as in
 * "Walnut Kiffles" for "Apricot Kiffles".
 */
export function distance({ name, brand }: Name, title: string, address: string): number | null {
  const [inTitle, inName] = [words(title), words(name)];
  const everywhere = `${title} ${spaced(address)}`;
  if (inName.size === 0 || (brand && !hasBrand(brand, everywhere))) return null;
  const missing = lacks(inName, words(everywhere)).length;
  const added = lacks(inTitle, inName).length;
  return missing > inName.size / 3 || (missing > 0 && added > 0) ? null : missing * 3 + added;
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
export async function nameFromBarcode(barcode: string): Promise<Name | null> {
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
  const name = searchName(item.title, item.brand ?? null);
  return name ? { name, brand: item.brand ?? null } : null;
}
