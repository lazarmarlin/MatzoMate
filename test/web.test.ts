import { afterEach, describe, expect, it, vi } from "vitest";
import { findIngredients, hasBarcode, isCatalog, productTitle, urlHasBarcode } from "../lib/page";
import { parseList } from "../lib/list";
import { lookup, SourcesUnavailable } from "../lib/lookup";
import { searchWeb } from "../lib/web";

const code = "0077544826007";
const rules = parseList("[chametz]\nwheat");
afterEach(() => vi.restoreAllMocks());

describe("matching the barcode", () => {
  it.each(["UPC: 077544826007", "00077544826007", "77544826007", "0 77544 82600 7", "0-77544-82600-7"])(
    "accepts %s", (text) => expect(hasBarcode(text, code)).toBe(true));
  it.each(["077544826008", "1077544826007", "0775448260071", "7754482600"])(
    "rejects %s", (text) => expect(hasBarcode(text, code)).toBe(false));
  it("reads barcodes in shop addresses", () => {
    expect(urlHasBarcode("https://shoprite.com/product/bissli-id-00077544826007", code)).toBe(true);
    expect(urlHasBarcode("https://www.ralphs.com/p/bissli/0007754482600", code)).toBe(true);
    expect(urlHasBarcode("https://www.ralphs.com/p/bissli/0007754482700", code)).toBe(false);
    expect(urlHasBarcode("https://example.com/p/bissli/0007754482600", code)).toBe(false);
  });
  it("spots catalogs", () => {
    expect(isCatalog("UPC: 077544826007")).toBe(false);
    expect(isCatalog(["077544826007", "077544827004", "077544828001", "077544825000"].map((c) => `UPC ${c}`).join("\n"))).toBe(true);
  });
});

describe("finding the ingredient list", () => {
  it.each([
    ["Ingredients: Wheat Flour, Palm Oil, Salt.\n\nNutrition Facts", "Wheat Flour, Palm Oil, Salt."],
    ["## Ingredients\n\nWheat Flour, Palm Oil,\n\nSalt\n\nReviews", "Wheat Flour, Palm Oil, Salt"],
    ["**INGREDIENTS:** SUGAR, OIL (PALM, CANOLA), SALT DIRECTIONS: Eat.", "SUGAR, OIL (PALM, CANOLA), SALT"],
    ["Ingredients: Sugar, Salt. Contains: Wheat.\n\nMore", "Sugar, Salt. Contains: Wheat."],
    ["Ingredients: Sugar, Salt\n\nHi\n\nIngredients\nSugar, Salt", "Sugar, Salt"],
  ])("reads %j", (page, expected) => expect(findIngredients(page)).toBe(expected));

  it.each([
    ["cut short", "Ingredients: Sugar, Salt, Palm Oil..."],
    ["cut short", "Ingredients: Sugar, Salt, Palm Oil Read more"],
    ["left open", "Ingredients: Sugar, Oil (Palm, Canola"],
    ["two products", "Ingredients: Sugar, Salt\n\nIngredients: Wheat, Oil"],
    ["prose", "Ingredients: we choose only the best, for you and your family"],
    ["another language", "Ingrédients: farine de blé, sucre"],
    ["none", "A crunchy snack."],
  ])("refuses a list that is %s: %j", (_, page) => expect(findIngredients(page)).toBeNull());

  it("cleans titles", () => {
    expect(productTitle("Osem Bissli, 2.5 oz | Shop")).toBe("Osem Bissli, 2.5 oz");
    expect(productTitle("Sugar-Free Gum - Shop")).toBe("Sugar-Free Gum");
  });
});

describe("searching the web", () => {
  const answer = (...pages: object[][]) => {
    const fetch = vi.spyOn(globalThis, "fetch");
    for (const results of pages) fetch.mockResolvedValueOnce(new Response(JSON.stringify({ results })));
    return fetch;
  };
  const page = (barcode: string, ingredients: string) =>
    ({ url: "https://www.shop.com/a", title: "Bissli | Shop", raw_content: `UPC: ${barcode}\n\n${ingredients}` });

  it("ignores pages about another barcode", async () => {
    answer([page("999999999993", "Ingredients: sugar, salt")]);
    expect(await searchWeb(code, null)).toEqual([]);
  });
  it("searches again by name when the first page has no list", async () => {
    const fetch = answer([page("077544826007", "Tasty.")], [page("077544826007", "Ingredients: wheat, salt")]);
    expect(await searchWeb(code, null)).toMatchObject([{ source: "shop.com", name: "Bissli", ingredients: "wheat, salt" }]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("runs only when the databases have no ingredients", async () => {
    const found = { source: "Open Food Facts", url: "https://x.com", name: "Bissli", brand: null, ingredients: "sugar" };
    const web = vi.fn(async () => [{ ...found, source: "shop.com", ingredients: "wheat, salt", web: true as const }]);
    await lookup(code, { rules, store: null, web, sources: [async () => found] });
    expect(web).not.toHaveBeenCalled();
    expect(await lookup(code, { rules, store: null, web, sources: [async () => ({ ...found, ingredients: null })] }))
      .toMatchObject({ status: "chametz", source: "shop.com", web: true });
    expect(web).toHaveBeenCalledWith(code, "Bissli");
  });
  it("does not call a product missing when the web search fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const web = async () => { throw new Error("no credits"); };
    await expect(lookup(code, { rules, store: null, web, sources: [async () => null] })).rejects.toThrow(SourcesUnavailable);
  });
});
