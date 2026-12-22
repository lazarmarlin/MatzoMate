import { describe, expect, it } from "vitest";
import { agreement, visibleSize } from "../lib/scanner";

const code = (rawValue: string) => ({ rawValue, format: "ean_13" });
const a = code("0077544826007");
const b = code("0012345678905");

describe("scanning", () => {
  it("accepts a code once two frames agree", () => {
    const accept = agreement();
    expect([accept(a, 0), accept(b, 100), accept(a, 200), accept(a, 300)]).toEqual([false, false, false, true]);
  });
  it("ignores codes that fail the check digit and frames far apart", () => {
    const accept = agreement();
    const wrong = code("0077544826008");
    expect([accept(wrong, 0), accept(wrong, 100), accept(a, 200), accept(a, 5000)]).toEqual([false, false, false, false]);
  });
  it("counts the same code again only after it was out of view", () => {
    const accept = agreement();
    accept(a, 0);
    expect(accept(a, 100)).toBe(true);
    expect([accept(a, 3000), accept(a, 6000), accept(a, 6100)]).toEqual([false, false, false]);
    expect([accept(a, 11000), accept(a, 11100)]).toEqual([false, true]);
  });
  it("finds the part of the video that is on screen", () => {
    expect(visibleSize({ width: 1080, height: 1920 }, { width: 400, height: 300 })).toEqual({ width: 1080, height: 810 });
    expect(visibleSize({ width: 1920, height: 1080 }, { width: 400, height: 300 })).toEqual({ width: 1440, height: 1080 });
  });
});
