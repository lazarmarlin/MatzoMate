import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseList } from "../lib/list";
import { judge } from "../lib/verdict";

const rules = parseList(readFileSync("test/ingredients.txt", "utf8"));
const status = (text: string) => judge(text, rules).status;
const flagOf = (text: string) => judge(text, rules).ingredients[0].flag;

it("can read the list that the app uses", () => {
  expect(parseList(readFileSync("data/ingredients.txt", "utf8")).length).toBeGreaterThan(0);
});

describe("verdicts from the ingredient list", () => {
  it.each([
    "flour, sugar, salt", "Oat flour, sugar", "malted milk", "graham flour", "farro", "bulgur", "seitan",
    "ENRICHED WHEAT FLOUR [WHEAT FLOUR, NIACIN]", "Rolled Oats", "rice and wheat flour", "malt vinegar",
    "Sugar, seasoning (wheat flour, salt), rice", "Rice flour, flour", "Contains: Wheat", "vital wheat gluten",
    "Brewer’s yeast",
  ])("reports chametz: %s", (text) => expect(status(text)).toBe("chametz"));

  it.each([
    "buckwheat flour, water", "rice flour", "Potato starch, baking soda", "corn, maltodextrin", "root beer flavor",
    "gluten-free, sugar", "maltitol", "turkey, salt", "goat milk", "niacin, folic acid",
  ])("does not report chametz: %s", (text) => expect(status(text)).toBe("none_found"));

  it.each(["", "   ", "123, 45%", null])("is unknown without ingredients: %j", (text) =>
    expect(judge(text, rules).status).toBe("unknown"));

  it("separates kitniyot and things to check", () => {
    expect(flagOf("corn syrup")).toBe("kitniyot");
    expect(flagOf("natural flavors")).toBe("check");
    expect(flagOf("sugar")).toBeNull();
  });

  it("treats 'may contain' as a warning, not as an ingredient", () => {
    const result = judge("Sugar, cocoa. May contain wheat, milk.", rules);
    expect(result.status).toBe("none_found");
    expect(result.ingredients.find((item) => /wheat/.test(item.text))?.flag).toBe("trace");
  });

  it("keeps decimals and drops filler", () => {
    const names = judge("Coffee (2.5%), contains 2% or less of: salt", rules).ingredients.map((item) => item.text);
    expect(names).toEqual(["Coffee", "salt"]);
  });
});

describe("reading the list", () => {
  it("uses only what the list says", () => {
    const own = parseList("[chametz]\nsugar\n[allowed]\ncane sugar");
    expect(judge("wheat", own).status).toBe("none_found");
    expect(judge("sugar", own).status).toBe("chametz");
    expect(judge("cane sugar", own).status).toBe("none_found");
  });
  it("rejects mistakes", () => {
    expect(() => parseList("wheat")).toThrow(/heading/);
    expect(() => parseList("[chamets]\nwheat")).toThrow(/unknown heading/);
    expect(() => parseList("[chametz]\nwheat\n[check]\nwheat")).toThrow(/both/);
    expect(() => parseList("[check]\nyeast")).toThrow(/no \[chametz\]/);
  });
});

describe("extracts", () => {
  it.each([
    ["Water, vanilla extract, malt extract, salt", ["vanilla extract", "malt extract"]],
    ["Aqua, Rosmarinus Officinalis (Rosemary) Leaf Extract, Glycerin", ["Rosmarinus Officinalis (Rosemary) Leaf Extract"]],
    ["Spices (paprika, rosemary extract), sugar. May contain wheat", ["rosemary extract"]],
    ["Extractor oil, sugar", []],
    ["", []],
  ])("lists them for %j", (text, extracts) => expect(judge(text, rules).extracts).toEqual(extracts));
  it("doesn't change the verdict", () => {
    expect(judge("water, rosemary extract", rules).status).toBe("none_found");
    expect(judge("wheat, rosemary extract", rules).status).toBe("chametz");
  });
});
