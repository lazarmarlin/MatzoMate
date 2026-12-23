import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeBarcode } from "../lib/barcode";
import { parseList } from "../lib/list";
import { lookup, SEARCH_VERSION, SourcesUnavailable } from "../lib/lookup";
import { drugLabels, openFacts, OptionalSourceFailed, usda, type SourceResult } from "../lib/sources";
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

  it("keeps every product for 90 days, found or not", async () => {
    const age = (days: number) => new Date(Date.now() - days * 86_400_000);
    for (const results of [[found("sugar")], []]) {
      const source = vi.fn(async () => null);
      await lookup(code, { rules, store: memory({ results, savedAt: age(89), version: SEARCH_VERSION }), sources: [source] });
      expect(source).not.toHaveBeenCalled();
      await lookup(code, { rules, store: memory({ results, savedAt: age(91), version: SEARCH_VERSION }), sources: [source] });
      expect(source).toHaveBeenCalledTimes(1);
    }
  });

  it("goes on without an optional source, but does not save a miss then", async () => {
    const optional = async () => { throw new OptionalSourceFailed("down"); };
    const store = memory();
    const web = async () => [];
    expect((await lookup(code, { rules, store, web, sources: [optional, async () => null] })).status).toBe("unknown");
    expect(store.put).not.toHaveBeenCalled();
    expect((await lookup(code, { rules, store, web, sources: [optional, async () => found("wheat")] })).status).toBe("chametz");
    expect(store.put).toHaveBeenCalledTimes(1);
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
    expect((await openFacts(code))?.ingredients).toBe("wheat");
    expect(String(fetch.mock.calls[0][0])).toMatch(/^https:\/\/world\.openfoodfacts\.org\//);
  });
  it("does not judge ingredients in another language", async () => {
    reply({ product: { lang: "fr", product_name: "Pain", ingredients_text: "farine de blé" } });
    expect(await openFacts(code)).toMatchObject({ name: "Pain", ingredients: null });
  });
  it("uses the translated ingredients, but trusts a partial list only when it shows chametz", async () => {
    const answer = (product: object) => vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify({ product })));
    const check = async (ids: string[], allergens: string[] = []) => {
      answer({ lang: "fr", ingredients_text: "…", ingredients: ids.map((id) => ({ id })), allergens_tags: allergens });
      return (await lookup(code, { rules: parseList("[chametz]\nwheat\ngluten"), store: null, sources: [openFacts] })).status;
    };
    expect(await check(["en:wheat-flour", "fr:truc"])).toBe("chametz");
    expect(await check(["en:rice", "en:salt"])).toBe("none_found");
    expect(await check(["en:rice", "fr:truc"])).toBe("unknown");
    expect(await check([], ["en:gluten"])).toBe("chametz");
    expect(await check([], ["en:milk"])).toBe("unknown");
  });

  it("turns HTML codes back into characters", async () => {
    reply({ product: { lang: "en", product_name: "M&amp;M", ingredients_text: "sugar, salt &lt; 1%" } });
    expect(await openFacts(code)).toMatchObject({ name: "M&M", ingredients: "sugar, salt < 1%" });
  });
  it("tells missing from failing", async () => {
    reply({}, 404);
    expect(await openFacts(code)).toBeNull();
    reply({}, 503);
    await expect(openFacts(code)).rejects.toThrow();
  });
  it("names the sister database that answered", async () => {
    const answer = new Response(JSON.stringify({ product: { lang: "en", product_name: "Soap", ingredients_text: "water" } }));
    Object.defineProperty(answer, "url", { value: `https://world.openbeautyfacts.org/api/v2/product/${code}.json` });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(answer);
    expect(await openFacts(code)).toMatchObject({ source: "Open Beauty Facts", url: `https://world.openbeautyfacts.org/product/${code}` });
  });
  it("reads active and inactive ingredients from a drug label", async () => {
    const openfda = { brand_name: ["Mouthwash"] };
    reply({ results: [
      { set_id: "old", effective_time: "20200101", openfda, inactive_ingredient: ["Inactive ingredients water"] },
      { set_id: "new", effective_time: "20250101", openfda, active_ingredient: ["Active ingredient (in each mL) Purpose Menthol 0.04%"], inactive_ingredient: ["Inactive ingredients: Water, Alcohol (21.6%)"] },
      { set_id: "newer", effective_time: "20260101", openfda, active_ingredient: ["Menthol"] },
    ] });
    expect(await drugLabels(code)).toMatchObject({ name: "Mouthwash", ingredients: "Menthol 0.04%, Water, Alcohol (21.6%)" });
    reply({ results: [{ openfda, active_ingredient: ["Menthol"] }] });
    expect(await drugLabels(code)).toMatchObject({ partial: true });
    reply({}, 404);
    expect(await drugLabels(code)).toBeNull();
    reply({}, 429);
    await expect(drugLabels(code)).rejects.toThrow(OptionalSourceFailed);
  });
  it("ignores USDA products with a different barcode", async () => {
    reply({ foods: [{ gtinUpc: "999999999999", ingredients: "RICE" }] });
    expect(await usda(code)).toBeNull();
    reply({ foods: [{ gtinUpc: "999999999999" }, { gtinUpc: "00012345678905", fdcId: 7, ingredients: "WHEAT" }] });
    expect((await usda(code))?.ingredients).toBe("WHEAT");
  });
});
