import type { CheckResult } from "../lib/lookup.ts";
import type { NameMatch } from "../lib/web.ts";

/** What the texting program needs from Matzo Mate. All lookups and verdicts happen there. */
export interface App {
  check(barcode: string, deep?: boolean): Promise<CheckResult>;
  front(image: Buffer, type: string): Promise<string | null>;
  search(name: string, deep?: boolean): Promise<{ matches: NameMatch[]; ai: boolean }>;
}

export class SignInNeeded extends Error {}
class AppError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const TIMEOUT_MS = 310_000; // An AI search may take five minutes.

export function connect(address: string, bypass?: string): App {
  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(new URL(path, address), {
      ...init,
      redirect: "manual", // Vercel sends strangers to its sign-in page.
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { ...init.headers, ...(bypass && { "x-vercel-protection-bypass": bypass }) },
    });
    if (response.status === 401 || (response.status >= 300 && response.status < 400)) {
      throw new SignInNeeded("Matzo Mate asked to sign in. Check BYPASS_SECRET in texting/.env.");
    }
    if (response.status === 429) throw new AppError(429, "Matzo Mate's daily limit for visitors is reached. Check BYPASS_SECRET in texting/.env.");
    if (!response.ok) throw new AppError(response.status, `Matzo Mate answered ${response.status} to ${path.split("?")[0]}`);
    return (await response.json()) as T;
  }
  return {
    check: (barcode, deep) => call(`/api/check/${barcode}${deep ? "?deep" : ""}`),
    front: async (image, type) =>
      (await call<{ name: string | null }>("/api/front", { method: "POST", body: new Uint8Array(image), headers: { "content-type": type } })).name,
    search: (name, deep) =>
      call<{ matches: NameMatch[]; ai: boolean }>(`/api/name?q=${encodeURIComponent(name.slice(0, 120))}${deep ? "&deep=" : ""}`).catch((error) => {
        // The app turns down names that say nothing, such as "snack".
        if (error instanceof AppError && error.status === 400) return { matches: [], ai: false };
        throw error;
      }),
  };
}
