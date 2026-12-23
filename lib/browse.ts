import type { Category, Listed } from "./categories";
import type { Rule } from "./list";
import { combine } from "./lookup";
import type { SourceResult } from "./sources";
import { judge } from "./verdict";

/** A saved product. The category is null until the AI has sorted it. */
export interface Row {
  barcode: string;
  results: SourceResult[];
  category: Category | null;
}

// The five grains and what is made of them, also under their Latin names on beauty products.
const GRAIN = /(?<!\p{L})(?:wheat\p{L}*|barley|rye|oats?|oatmeal|oatmilk|spelt|gluten|semolina|durum|farro|emmer|einkorn|kamut|khorasan|triticale|bulgu?r|couscous|farina|freekeh|graham|seitan|panko|bread ?crumbs?|flours?|triticum|hordeum|secale|avena)(?!\p{L})/iu;

/**
 * True when the text names a grain that can be chametz. This decides only what the browse page leaves out. Lazar's
 * list doesn't have the grains, but a page that people pick products from must not offer them wheat. "Rice flour" and
 * the other exceptions of the list are fine here too.
 */
export function namesGrain(text: string, rules: Rule[]): boolean {
  const rest = rules.filter((rule) => rule.group === "allowed").reduce((left, rule) => left.replace(rule.pattern, " "), text);
  return GRAIN.test(rest);
}

/**
 * The product as the browse page shows it, or null when it doesn't belong there. It must have a whole ingredient list
 * without chametz, not even as a trace, that was found by barcode: a match by name can be another product.
 */
export function toListed({ barcode, results, category }: Row, rules: Rule[]): Omit<Listed, "category"> & { category: Category | null } | null {
  const { status, name, brand, web, ingredients, extracts } = combine(barcode, results, rules);
  if (status !== "none_found" || web === "name" || !name) return null;
  if (ingredients.length < 2 && !/\p{L}{3}/u.test(ingredients[0]?.text ?? "")) return null;
  if (ingredients.some((item) => item.flag === "trace")) return null;
  // "Birch Beer" on the front counts, even if the ingredients don't say it.
  if (judge(name, rules).status === "chametz") return null;
  // Any source that names a grain counts, also one whose list wasn't used.
  if (namesGrain([name, ...results.map((result) => `${result.name ?? ""}, ${result.ingredients ?? ""}`)].join(", "), rules)) return null;
  return { barcode, name, brand: brand && !name.toLowerCase().includes(brand.toLowerCase()) ? brand : null, category, extracts: extracts.length > 0 };
}
