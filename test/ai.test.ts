import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { searchWithAI } from "../lib/ai";
import { parseList } from "../lib/list";
import { lookup, SEARCH_VERSION } from "../lib/lookup";
import { completeList } from "../lib/page";
import type { SourceResult } from "../lib/sources";
import type { Saved, Store } from "../lib/store";

const code = "0077544826007";
const known = { name: "Osem Bissli Onion", brand: "Osem" };
const url = "https://shop.example/osem-bissli-onion";
const list = "Wheat Flour, Palm Oil, Onion Powder, Salt";
const page = (text: string, title = "Osem Bissli Onion 2.5 oz", at = url) => ({
  type: "web_fetch_tool_result", tool_use_id: "f", content: { type: "web_fetch_result", url: at, retrieved_at: null,
    content: { type: "document", title, citations: null, source: { type: "text", media_type: "text/plain", data: text } } },
});
const report = (...pages: object[]) => ({ type: "tool_use", id: "r", name: "report", input: { pages:
  pages.map((one) => ({ url, product_name: "Osem Bissli Onion", ingredients: list, same_product: true, ...one })) } });
const usage = { input_tokens: 1, output_tokens: 1 };

/** Answers each request to the AI with the next message. */
function replies(...messages: { stop?: string; content: object[] }[]) {
  const mock = vi.spyOn(globalThis, "fetch");
  for (const { stop = "tool_use", content } of messages) {
    mock.mockResolvedValueOnce(new Response(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "x", stop_reason: stop, usage, content }),
      { headers: { "Content-Type": "application/json" } }));
  }
  return mock;
}

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("checking a copied list against its page", () => {
  it.each([
    [`Ingredients: ${list}.\nReviews`, list],
    [`INGREDIENTS\n\nWHEAT FLOUR, PALM OIL,\nONION POWDER, SALT`, "WHEAT FLOUR, PALM OIL, ONION POWDER, SALT"],
    [`Ingredients: ${list}. Contains: Wheat.`, `${list}. Contains: Wheat`],
  ])("accepts %j", (text, expected) => expect(completeList(text, list)).toBe(expected));
  it("leaves out headings between the list and the allergens", () => {
    const text = `Ingredients: ${list}.\n#### Allergens and safety warnings\nAllergen Information: Contains wheat.`;
    expect(completeList(text, `${list}. Allergens and safety warnings Allergen Information: Contains wheat.`)).toBe(`${list}. Contains wheat`);
  });
  it.each([
    ["is made up", "Ingredients: Corn, Palm Oil, Salt."],
    ["goes on after it", `Ingredients: ${list}, Barley Malt.`],
    ["goes on in brackets", `Ingredients: ${list} (Sea Salt, Barley).`],
    ["starts before it", `Ingredients: Barley, ${list}.`],
    ["is cut off", `Ingredients: ${list}... Read more`],
    ["is no ingredient list", `Goes well with ${list}.`],
  ])("rejects a list that %s", (_, text) => expect(completeList(text, list)).toBeNull());
});

