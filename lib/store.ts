import { neon } from "@neondatabase/serverless";
import type { Row } from "./browse";
import { isCategory, type Category } from "./categories";
import type { SourceResult } from "./sources";

export interface Saved {
  results: SourceResult[];
  savedAt: Date;
  /** The version of the search that made this. */
  version: number;
  /** True when the AI search ran too. */
  ai?: boolean;
}

/** The key is a barcode, or what `nameKey` makes of a name. */
export interface Store {
  get(key: string): Promise<Saved | null>;
  put(key: string, results: SourceResult[], version: number, ai?: boolean): Promise<void>;
}

/** The saved products, for the browse page. */
export interface Catalog {
  list(): Promise<Row[]>;
  setCategories(categories: Map<string, Category>): Promise<void>;
}

function postgres(url: string): Store & Catalog {
  const sql = neon(url);
  let ready: Promise<unknown> | undefined;
  const init = () =>
    (ready ??= sql
      .transaction([
        sql`CREATE TABLE IF NOT EXISTS products (
          barcode  text PRIMARY KEY,
          results  jsonb NOT NULL,
          saved_at timestamptz NOT NULL DEFAULT now()
        )`,
        sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1`,
        sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS ai boolean NOT NULL DEFAULT false`,
        sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS category text`,
      ])
      .catch((error) => {
      ready = undefined; // Try again on the next request.
      throw error;
    }));

  return {
    async get(key) {
      await init();
      const [row] = await sql`SELECT results, version, ai, extract(epoch FROM saved_at)::float8 AS saved FROM products WHERE barcode = ${key}`;
      return row
        ? { results: row.results as SourceResult[], savedAt: new Date(row.saved * 1000), version: row.version, ai: row.ai }
        : null;
    },
    async put(key, results, version, ai = false) {
      await init();
      await sql`
        INSERT INTO products (barcode, results, version, ai) VALUES (${key}, ${JSON.stringify(results)}::jsonb, ${version}, ${ai})
        ON CONFLICT (barcode) DO UPDATE SET results = excluded.results, version = excluded.version, ai = excluded.ai, saved_at = now()`;
    },
    async list() {
      await init();
      // The keys that aren't barcodes hold searches by name.
      const rows = await sql`SELECT barcode, results, category FROM products
        WHERE barcode NOT LIKE 'name:%' AND jsonb_array_length(results) > 0 AND saved_at > now() - interval '180 days'
        ORDER BY saved_at DESC LIMIT 5000`;
      return rows.map(({ barcode, results, category }) => ({ barcode, results, category: isCategory(category) ? category : null }));
    },
    async setCategories(categories) {
      if (categories.size === 0) return;
      await init();
      await sql`UPDATE products SET category = sorted.category
        FROM unnest(${[...categories.keys()]}::text[], ${[...categories.values()]}::text[]) AS sorted(barcode, category)
        WHERE products.barcode = sorted.barcode`;
    },
  };
}

/** Null when no database is connected. The app then looks products up every time. */
const database = process.env.DATABASE_URL ? postgres(process.env.DATABASE_URL) : null;
export const store: Store | null = database;
export const catalog: Catalog | null = database;
