import { afterEach, describe, expect, it, vi } from "vitest";
import { findIngredients, hasBarcode, isCatalog, productTitle, urlHasBarcode } from "../lib/page";
import { sameProduct, searchName } from "../lib/product-name";
import { parseList } from "../lib/list";
import { combine, lookup, SEARCH_VERSION, SourcesUnavailable } from "../lib/lookup";
import type { Saved, Store } from "../lib/store";
import { searchByName, searchWeb } from "../lib/web";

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
  it("reads base64 barcodes in addresses", () => {
    expect(urlHasBarcode("https://spoonfulapp.com/products/bissli/MDAwNzc1NDQ4MjYwMDc=", code)).toBe(true);
    expect(urlHasBarcode("https://spoonfulapp.com/products/bissli/MDAwNzc1NDQ4MjcwMA==", code)).toBe(false);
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
    ["Ingredients: Sugar, palm\noil, wheat\nQuick links", "Sugar, palm oil, wheat"],
    ["Ingredients\nIngredients: Sugar, Salt.\nContains: Milk\nMore", "Sugar, Salt. Contains: Milk"],
    ["Ingredients: Sugar, Salt\n\nHi\n\nIngredients\nSugar, Salt", "Sugar, Salt"],
    ["Ingredients\nNutrition Information\nReviews\nWarning\nWheat Flour, Butter, Sugar, Salt\nHi", "Wheat Flour, Butter, Sugar, Salt"],
    ["Made in the USA. Ingredients Nutrition Information Reviews Warning Corn Syrup, Sugar, Salt, Water. Nutrition Facts Servings", "Corn Syrup, Sugar, Salt, Water."],
    ["| Fat | 0 g |\n| Ingredients |  |\n---|\n| Corn syrup | Sugar |\n| Salt |  |\n| Food properties |  |\n---|\n| Source | USDA |", "Corn syrup, Sugar, Salt."],
    ["Active Ingredient: Pyrithione Zinc 1%\nInactive Ingredients: Water, Fragrance, Salt.\nMore", "Pyrithione Zinc 1%, Water, Fragrance, Salt."],
    ["Active ingredient\nEthyl Alcohol 70%\nPurpose\nAntiseptic\nWarnings\nFlammable\nInactive ingredients: Water, Glycerin, Carbomer", "Ethyl Alcohol 70%, Water, Glycerin, Carbomer"],
    ["Ingredients: Active Ingredients: Avobenzone 3%, Octisalate 5%.\nInactive Ingredients: Water, Alcohol Denat, Silica.\nMore", "Active Ingredients: Avobenzone 3%, Octisalate 5%. Inactive Ingredients: Water, Alcohol Denat, Silica."],
  ])("reads %j", (page, expected) => expect(findIngredients(page)).toBe(expected));

  it.each([
    ["cut short", "Ingredients: Sugar, Salt, Palm Oil..."],
    ["cut short", "Ingredients: Sugar, Salt, Palm Oil Read more"],
    ["left open", "Ingredients: Sugar, Oil (Palm, Canola"],
    ["two products", "Ingredients: Sugar, Salt\n\nIngredients: Wheat, Oil"],
    ["prose", "Ingredients: we choose only the best, for you and your family"],
    ["another language", "Ingrédients: farine de blé, sucre"],
    ["only the active part", "Ingredients: Active Ingredients: Avobenzone 3%, Octisalate 5%.\n\nSunscreen"],
    ["none", "A crunchy snack."],
  ])("refuses a list that is %s: %j", (_, page) => expect(findIngredients(page)).toBeNull());

  it("doesn't take the name of the product for its ingredients", () => {
    const page = "Ingredient List: Osem Bread Crumbs, Panko, Plain\nPhoto\nIngredients\nWheat flour, yeast, salt.\nAllergens";
    expect(findIngredients(page, "Osem Bread Crumbs, Panko, Plain | Fig")).toBe("Wheat flour, yeast, salt.");
  });

  it("cleans titles", () => {
    expect(productTitle("Osem Bissli, 2.5 oz | Shop")).toBe("Osem Bissli, 2.5 oz");
    expect(productTitle("Sugar-Free Gum - Shop")).toBe("Sugar-Free Gum");
  });
});

