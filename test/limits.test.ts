import { afterEach, describe, expect, it, vi } from "vitest";
import { isTrusted, limited, limiter, LimitReached, LIMITS, visitorOf, type Count } from "../lib/limits";
import { parseList } from "../lib/list";
import { lookup } from "../lib/lookup";

const from = (ip: string, headers: Record<string, string> = {}) => new Request("http://app.test/", { headers: { "x-real-ip": ip, ...headers } });
const counter = () => {
  const counts = new Map<string, number>();
  const count: Count = async (key, limit) => {
    if ((counts.get(key) ?? 0) >= limit) return false;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return true;
  };
  return { counts, count };
};
const use = async (times: number, spend: () => Promise<void>) => { for (let i = 0; i < times; i++) await spend(); };

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
vi.spyOn(console, "warn").mockImplementation(() => {});

describe("limits", () => {
  it("stops one visitor without stopping others", async () => {
    const { count } = counter();
    const [one, two] = [limiter(from("1.1.1.1"), count), limiter(from("2.2.2.2"), count)];
    await use(LIMITS.ai.visitor, () => one("ai"));
    await expect(one("ai")).rejects.toThrow(LimitReached);
    await expect(one("web")).resolves.toBeUndefined();
    await expect(two("ai")).resolves.toBeUndefined();
  });
  it("stops everyone at the total, however many visitors there are", async () => {
    const { count } = counter();
    for (let i = 0; i < LIMITS.ai.all; i++) await limiter(from(`1.1.1.${i}`), count)("ai");
    await expect(limiter(from("9.9.9.9"), count)("ai")).rejects.toThrow(LimitReached);
  });
  it("doesn't limit the texting program, but does limit a wrong secret", async () => {
    vi.stubEnv("VERCEL_AUTOMATION_BYPASS_SECRET", "right");
    const { count, counts } = counter();
    await use(LIMITS.ai.visitor + 5, () => limiter(from("1.1.1.1", { "x-vercel-protection-bypass": "right" }), count)("ai"));
    expect(counts.size).toBe(0);
    expect(isTrusted(from("1.1.1.1", { "x-vercel-protection-bypass": "wrong" }))).toBe(false);
    expect(isTrusted(from("1.1.1.1"))).toBe(false);
    vi.stubEnv("VERCEL_AUTOMATION_BYPASS_SECRET", "");
    expect(isTrusted(from("1.1.1.1", { "x-vercel-protection-bypass": "" }))).toBe(false);
  });
  it("runs nothing that costs money when it can't count, but still checks", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const spend = limiter(from("1.1.1.1"), async () => { throw new Error("down"); });
    for (const kind of ["ai", "web", "front"] as const) await expect(spend(kind)).rejects.toThrow("down");
    await expect(spend("check")).resolves.toBeUndefined();
  });
  it("hides the address, and counts a home's IPv6 addresses as one", () => {
    expect(visitorOf(from("1.2.3.4"))).not.toContain("1.2.3.4");
    expect(visitorOf(from("2001:db8:1:2::5"))).toBe(visitorOf(from("2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd")));
    expect(visitorOf(from("2001:db8:1:2::5"))).not.toBe(visitorOf(from("2001:db8:1:3::5")));
    expect(visitorOf(from("2001:db8::5"))).toBe(visitorOf(from("2001:db8:0:0:1::")));
  });
  it("says so in the result, saves no miss, and still lets the AI look", async () => {
    const full = async () => { throw new LimitReached(); };
    const store = { get: vi.fn(async () => null), put: vi.fn(async () => {}) };
    const web = limited(async () => [], full, "web");
    const options = { rules: parseList("[chametz]\nwheat"), sources: [async () => null], web, store };
    expect(await lookup("0077544826007", { ...options, ai: async () => [] })).toMatchObject({ status: "unknown", ai: "next", limited: true });
    expect(await lookup("0077544826007", { ...options, ai: limited(async () => [], full, "ai"), deep: true })).toMatchObject({ ai: "failed", limited: true });
    expect(await lookup("0077544826007", { ...options, ai: null })).toMatchObject({ status: "unknown", limited: true });
    expect(store.put).not.toHaveBeenCalled();
  });
});
