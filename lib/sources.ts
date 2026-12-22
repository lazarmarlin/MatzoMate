import { sameBarcode } from "./barcode";

export interface SourceResult {
  source: string;
  url: string;
  name: string | null;
  brand: string | null;
  /** English ingredient text, or null when the source has none. */
  ingredients: string | null;
  /**
   * Set when this came from a web page: how the page was matched to the product. "maybe" is only a
   * suggestion: it decides nothing until the person picks it.
   */
  web?: "barcode" | "name" | "maybe";
}

const TIMEOUT_MS = 6000;
const USER_AGENT = "MatzoMate/1.0";

const ENTITIES: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&amp;": "&" };

/** Open Food Facts returns some characters as HTML codes, such as &lt; for <. */
function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value.replace(/&(?:lt|gt|quot|#39|amp);/g, (code) => ENTITIES[code]).trim() || null;
}

/** Returns null when the product isn't there. Throws when the source can't be reached. */
export async function openFoodFacts(barcode: string): Promise<SourceResult | null> {
  const fields = "code,lang,product_name,product_name_en,brands,ingredients_text,ingredients_text_en";
  const response = await fetch(
    `https://world.openfoodfacts.org/api/v2/product/${barcode}.json?fields=${fields}`,
    { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" },
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Open Food Facts answered ${response.status}`);

  const { product } = (await response.json()) as { product?: Record<string, unknown> };
  if (!product) return null;
  return {
    source: "Open Food Facts",
    url: `https://world.openfoodfacts.org/product/${barcode}`,
    name: text(product.product_name_en) ?? text(product.product_name),
    brand: text(product.brands)?.split(",")[0].trim() ?? null,
    // The ingredient list is in English, so text in another language can't be judged.
    ingredients:
      text(product.ingredients_text_en) ?? (product.lang === "en" ? text(product.ingredients_text) : null),
  };
}

/** Returns null when the product isn't there. Throws when the source can't be reached. */
export async function usda(barcode: string): Promise<SourceResult | null> {
  const bare = barcode.replace(/^0+/, "");
  // USDA stores barcodes with varying numbers of leading zeros.
  const forms = new Set([bare, ...[12, 13, 14].map((length) => bare.padStart(length, "0"))]);
  const response = await fetch("https://api.nal.usda.gov/fdc/v1/foods/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Api-Key": process.env.USDA_API_KEY || "DEMO_KEY" },
    body: JSON.stringify({ query: [...forms].join(" "), dataType: ["Branded"], pageSize: 25 }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`USDA answered ${response.status}`);

  const { foods = [] } = (await response.json()) as { foods?: Record<string, unknown>[] };
  // The search also returns near misses, so accept only this exact barcode, newest first.
  const food = foods
    .filter((item) => sameBarcode(String(item.gtinUpc ?? ""), barcode))
    .sort((a, b) => String(b.publishedDate ?? "").localeCompare(String(a.publishedDate ?? "")))[0];
  if (!food) return null;
  return {
    source: "USDA FoodData Central",
    url: `https://fdc.nal.usda.gov/food-details/${food.fdcId}/nutrients`,
    name: text(food.description),
    brand: text(food.brandName) ?? text(food.brandOwner),
    ingredients: text(food.ingredients),
  };
}
