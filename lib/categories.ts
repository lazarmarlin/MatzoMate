export const CATEGORIES = {
  snacks: "Snacks and sweets",
  drinks: "Drinks",
  pantry: "Pantry and sauces",
  fresh: "Fresh, dairy and frozen",
  beauty: "Beauty and personal care",
  medicine: "Medicine and vitamins",
  household: "Household",
  baby: "Baby",
  pets: "Pets",
  other: "Other",
} as const;
export type Category = keyof typeof CATEGORIES;

export const isCategory = (value: unknown): value is Category => typeof value === "string" && Object.hasOwn(CATEGORIES, value);

/** A product on the browse page. */
export interface Listed {
  barcode: string;
  name: string;
  brand: string | null;
  category: Category;
  /** True when it has extracts, which have to be judged case by case. */
  extracts: boolean;
}
