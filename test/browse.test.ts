import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { namesGrain, toListed } from "../lib/browse";
import { parseList } from "../lib/list";
import { sortProducts } from "../lib/sort";
import type { SourceResult } from "../lib/sources";

const rules = parseList(readFileSync("test/ingredients.txt", "utf8"));
/** Like Lazar's list, this one doesn't have the grains. */
const noGrains = parseList("[chametz]\nyeast\nalcohol\n[check]\nmint extract\n[allowed]\nrice flour\ngluten free\ncetyl alcohol");
const found = (ingredients: string | null, more: Partial<SourceResult> = {}): SourceResult =>
  ({ source: "Open Food Facts", url: "https://x.example", name: "Thing", brand: null, ingredients, ...more });
const list = (...results: SourceResult[]) => toListed({ barcode: "0012345678905", results, category: null }, noGrains);

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("what the browse page lists", () => {
  it("lists a product with no chametz, and marks extracts", () => {
    expect(list(found("sugar, salt", { brand: "Acme" }))).toMatchObject({ name: "Thing", brand: "Acme", extracts: false });
    expect(list(found("sugar, mint extract"))).toMatchObject({ extracts: true });
    expect(list(found("water, cetyl alcohol, rice flour"))).not.toBeNull();
  });
  it.each([
    ["chametz", [found("sugar, yeast")]],
    ["no ingredients", [found(null)]],
    ["a partial list", [found("sugar, salt", { partial: true })]],
    ["a match by name", [found("sugar, salt", { web: "name" })]],
    ["only a suggestion", [found("sugar, salt", { web: "maybe" })]],
    ["traces of chametz", [found("sugar, salt. May contain yeast")]],
    ["no name", [found("sugar, salt", { name: null })]],
    ["wheat, which the list doesn't have", [found("Wheat Flour, sugar")]],
    ["wheat in the allergens", [found("starch, sugar. Contains: Wheat")]],
    ["chametz in its name", [found("water, sugar", { name: "Yeast Drink" })]],
    ["wheat in its name", [found("starch, sugar", { name: "Wheat Thins" })]],
    ["wheat according to another source", [found("starch, sugar"), found("wheat starch, sugar", { partial: true })]],
  ])("leaves out %s", (_, results) => expect(list(...results)).toBeNull());

  it.each(["oats", "Colloidal Oatmeal 1%", "Avena Sativa (Oat) Kernel Extract", "hydrolyzed wheat protein", "Triticum Vulgare Germ Oil", "Hordeum Vulgare", "rye", "enriched flour", "gluten free oats", "wheatgerm", "bread crumbs"])(
    "takes %s for a grain", (text) => expect(namesGrain(text, rules)).toBe(true));
  it.each(["rice flour", "buckwheat", "buckwheat flour", "gluten free", "goats milk", "corn starch", "sugar"])(
    "doesn't take %s for a grain", (text) => expect(namesGrain(text, rules)).toBe(false));
});

it("sorts products, and ignores numbers that aren't there", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify({
    id: "m", type: "message", role: "assistant", model: "x", stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 },
    content: [{ type: "text", text: JSON.stringify({ products: [{ number: 2, category: "beauty" }, { number: 9, category: "drinks" }, { number: 1, category: "nonsense" }] }) }],
  }), { headers: { "Content-Type": "application/json" } }));
  expect([...await sortProducts([{ barcode: "1", name: "A", brand: null }, { barcode: "2", name: "B", brand: null }])]).toEqual([["2", "beauty"]]);
});