describe("AI search", () => {
  it("returns a list that the opened page has", async () => {
    replies({ content: [page(`Ingredients: ${list}.`), report({})] });
    expect(await searchWithAI(code, known)).toMatchObject([{ url, web: "name", ai: true, source: "shop.example" }]);
  });
  it("says so when the page shows the barcode", async () => {
    replies({ content: [page(`UPC 077544826007\nIngredients: ${list}.`), report({})] });
    expect(await searchWithAI(code, known)).toMatchObject([{ web: "barcode" }]);
  });
  it("ignores pages it never opened and lists the page doesn't have", async () => {
    replies({ content: [report({})] });
    expect(await searchWithAI(code, known)).toEqual([]);
    replies({ content: [page("Ingredients: Corn, Salt."), report({})] });
    expect(await searchWithAI(code, known)).toEqual([]);
  });
  it("finds the opened page when its address was copied with a mistake, but only on the same site", async () => {
    replies({ content: [page(`Ingredients: ${list}.`), report({ url: "https://shop.example/osem-bisli-onion" })] });
    expect(await searchWithAI(code, known)).toMatchObject([{ url }]);
    replies({ content: [page(`Ingredients: ${list}.`), report({ url: "https://other.example/osem-bissli-onion" })] });
    expect(await searchWithAI(code, known)).toEqual([]);
  });
  it("only suggests when it is unsure, the brand is another, or nothing says what the barcode is", async () => {
    replies({ content: [page(`Ingredients: ${list}.`, "Osem Bissli Onion Smokey Mix"), report({ same_product: false })] });
    expect(await searchWithAI(code, known)).toMatchObject([{ web: "maybe" }]);
    replies({ content: [page(`Ingredients: ${list}.`), report({})] });
    expect(await searchWithAI(code, { name: "Elite Bissli Onion", brand: "Elite" })).toMatchObject([{ web: "maybe" }]);
    replies({ content: [page(`Ingredients: ${list}.`), report({})] });
    expect(await searchWithAI(code, null)).toMatchObject([{ web: "maybe" }]);
  });
  it("takes the page's whole list when less was copied", async () => {
    replies({ content: [page(`Ingredients: ${list}. Barley Malt, Yeast.`), report({})] });
    expect((await searchWithAI(code, known))[0].ingredients).toContain("Barley Malt");
  });
  it("continues a paused search and remembers the pages from before the pause", async () => {
    const mock = replies({ stop: "pause_turn", content: [page(`Ingredients: ${list}.`)] }, { content: [report({})] });
    expect(await searchWithAI(code, known)).toHaveLength(1);
    expect(mock).toHaveBeenCalledTimes(2);
  });
  it("asks for the report when the AI answers in words", async () => {
    replies({ stop: "end_turn", content: [page(`Ingredients: ${list}.`), { type: "text", text: "Found it." }] }, { content: [report({})] });
    expect(await searchWithAI(code, known)).toHaveLength(1);
  });
  it("trusts an exact name when the AI is too careful", async () => {
    const pickles = { name: "Liebers Kosher Dill Pickles Whole", brand: "Liebers" };
    const text = "Ingredients: Cucumbers, Water, Salt.";
    const copied = { ingredients: "Cucumbers, Water, Salt", same_product: false };
    replies({ content: [page(text, "Lieber's Whole Kosher Dill Pickles 24 oz"), report(copied)] });
    expect(await searchWithAI(code, pickles)).toMatchObject([{ web: "name" }]);
    replies({ content: [page(text, "Lieber's Whole Spicy Dill Pickles 24 oz"), report(copied)] });
    expect(await searchWithAI(code, pickles)).toMatchObject([{ web: "maybe" }]);
  });
  it("fails, instead of finding nothing, when it was cut short", async () => {
    replies({ stop: "max_tokens", content: [] });
    await expect(searchWithAI(code, known)).rejects.toThrow("max_tokens");
  });
});

describe("AI search in a lookup", () => {
  const rules = parseList("[chametz]\nwheat");
  const nameOnly = async (): Promise<SourceResult> => ({ source: "Open Food Facts", url: "https://off.example", ...known, ingredients: null });
  const find = async (): Promise<SourceResult[]> => [{ source: "shop.example", url, name: "Osem Bissli Onion", brand: null, ingredients: list, web: "name", ai: true }];
  const memory = () => {
    let saved: Saved | null = null;
    return { get: vi.fn(async () => saved), put: vi.fn(async (_: string, results: SourceResult[], version: number, ai?: boolean) => {
      saved = { results, version, ai, savedAt: new Date() };
    }) } satisfies Store;
  };

  it("runs once, only when asked, and shares what it found", async () => {
    const [ai, store] = [vi.fn(find), memory()];
    const options = { rules, sources: [nameOnly], web: async () => [], ai, store };
    expect(await lookup(code, options)).toMatchObject({ status: "unknown", ai: "next" });
    expect(ai).not.toHaveBeenCalled();
    expect(await lookup(code, { ...options, deep: true })).toMatchObject({ status: "chametz", ai: "done", source: "shop.example" });
    expect(ai).toHaveBeenCalledWith(code, known);
    expect(await lookup(code, options)).toMatchObject({ status: "chametz", saved: true });
    expect(ai).toHaveBeenCalledTimes(1);
  });
  it("remembers that it found nothing", async () => {
    const [ai, store] = [vi.fn(async () => []), memory()];
    const options = { rules, sources: [nameOnly], web: async () => [], ai, store, deep: true };
    for (let i = 0; i < 2; i++) expect(await lookup(code, options)).toMatchObject({ status: "unknown", ai: "done" });
    expect(ai).toHaveBeenCalledTimes(1);
  });
  it("doesn't run for a product the databases have", async () => {
    const ai = vi.fn(find);
    await lookup(code, { rules, sources: [async () => ({ ...(await nameOnly()), ingredients: "sugar" })], ai, store: null, deep: true });
    expect(ai).not.toHaveBeenCalled();
  });
  it("tries again after a failure, and makes up for a failed web search", async () => {
    const store = memory();
    const down = async () => { throw new Error("down"); };
    const options = { rules, sources: [nameOnly], web: down, store, deep: true };
    expect(await lookup(code, { ...options, ai: down })).toMatchObject({ status: "unknown", ai: "failed" });
    expect(store.put).not.toHaveBeenCalled();
    expect(await lookup(code, { ...options, ai: find })).toMatchObject({ status: "chametz" });
    expect(store.put).toHaveBeenLastCalledWith(code, expect.anything(), SEARCH_VERSION, true);
  });
});
