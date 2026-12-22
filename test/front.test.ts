import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../app/api/front/route";
import { GET } from "../app/api/name/route";
import { imageType, MAX_BYTES } from "../lib/front";

const jpeg = [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0];
const send = (bytes: number[] | Uint8Array<ArrayBuffer>) => POST(new Request("http://app.test/api/front", { method: "POST", body: new Uint8Array(bytes) }));
const answer = (name: string | null, stop = "end_turn") => new Response(JSON.stringify({
  id: "m", type: "message", role: "assistant", model: "x", stop_reason: stop, usage: { input_tokens: 1, output_tokens: 1 },
  content: [{ type: "text", text: JSON.stringify({ name }) }],
}), { headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("reading the front of a package", () => {
  it("knows an image by its first bytes", () => {
    expect(imageType(new Uint8Array(jpeg))).toBe("image/jpeg");
    expect(imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]))).toBe("image/png");
    expect(imageType(new TextEncoder().encode("RIFF1234WEBPVP8 "))).toBe("image/webp");
    expect(imageType(new TextEncoder().encode("<svg></svg>"))).toBeNull();
  });
  it("returns the name", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(answer(" Spiko  Extra Fruity Blueberry "));
    expect(await (await send(jpeg)).json()).toEqual({ name: "Spiko Extra Fruity Blueberry" });
  });
  it.each([[null, "end_turn"], ["12", "end_turn"], ["Spiko Cola", "refusal"]])("returns no name for %j, %s", async (name, stop) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(answer(name, stop));
    expect(await (await send(jpeg)).json()).toEqual({ name: null });
  });
  it("doesn't pay for something that is no photo, or too big", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const big = new Uint8Array(MAX_BYTES + 1);
    big.set(jpeg);
    for (const body of [[], [1, 2, 3], big]) expect((await send(body)).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("tells a damaged photo from an AI that is unavailable", async () => {
    const fails = (status: number, message: string) => vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message } }), { status, headers: { "Content-Type": "application/json", "x-should-retry": "false" } }));
    fails(400, "Could not process image");
    expect((await send(jpeg)).status).toBe(400);
    fails(400, "Your credit balance is too low");
    expect((await send(jpeg)).status).toBe(503);
    fails(500, "Overloaded");
    expect((await send(jpeg)).status).toBe(503);
  });
});

it("rejects a broken barcode for an AI name search, but allows none", async () => {
  expect((await GET(new Request("http://app.test/api/name?q=Spiko+Blueberry&deep=123"))).status).toBe(400);
  expect((await GET(new Request("http://app.test/api/name?q=Spiko+Blueberry&deep="))).status).toBe(200);
});
