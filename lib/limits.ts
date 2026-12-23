import { createHash, timingSafeEqual } from "node:crypto";
import { neon } from "@neondatabase/serverless";

/** What one visitor and all visitors together may use in a day (UTC). Raise these when more people use the app. */
export const LIMITS = {
  /** Barcode checks, also of saved products. */
  check: { visitor: 300, all: 20_000 },
  /** Web searches. One takes 1 to 4 of the 1,000 free Tavily credits a month. */
  web: { visitor: 30, all: 150 },
  /** AI searches. One costs about 4 to 5 cents, so all of them cost at most about $2 a day. */
  ai: { visitor: 10, all: 40 },
  /** Photos of the front that the AI reads. One costs well under a cent. */
  front: { visitor: 30, all: 300 },
  /** Sorting up to 60 new products into categories for the browse page. One costs well under a cent. */
  sort: { visitor: 50, all: 50 },
} as const;
export type Kind = keyof typeof LIMITS;

export class LimitReached extends Error {}

/** Adds one to a day's count, unless it is at the limit already. Returns false then. */
export type Count = (key: string, limit: number) => Promise<boolean>;

const digest = (text: string) => createHash("sha256").update(text).digest();

/** The texting program sends the project's bypass secret. It has limits of its own, so these don't apply to it. */
export function isTrusted(request: Request, secret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET): boolean {
  const sent = request.headers.get("x-vercel-protection-bypass");
  return Boolean(secret && sent) && timingSafeEqual(digest(sent!), digest(secret!));
}

/** A code for the visitor's address that can't be turned back into it. Vercel sets the header, so visitors can't fake it. */
export function visitorOf(request: Request, salt = process.env.DATABASE_URL ?? ""): string {
  const address = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
  // One home gets a whole block of IPv6 addresses.
  const block = address.includes(":") && !address.includes(".") ? expand(address).slice(0, 4).join(":") : address;
  return digest(`${salt}\n${block}`).toString("hex").slice(0, 24);
}

function expand(address: string): string[] {
  const [start, end] = address.toLowerCase().split("::").map((half) => (half ? half.split(":") : []));
  const groups = end ? [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end] : start;
  return groups.map((group) => group.replace(/^0+(?=.)/, ""));
}

function postgres(url: string): Count {
  const sql = neon(url);
  let ready: Promise<unknown> | undefined;
  const init = () => (ready ??= sql.transaction([
    sql`CREATE TABLE IF NOT EXISTS usage (day date NOT NULL, key text NOT NULL, count integer NOT NULL, PRIMARY KEY (day, key))`,
    sql`DELETE FROM usage WHERE day < current_date - 1`,
  ]).catch((error) => {
    ready = undefined; // Try again on the next request.
    throw error;
  }));
  return async (key, limit) => {
    await init();
    const rows = await sql`
      INSERT INTO usage (day, key, count) VALUES (current_date, ${key}, 1)
      ON CONFLICT (day, key) DO UPDATE SET count = usage.count + 1 WHERE usage.count < ${limit}
      RETURNING count`;
    return rows.length > 0;
  };
}

const count: Count | null = process.env.DATABASE_URL ? postgres(process.env.DATABASE_URL)
  // Without a database nothing can be counted, so on the public site nothing that costs money may run.
  : process.env.VERCEL ? async () => { throw new Error("No database to count searches in"); } : null;

/**
 * Returns a function to call before anything that costs something. It throws LimitReached when the visitor, or
 * everyone together, has used up the day. It also throws when it can't count, because then there would be no limit.
 * Only a plain check goes on then: it costs nothing.
 */
export function limiter(request: Request, counter: Count | null = count): (kind: Kind) => Promise<void> {
  if (!counter || isTrusted(request)) return async () => {};
  const visitor = visitorOf(request);
  return async (kind) => {
    const { visitor: own, all } = LIMITS[kind];
    let reached: "visitor" | "all" | null;
    try {
      reached = !(await counter(`${kind}:${visitor}`, own)) ? "visitor" : !(await counter(`${kind}:all`, all)) ? "all" : null;
    } catch (error) {
      if (kind !== "check") throw error;
      console.error("Counting a check failed", error);
      return;
    }
    if (!reached) return;
    console.warn("Limit reached", JSON.stringify({ kind, reached }));
    throw new LimitReached(`${kind} limit reached`);
  };
}

/** Counts before each run of a search. */
export const limited = <Args extends unknown[], Result>(
  run: ((...args: Args) => Promise<Result>) | null, spend: (kind: Kind) => Promise<void>, kind: Kind,
) => run && (async (...args: Args): Promise<Result> => {
  await spend(kind);
  return run(...args);
});

export const limitAnswer = () => Response.json({ error: "limit" }, { status: 429 });
