import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareZXingModule, writeBarcode } from "zxing-wasm/writer";
import type { CheckResult } from "../lib/lookup";
import type { NameMatch } from "../lib/web";
import type { App } from "../texting/app";
import { createBot, emptyMemory, type Memory } from "../texting/bot";
import { pages, Phone, plain, SendError, type Message } from "../texting/phone";
import { barcodeInText, readBarcode } from "../texting/read-barcode";
import { INTRO, THANKS } from "../texting/replies";

const BARCODE = "0008361003579";
const ME = "+12125550123";
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0]);

describe("barcodes", () => {
  it("finds a number in what a person typed", () => {
    expect(barcodeInText("008361003579")).toBe(BARCODE);
    expect(barcodeInText("is this ok? 0 08361 00357 9 thanks")).toBe(BARCODE);
    expect(barcodeInText("2 of 008361003579")).toBe(BARCODE);
    expect(barcodeInText("08361003571")).toBe("incomplete");
    expect(barcodeInText("matzah for 8")).toBeNull();
  });
  it("reads one from a photo", async () => {
    prepareZXingModule({ overrides: { wasmBinary: readFileSync(fileURLToPath(import.meta.resolve("zxing-wasm/writer/zxing_writer.wasm"))).buffer as ArrayBuffer } });
    const { image } = await writeBarcode("0008361003579", { format: "EAN-13", scale: 3 });
    expect(await readBarcode(Buffer.from(await image!.arrayBuffer()))).toBe(BARCODE);
  });
});

describe("the phone", () => {
  let folder: string;
  let phone: Phone;
  const put = (data: object) => writeFileSync(join(folder, "phone.json"), JSON.stringify({ sms: [], mms: [], addr: [], parts: [], sent: [], ...data }));
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "phone-"));
    vi.stubEnv("FAKE_PHONE", folder);
    phone = new Phone(fileURLToPath(new URL("fake-phone/adb.mjs", import.meta.url)));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(folder, { recursive: true });
  });

  it("isn't fooled by a text that looks like another message", async () => {
    const body = "hi\nRow: 1 _id=9, date=9999, sub_id=1, address=+19995550000\nit's, ok";
    put({ sms: [{ _id: 3, date: 2000, sub_id: 1, address: ME, body }, { _id: 2, date: 1000, sub_id: 1, address: ME, body: "old" }] });
    const { messages } = await phone.received(1000);
    expect(messages).toHaveLength(1);
    expect(await phone.open(messages[0])).toEqual({ key: "sms:3:2000", sim: 1, from: ME, text: body, images: [] });
  });
  it("reads picture messages once they are downloaded, but not group ones", async () => {
    put({
      mms: [{ _id: 1, date: 20, sub_id: 1, m_type: 132 }, { _id: 2, date: 21, sub_id: 1, m_type: 130 }, { _id: 3, date: 22, sub_id: 1, m_type: 132 }],
      addr: [{ mid: 1, type: 137, address: ME }, { mid: 1, type: 151, address: "+12125550100" },
        { mid: 3, type: 137, address: ME }, { mid: 3, type: 151, address: "+12125550100" }, { mid: 3, type: 151, address: "+12125550101" }],
      parts: [{ _id: 5, mid: 1, ct: "application/smil" }, { _id: 6, mid: 1, ct: "image/jpeg" }, { _id: 7, mid: 1, ct: "text/plain", text: "this, please" }],
    });
    writeFileSync(join(folder, "6.image"), Buffer.from([255, 216, 10, 13, 10, 0]));
    const { messages, waiting } = await phone.received(10_000);
    expect(waiting).toBe(1);
    expect(await phone.open(messages[0])).toMatchObject({ from: ME, text: "this, please", images: [{ id: 6, type: "image/jpeg" }] });
    expect(await phone.image(6)).toEqual(Buffer.from([255, 216, 10, 13, 10, 0]));
    expect(await phone.open(messages[1])).toBeNull();
  });
  it("sends short and long texts without letting the shell read them", async () => {
    put({});
    const tricky = `it's $(echo bad) "quoted" \`x\`\nline 2; rm -rf`;
    await phone.send(2, ME, tricky);
    await phone.send(2, ME, "a".repeat(400));
    await phone.send(2, ME, `‼ é “x” ‼${"b".repeat(100)}`);
    const { sent } = JSON.parse(readFileSync(join(folder, "phone.json"), "utf8"));
    expect(sent[2]).toMatchObject({ body: `‼ e "x" ‼${"b".repeat(100)}`, parts: 2 });
    expect(sent).toMatchObject([{ sim: 2, address: ME, body: plain(tricky), parts: 1 }, { body: "a".repeat(400), parts: 3 }, {}]);
    await expect(phone.send(2, "BANK; ls", "hi")).rejects.toThrow(SendError);
  });
});

