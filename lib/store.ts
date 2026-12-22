import { neon } from "@neondatabase/serverless";
import type { SourceResult } from "./sources";

export interface Saved {
  results: SourceResult[];
  savedAt: Date;
}

export interface Store {
  get(barcode: string): Promise<Saved | null>;
  put(barcode: string, results: SourceResult[]): Promise<void>;
}

function postgres(url: string): Store {
  const sql = neon(url);
  let ready: Promise<unknown> | undefined;
  const init = () =>
    (ready ??= sql`
      CREATE TABLE IF NOT EXISTS products (
        barcode  text PRIMARY KEY,
        results  jsonb NOT NULL,
        saved_at timestamptz NOT NULL DEFAULT now()
      )`.catch((error) => {
      ready = undefined; // Try again on the next request.
      throw error;
    }));

  return {
    async get(barcode) {
      await init();
      const [row] = await sql`SELECT results, extract(epoch FROM saved_at)::float8 AS saved FROM products WHERE barcode = ${barcode}`;
      return row ? { results: row.results as SourceResult[], savedAt: new Date(row.saved * 1000) } : null;
    },
    async put(barcode, results) {
      await init();
      await sql`
        INSERT INTO products (barcode, results) VALUES (${barcode}, ${JSON.stringify(results)}::jsonb)
        ON CONFLICT (barcode) DO UPDATE SET results = excluded.results, saved_at = now()`;
    },
  };
}

/** Null when no database is connected. The app then looks products up every time. */
export const store: Store | null = process.env.DATABASE_URL ? postgres(process.env.DATABASE_URL) : null;