describe("searching the web", () => {
  /** Answers the name lookup first, then one search after another. */
  const answer = (title: string | null, ...pages: object[][]) => {
    const fetch = vi.spyOn(globalThis, "fetch");
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ items: title ? [{ title }] : [] })));
    for (const results of pages) fetch.mockResolvedValueOnce(new Response(JSON.stringify({ results })));
    return fetch;
  };
  const page = (barcode: string, ingredients: string) =>
    ({ url: "https://www.shop.com/a", title: "Bissli | Shop", raw_content: `UPC: ${barcode}\n\n${ingredients}` });

  it("ignores pages about another barcode", async () => {
    answer("Bissli", [page("999999999993", "Ingredients: sugar, salt")], []);
    expect(await searchWeb(code, null)).toMatchObject([{ name: "Bissli", ingredients: null }]);
  });
  it("doesn't search for a bare number", async () => {
    const fetch = answer(null);
    expect(await searchWeb(code, null)).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("searches ingredient sites when the first search has no list", async () => {
    const fetch = answer("Bissli", [page("077544826007", "Tasty.")], [page("077544826007", "Ingredients: wheat, salt")]);
    expect(await searchWeb(code, null)).toMatchObject([{ source: "shop.com", name: "Bissli", ingredients: "wheat, salt" }]);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it("needs two sites for a short name, but not for a specific one", async () => {
    const shop = (site: string, title: string, list: string) =>
      ({ url: `https://${site}/a`, title, raw_content: `Ingredients\n${list}\nQuick links\nStore hours` });
    const a = shop("a.com", "Vita Malt Ginger – A", "Water, sugar, barley malt, hops, natural ginger flavor.");
    const b = shop("b.com", "Vitamalt Non-Alcoholic Malt Beverage, Ginger", "Water, Sugar, Barley malt, Hops, Ginger flavour");
    const classic = shop("c.com", "Vita Malt Classic", "Water, sugar, barley malt, hops");
    answer("Vita Malt", [a], []);
    expect(await searchWeb(code, null)).toMatchObject([{ ingredients: null, name: "Vita Malt" }, { source: "a.com", web: "maybe" }]);
    answer("Vita Malt Ginger", [a, classic]);
    expect((await searchWeb(code, null)).map((result) => result.source)).toEqual(["a.com"]);
    answer("Vita Malt Ginger", [a, b, classic]);
    const found = await searchWeb(code, null);
    expect(found.map((result) => result.source)).toEqual(["a.com", "b.com"]);
    expect(found[0]).toMatchObject({ web: "name", ingredients: "Water, sugar, barley malt, hops, natural ginger flavor." });
  });
  it("offers products that have every typed word, closest first", async () => {
    const shop = (site: string, title: string, raw_content = "Ingredients: wheat, salt") => ({ url: `https://${site}/a`, title, raw_content });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify({ results: [
      shop("a.com", "Osem Bissli Smokey Party Bag"), shop("b.com", "Osem Bissli Smokey"), shop("b.com", "Osem Bissli Smokey"),
      shop("c.com", "Osem Bissli Onion"), shop("d.com", "Osem Smokey Bissli", "Tasty."),
    ] })));
    expect(await searchByName("bissli smokey")).toMatchObject([{ source: "b.com", ingredients: "wheat, salt" }, { source: "a.com" }]);
  });
  it("doesn't offer another brand's product for a typed name, and then tries the ingredient sites", async () => {
    const other = { url: "https://regal.example/mango-basil-seed-drink", title: "Mango Basil Seed Drink", raw_content: "Ingredients: water, sugar, guava pulp" };
    const right = { url: "https://shop.example/a", title: "Rainbow Mango Basil Drink (290 ml)", raw_content: "Ingredients: water, sugar, mango juice" };
    const fetch = vi.spyOn(globalThis, "fetch");
    for (const page of [other, right]) fetch.mockResolvedValueOnce(new Response(JSON.stringify({ results: [page] })));
    expect(await searchByName("Rainbow mango basil seed drinks")).toMatchObject([{ source: "shop.example" }]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("asks about a product that was matched by name, but not about one with the barcode", () => {
    const result = (name: string, web: "name" | "barcode" | "maybe", ingredients: string, ai = false) =>
      ({ source: "a.example", url: `https://a.example/${name}`, name, brand: null, ingredients, web, ai });
    const names = (...results: ReturnType<typeof result>[]) => combine(code, results, rules).matches?.map(({ name }) => name);
    expect(names(result("close", "maybe", "salt"), result("ai", "maybe", "salt", true), result("same", "name", "wheat"))).toEqual(["same", "ai", "close"]);
    expect(combine(code, [result("same", "name", "wheat")], rules)).toMatchObject({ status: "chametz", web: "name" });
    expect(names(result("exact", "barcode", "salt"), result("close", "maybe", "wheat"))).toBeUndefined();
  });
  it("offers close products without deciding, and keeps them for the next person", async () => {
    const pages = [
      { url: "https://www.wegmans.com/a", title: "Granola Factory Kiffles, Apricot | Wegmans", raw_content: "Ingredients: wheat, salt" },
      { url: "https://www.wegmans.com/b", title: "Granola Factory Kiffles, Walnut | Wegmans", raw_content: "Ingredients: wheat, walnuts" },
      { url: "https://wegmans.example/c", title: "Wegmans Apricot Kiffles Recipe", raw_content: "Ingredients: wheat, jam" },
    ];
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify({ results: pages })));
    let saved: Saved | null = null;
    const store: Store = { get: async () => saved, put: async (_, results, version) => { saved = { results, version, savedAt: new Date() }; } };
    const named = async () => ({ source: "Open Food Facts", url: "https://off.example", name: "Apricot Kiffles", brand: "Wegmans", ingredients: null });
    const options = { rules, store, web: searchWeb, sources: [named] };
    const expected = { status: "unknown", name: "Apricot Kiffles", searched: true, matches: [{ url: "https://www.wegmans.com/a", verdict: { status: "chametz" } }] };
    expect(await lookup(code, options)).toMatchObject(expected);
    expect(await lookup(code, options)).toMatchObject({ ...expected, saved: true });
    expect(fetch).toHaveBeenCalledTimes(3); // Two searches and a name lookup for the first person, none for the next.
  });
  it("tries the other source's name when the listed one finds nothing", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const bar = { url: "https://a.example/a", title: "Paskesz Soft Crunch Chocolate Drizzle Granola Bars", raw_content: "Ingredients: oats, sugar" };
    for (const body of [{ results: [] }, { results: [] }, { items: [{ title: "Paskesz - Soft Crunch Chocolate Drizzle Granola Bars" }] }, { results: [bar] }]) {
      fetch.mockResolvedValueOnce(new Response(JSON.stringify(body)));
    }
    expect(await searchWeb(code, { name: "Paskesz Soft crunch", brand: "Paskesz" })).toMatchObject([{ web: "name", ingredients: "oats, sugar" }]);
  });
  it("doesn't call a product missing when the name lookup fails", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("", { status: 429 }));
    await expect(searchWeb(code, null)).rejects.toThrow("429");
  });
  it("accepts a short name with its brand from one site", async () => {
    const shop = { url: "https://a.example/a", title: "Paskesz Marshmallows, 8 oz | A", raw_content: "Ingredients: corn syrup, sugar" };
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify({ results: [shop] })));
    expect(await searchWeb(code, { name: "PASKESZ MARSHMALLOWS", brand: "Paskesz" })).toMatchObject([{ web: "name", ingredients: "corn syrup, sugar" }]);
  });
  it("tells flavors and brands apart", () => {
    const titleMatches = (title: string, name: string, brand: string | null = null, text = "wheat") =>
      sameProduct({ name, brand }, title, "https://shop.example/a", text);
    expect(titleMatches("Kosher Dill Pickles", "Liebers Kosher Dill Pickles", "Liebers")).toBe(false);
    expect(titleMatches("Lieber's Kosher Dill Pickles", "Liebers Kosher Dill Pickles", "Liebers")).toBe(true);
    expect(titleMatches("Mint thins chocolate, mint by Paskesz Candy Company: calories and nutrition facts", "Paskesz Chocolate mint thins", "Paskesz")).toBe(true);
    expect(titleMatches("Osem Bissli Wheat Snacks", "Osem Bissli Smokey Wheat Snacks", "Osem")).toBe(false);
    const name = "Osem Bissli Smokey Flavored Wheat Snacks";
    expect(titleMatches("Osem Smokey Bissli", name)).toBe(true);
    expect(titleMatches("Osem Bissli Onion Flavored Wheat Snacks", name)).toBe(false);
    expect(titleMatches("Osem Bissli", name)).toBe(false);
    expect(titleMatches("Soda", "Soda")).toBe(false);
    expect(titleMatches("Rocky Mountain Soda Colorado Cola", "Rocky Mountain Soda")).toBe(false);
    expect(searchName("Soda", "Rocky Mountain Soda")).toBeNull();
    expect(searchName("Smokey Bissli", "Osem")).toBe("Osem Smokey Bissli");
  });
  it("looks up missed products again after the search improves", async () => {
    const store: Store = { get: async () => ({ results: [], savedAt: new Date(), version: SEARCH_VERSION - 1 }), put: async () => {} };
    const web = vi.fn(async () => []);
    await lookup(code, { rules, store, web, sources: [async () => null] });
    expect(web).toHaveBeenCalledTimes(1);
  });

  it("keeps what it found when the search improves", async () => {
    const page = { source: "shop.com", url: "https://shop.com/a", name: "Bissli", brand: null, ingredients: "wheat, salt", web: "barcode" as const };
    const store: Store = { get: async () => ({ results: [page], savedAt: new Date(Date.now() - 89 * 86_400_000), version: 1 }), put: async () => {} };
    const web = vi.fn(async () => []);
    expect(await lookup(code, { rules, store, web, sources: [async () => null] })).toMatchObject({ status: "chametz", saved: true });
    expect(web).not.toHaveBeenCalled();
  });

  it("runs only when the databases have no ingredients", async () => {
    const found = { source: "Open Food Facts", url: "https://x.com", name: "Bissli", brand: null, ingredients: "sugar" };
    const web = vi.fn(async () => [{ ...found, source: "shop.com", ingredients: "wheat, salt", web: "barcode" as const }]);
    await lookup(code, { rules, store: null, web, sources: [async () => found] });
    expect(web).not.toHaveBeenCalled();
    expect(await lookup(code, { rules, store: null, web, sources: [async () => ({ ...found, ingredients: null })] }))
      .toMatchObject({ status: "chametz", source: "shop.com", web: "barcode" });
    expect(web).toHaveBeenCalledWith(code, { name: "Bissli", brand: null });
  });
  it("saves what the web search found, so that the next person doesn't search again", async () => {
    let saved: Saved | null = null;
    const store: Store = {
      get: async () => saved,
      put: async (_, results) => { saved = { results, savedAt: new Date(Date.now() - 100 * 86_400_000), version: SEARCH_VERSION }; },
    };
    const page = { source: "shop.com", url: "https://shop.com/a", name: "Bissli", brand: null, ingredients: "wheat, salt", web: "barcode" as const };
    const web = vi.fn(async () => [page]);
    const options = { rules, store, web, sources: [async () => null] };
    const first = await lookup(code, options);
    expect(await lookup(code, options)).toEqual({ ...first, saved: true });
    expect(first).toMatchObject({ status: "chametz", source: "shop.com" });
    expect(web).toHaveBeenCalledTimes(1);

    // Once it is old, a search that finds nothing must not erase it.
    saved = { results: [page], savedAt: new Date(0), version: SEARCH_VERSION };
    web.mockResolvedValue([]);
    expect((await lookup(code, options)).status).toBe("chametz");
    expect(saved.results).toEqual([page]);
  });
  it("does not call a product missing when the web search fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const web = async () => { throw new Error("no credits"); };
    await expect(lookup(code, { rules, store: null, web, sources: [async () => null] })).rejects.toThrow(SourcesUnavailable);
  });
});