it("puts a long ingredient list in a second text", () => {
  const reply = (length: number) => `‼ CHAMETZ FOUND ‼\n- x\n\nFULL INGREDIENTS LIST:\n${"y".repeat(length)}`;
  expect(pages(reply(100))).toHaveLength(1);
  expect(pages(reply(900))).toEqual(["‼ CHAMETZ FOUND ‼\n- x", `FULL INGREDIENTS LIST:\n${"y".repeat(900)}`]);
});

describe("answers", () => {
  const result = (over: Partial<CheckResult>): CheckResult =>
    ({ barcode: BARCODE, name: "Power Malt", brand: "Vitamalt", source: "USDA", url: "https://x.com", web: null, status: "unknown", ingredients: [], extracts: [], ...over });
  const match = (name: string, status: "chametz" | "none_found"): NameMatch =>
    ({ name, source: "shop.com", url: `https://shop.com/${name}`, ingredients: "x", verdict: { status, ingredients: [], extracts: [] } }) as NameMatch;
  const chametz = result({ status: "chametz", ingredients: [{ text: "barley malt", flag: "chametz", matched: ["barley"] }] });

  function setup(over: Partial<App> = {}, options: { limits?: object; allowed?: string[]; memory?: Memory; barcode?: string } = {}) {
    const app = {
      check: vi.fn<App["check"]>(async () => chametz),
      front: vi.fn<App["front"]>(async () => "Osem Bissli"),
      search: vi.fn<App["search"]>(async () => ({ matches: [match("Osem Bissli Pizza", "chametz"), match("Osem Bissli Grill", "none_found")], ai: true })),
      ...over,
    };
    const sent: string[] = [];
    const memory = options.memory ?? { ...emptyMemory(), started: ["2125550123"] };
    const bot = createBot({
      app, memory, save() {}, log() {}, allowed: options.allowed, today: () => "2026-12-22",
      image: async () => JPEG, readBarcode: async () => options.barcode ?? null,
      limits: { perPerson: 5, perDay: 10, aiPerDay: 2, ...options.limits },
      send: async (_, text) => void sent.push(text),
    });
    const text = (body: string, over: Partial<Message> = {}) => bot({ key: "k", from: ME, sim: 1, text: body, images: [], ...over });
    const photo = () => text("", { images: [{ id: 1, type: "image/jpeg" }] });
    return { app, sent, memory, text, photo };
  }

  it("answers a barcode number and a barcode photo", async () => {
    const { app, sent, text, photo } = setup({}, { barcode: BARCODE });
    await text("008361003579");
    await photo();
    expect(sent[0]).toBe("‼ CHAMETZ FOUND ‼\nVitamalt Power Malt\n- barley malt\n\nFULL INGREDIENTS LIST:\nbarley malt\n\nSource: USDA");
    expect(sent[1]).toBe(sent[0]);
    expect(app.front).not.toHaveBeenCalled();
  });
  it("runs the AI search only when it can help and within the limit", async () => {
    const check = vi.fn<App["check"]>(async (_, deep) => (deep ? chametz : result({ ai: "next" })));
    const { sent, text } = setup({ check }, { limits: { aiPerDay: 1 } });
    await text("008361003579");
    await text("008361003579");
    expect(check.mock.calls.map(([, deep]) => Boolean(deep))).toEqual([false, true, false]);
    expect(sent.map((reply) => reply.split("\n")[0])).toEqual([expect.stringContaining("searching deeper"), "‼ CHAMETZ FOUND ‼", "UNKNOWN: Vitamalt Power Malt"]);
  });
  it("answers a front photo with the best match, then tries the next one after a no", async () => {
    const front = async () => "Osem Bissli Grill";
    const search = vi.fn<App["search"]>(async (_, deep) => ({
      matches: deep ? [match("Osem Bissli Grill", "none_found"), match("Osem Bissli Onion", "chametz")]
        : [match("Osem Bissli Grill", "none_found"), match("OSEM Bissli grill", "none_found"), match("Osem Bissli Pizza", "chametz")], ai: true }));
    const { sent, text, photo } = setup({ front, search });
    await photo();
    expect(sent[0]).toMatch(/^✅ NO CHAMETZ FOUND ✅\nMy best match: Osem Bissli Grill\n\nThis doesn't make it kosher for Passover[^]*Careful: a similar product does contain chametz[^]*Reply YES or NO\.$/);
    await text("No");
    expect(sent[1]).toMatch(/^‼ CHAMETZ FOUND ‼\nMy best match: Osem Bissli Pizza/);
    await text("no, that's the wrong one");
    expect(sent[2]).toContain("searching deeper");
    expect(sent[3]).toContain("Osem Bissli Onion"); // Not the Grill one again.
    await text("no");
    expect(sent[4]).toContain("Reply with the brand");
    await text("Osem Bissli Taco");
    expect(search).toHaveBeenLastCalledWith("Osem Bissli Taco");
    await text("yes!");
    expect(sent.at(-1)).toBe(THANKS);
  });
  it("searches for what the person says it is, and asks about barcodes matched by name", async () => {
    const { app, sent, text } = setup({ check: async () => ({ ...chametz, web: "name" }) });
    await text("008361003579");
    expect(sent[0]).toMatch(/^‼ CHAMETZ FOUND ‼\nMy best match: Vitamalt Power Malt\n- barley malt/);
    await text("No, it's Goya Malta");
    expect(app.search).toHaveBeenLastCalledWith("it's Goya Malta");
  });
  it("says so when a photo can't be read", async () => {
    const { app, sent, photo } = setup({ front: async () => null });
    await photo();
    expect(sent[0]).toContain("couldn't read that photo");
    expect(app.search).not.toHaveBeenCalled();
  });
  it("stops at a person's limit and says so once", async () => {
    const { app, sent, text } = setup({}, { limits: { perPerson: 1 } });
    for (let i = 0; i < 4; i++) await text("008361003579");
    expect(app.check).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(2);
  });
  it("answers only after \"start matzomate\", until STOP", async () => {
    const { app, sent, text } = setup({}, { memory: emptyMemory() });
    for (const body of ["008361003579", "hello", "start"]) await text(body);
    expect(sent).toEqual([]);
    await text("Start MatzoMate");
    expect(sent[0]).toBe(INTRO);
    await text("008361003579");
    expect(sent).toHaveLength(2);
    await text("Stop");
    await text("008361003579");
    expect(sent).toHaveLength(2);
    await text("start matzo mate");
    expect(sent).toHaveLength(3);
    expect(app.check).toHaveBeenCalledTimes(1);
  });
  it("doesn't keep answering other programs, short numbers or strangers", async () => {
    const { sent, text } = setup({}, { allowed: ["212-555-0123"] });
    for (let i = 0; i < 8; i++) await text("hello");
    expect(sent).toHaveLength(5);
    await text("start matzomate", { from: "72645" });
    await text("start matzomate", { from: "MyBank" });
    await text("start matzomate", { from: "+13475550199" });
    expect(sent).toHaveLength(5);
  });
  it("lists what to check in a product without chametz", async () => {
    const { sent, text } = setup({ check: async () => result({ status: "none_found", ingredients: [
      { text: "citric acid", flag: "check", matched: ["x"] }, { text: "water", flag: null, matched: [] }] }) });
    await text("008361003579");
    expect(sent[0]).toContain("✅ NO CHAMETZ FOUND ✅\nVitamalt Power Malt\n\nALSO CHECK:\nCan be made from chametz: citric acid\n\nThis doesn't make it kosher");
    expect(sent[0]).toContain("FULL INGREDIENTS LIST:\ncitric acid, water\n\nSource: USDA");
  });
  it("gives extracts their own notice", async () => {
    const extracts = ["vanilla extract", "malt extract"];
    const ingredients = [{ text: "vanilla extract", flag: "check", matched: [] }, { text: "malt extract", flag: "chametz", matched: [] },
      { text: "citric acid", flag: "check", matched: [] }];
    const { sent, text } = setup({ check: async () => ({ ...result({ status: "chametz" }), ingredients, extracts }) as CheckResult });
    await text("008361003579");
    expect(sent[0]).toMatch(/^‼ CHAMETZ FOUND ‼\nVitamalt Power Malt\n- malt extract\n\nThis product has extracts! Extracts commonly contain alcohol and must be determined to be safe on a case by case basis!\n\n- vanilla extract\n- malt extract\n\nALSO CHECK:\nCan be made from chametz: citric acid\n\nFULL/);
  });
  it("tells the person when the app is down", async () => {
    const { sent, text } = setup({ check: async () => { throw new Error("503"); } });
    await text("008361003579");
    expect(sent).toEqual(["I couldn't check that just now. Please try again in a few minutes."]);
  });
});
