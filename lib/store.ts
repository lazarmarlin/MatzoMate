import { neon } from "@neondatabase/serverless";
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

function postgres(url: string): Store {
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
  };
}

/** Null when no database is connected. The app then looks products up every time. */
export const store: Store | null = process.env.DATABASE_URL ? postgres(process.env.DATABASE_URL) : null;
