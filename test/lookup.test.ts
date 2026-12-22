import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeBarcode } from "../lib/barcode";
import { parseList } from "../lib/list";
import { lookup, SEARCH_VERSION, SourcesUnavailable } from "../lib/lookup";
import { openFoodFacts, usda, type SourceResult } from "../lib/sources";
import type { Saved, Store } from "../lib/store";

const rules = parseList("[chametz]\nwheat");
const code = "0012345678905";
const found = (ingredients: string | null, source: SourceResult["source"] = "Open Food Facts"): SourceResult =>
  ({ source, url: "https://example.com", name: "Thing", brand: null, ingredients });
const down = async () => { throw new Error("down"); };

function memory(initial?: Saved) {
  let saved = initial ?? null;
  return { get: vi.fn(async () => saved), put: vi.fn(async (_: string, results: SourceResult[]) => {
    saved = { results, savedAt: new Date(), version: SEARCH_VERSION };
  }) } satisfies Store;
}

afterEach(() => vi.restoreAllMocks());

describe("barcodes", () => {
  it.each([
    ["012345678905", undefined, code],
    ["0012345678905", undefined, code],
    ["00012345678905", undefined, code],
    ["0 12345-67890 5", undefined, code],
    ["96385074", "ean_8", "96385074"],
    ["01234565", "upc_e", "0012345000065"],
    ["012345678904", undefined, null],
    ["B0CL8GGQC6", undefined, null],
    ["", undefined, null],
  ])("%s (%s) becomes %s", (input, format, expected) => expect(normalizeBarcode(input, format)).toBe(expected));
});

describe("lookup", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});

  it("lets the source that found chametz win", async () => {
    const result = await lookup(code, { rules, store: null, sources: [
      async () => found("sugar"), async () => found("wheat", "USDA FoodData Central")] });
    expect(result).toMatchObject({ status: "chametz", source: "USDA FoodData Central" });
  });

  it("says unknown when nobody has the product or its ingredients", async () => {
    expect((await lookup(code, { rules, store: null, sources: [async () => null] })).status).toBe("unknown");
    expect(await lookup(code, { rules, store: null, sources: [async () => found(null)] }))
      .toMatchObject({ status: "unknown", name: "Thing" });
  });

  it("does not call a product missing when a source is down, and does not save that", async () => {
    const store = memory();
    await expect(lookup(code, { rules, store, sources: [down, async () => null] })).rejects.toThrow(SourcesUnavailable);
    expect(store.put).not.toHaveBeenCalled();
  });

  it("uses a saved product, and an old one only when the sources are down", async () => {
    const fresh = vi.fn(async () => found("wheat"));
    const store = memory();
    await lookup(code, { rules, store, sources: [fresh] });
    await lookup(code, { rules, store, sources: [fresh] });
    expect(fresh).toHaveBeenCalledTimes(1);

    const old = memory({ results: [found("sugar")], savedAt: new Date(0), version: SEARCH_VERSION });
    expect((await lookup(code, { rules, store: old, sources: [down] })).status).toBe("none_found");
    expect((await lookup(code, { rules, store: old, sources: [fresh] })).status).toBe("chametz");
  });

  it("still works when the database is down", async () => {
    const broken: Store = { get: down, put: down };
    expect((await lookup(code, { rules, store: broken, sources: [async () => found("wheat")] })).status).toBe("chametz");
  });
});

describe("sources", () => {
  const reply = (body: unknown, status = 200) =>
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(body), { status }));

  it("asks the real Open Food Facts server", async () => {
    const fetch = reply({ product: { lang: "en", product_name: "Bar", ingredients_text: "wheat" } });
    expect((await openFoodFacts(code))?.ingredients).toBe("wheat");
    expect(String(fetch.mock.calls[0][0])).toMatch(/^https:\/\/world\.openfoodfacts\.org\//);
  });
  it("does not judge ingredients in another language", async () => {
    reply({ product: { lang: "fr", product_name: "Pain", ingredients_text: "farine de blé" } });
    expect(await openFoodFacts(code)).toMatchObject({ name: "Pain", ingredients: null });
  });
  it("uses the translated ingredients, but trusts a partial list only when it shows chametz", async () => {
    const answer = (product: object) => vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify({ product })));
    const check = async (ids: string[], allergens: string[] = []) => {
      answer({ lang: "fr", ingredients_text: "…", ingredients: ids.map((id) => ({ id })), allergens_tags: allergens });
      return (await lookup(code, { rules: parseList("[chametz]\nwheat\ngluten"), store: null, sources: [openFoodFacts] })).status;
    };
    expect(await check(["en:wheat-flour", "fr:truc"])).toBe("chametz");
    expect(await check(["en:rice", "en:salt"])).toBe("none_found");
    expect(await check(["en:rice", "fr:truc"])).toBe("unknown");
    expect(await check([], ["en:gluten"])).toBe("chametz");
    expect(await check([], ["en:milk"])).toBe("unknown");
  });

  it("turns HTML codes back into characters", async () => {
    reply({ product: { lang: "en", product_name: "M&amp;M", ingredients_text: "sugar, salt &lt; 1%" } });
    expect(await openFoodFacts(code)).toMatchObject({ name: "M&M", ingredients: "sugar, salt < 1%" });
  });
  it("tells missing from failing", async () => {
    reply({}, 404);
    expect(await openFoodFacts(code)).toBeNull();
    reply({}, 503);
    await expect(openFoodFacts(code)).rejects.toThrow();
  });
  it("ignores USDA products with a different barcode", async () => {
    reply({ foods: [{ gtinUpc: "999999999999", ingredients: "RICE" }] });
    expect(await usda(code)).toBeNull();
    reply({ foods: [{ gtinUpc: "999999999999" }, { gtinUpc: "00012345678905", fdcId: 7, ingredients: "WHEAT" }] });
    expect((await usda(code))?.ingredients).toBe("WHEAT");
  });
});
