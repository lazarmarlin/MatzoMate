import { describe, expect, it, vi } from "vitest";
import { SEARCH_VERSION } from "../lib/lookup";
import { findByName, saveNames } from "../lib/names";
import { nameKey } from "../lib/product-name";
import type { SourceResult } from "../lib/sources";
import type { Saved, Store } from "../lib/store";

const code = "8683382460413";
const find = (name: string, web: SourceResult["web"] = "maybe"): SourceResult =>
  ({ source: "a.example", url: `https://a.example/${name}`, name, brand: null, ingredients: "water, sugar", web });

function memory() {
  const rows = new Map<string, Saved>();
  const store: Store = {
    get: async (key) => rows.get(key) ?? null,
    put: async (key, results, version, ai) => { rows.set(key, { results, version, ai, savedAt: new Date() }); },
  };
  return { rows, store };
}
const setup = (web: SourceResult[], deep: SourceResult[]) => {
  const { rows, store } = memory();
  const search = vi.fn(async () => web);
  const ai = vi.fn(async () => deep);
  return { rows, search, ai, run: (name: string, isDeep = false, barcode: string | null = null) => findByName(name, { barcode, deep: isDeep, search, ai, store }) };
};

describe("finding products by name", () => {
  it("gives the same product the same key", () => {
    const key = nameKey("Spiko Extra Fruity Blueberry");
    expect(nameKey("Mr. Spiko extra fruity blueberry-flavored 250ml")).toBe(key);
    expect(nameKey("blueberry SPIKO, extra fruity")).toBe(key);
    expect(nameKey("Spiko Extra Fruity Lemon")).not.toBe(key);
    expect(nameKey("V8 vegetable juice")).not.toBe(nameKey("vegetable juice"));
    expect(nameKey("Heinz 57")).not.toBe(nameKey("Heinz"));
  });
  it("pays for a name once, also when somebody words it differently", async () => {
    const { run, search, ai } = setup([], [find("Spiko Blueberry", "name")]);
    expect((await run("Spiko Blueberry")).results).toEqual([]);
    await run("Spiko Blueberry", true);
    expect(await run("blueberry spiko 250ml")).toMatchObject({ saved: true, usedAI: true, results: [{ name: "Spiko Blueberry" }] });
    expect(await run("Spiko Blueberry", true, code)).toMatchObject({ saved: true });
    expect([search.mock.calls.length, ai.mock.calls.length]).toEqual([1, 1]);
  });
  it("remembers for 90 days that nothing was found", async () => {
    const { run, rows, ai } = setup([], []);
    await run("Rainbow Mango", true);
    await run("Rainbow Mango", true);
    expect(ai).toHaveBeenCalledTimes(1);
    rows.get(nameKey("Rainbow Mango"))!.savedAt = new Date(Date.now() - 91 * 86_400_000);
    await run("Rainbow Mango", true);
    expect(ai).toHaveBeenCalledTimes(2);
  });
  it("still lets the AI look after a saved normal search, and keeps both", async () => {
    const { run } = setup([find("Spiko Pear")], [find("Spiko Apple"), find("Spiko Blueberry", "name")]);
    await run("Spiko Soda");
    expect(await run("Spiko Soda")).toMatchObject({ saved: true, usedAI: false });
    await run("Spiko Soda", true);
    expect((await run("Spiko Soda")).results.map(({ name }) => name)).toEqual(["Spiko Blueberry", "Spiko Apple", "Spiko Pear"]);
  });
  it("changes a barcode's answer only when the page has the barcode", async () => {
    const byName = setup([], [find("Spiko Blueberry", "name")]);
    await byName.run("Spiko Blueberry", true, code);
    expect(byName.rows.has(code)).toBe(false);
    const byCode = setup([], [find("Spiko Blueberry", "barcode"), find("Spiko Pear")]);
    await byCode.run("Spiko Blueberry", true, code);
    expect(byCode.rows.get(code)!.results.map(({ name }) => name)).toEqual(["Spiko Blueberry"]);
  });
  it("doesn't save a failed search, and works without the database", async () => {
    const { rows, store } = memory();
    const ai = async () => { throw new Error("down"); };
    await expect(findByName("Spiko Pear", { barcode: null, deep: true, search: async () => [], ai, store })).rejects.toThrow("down");
    expect(rows.size).toBe(0);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = async () => { throw new Error("down"); };
    expect(await findByName("Spiko Pear", { barcode: null, deep: false, search: async () => [find("Spiko Pear")], ai: null, store: { get: broken, put: broken } }))
      .toMatchObject({ results: [{ name: "Spiko Pear" }] });
    vi.restoreAllMocks();
  });
  it("finds a scanned product by its name, without replacing a fuller answer", async () => {
    const { rows, store } = memory();
    await saveNames([{ ...find("Bissli Onion"), brand: "Osem" }, find("Soda")], store);
    expect([...rows.keys()]).toEqual([nameKey("Osem Bissli Onion")]);
    rows.set(nameKey("Kedem Biscuits"), { results: [find("one"), find("two")], version: SEARCH_VERSION, savedAt: new Date(), ai: true });
    await saveNames([find("Kedem Biscuits")], store);
    expect(rows.get(nameKey("Kedem Biscuits"))!.results).toHaveLength(2);
  });
});
