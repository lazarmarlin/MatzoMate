import { spawn } from "node:child_process";

/** One received text or picture message. */
export interface Message {
  /** Stays the same for one message. Android can reuse an id after a message is deleted, so it includes the time. */
  key: string;
  from: string;
  /** The SIM that received it, so that the reply leaves from the same number. */
  sim: number;
  text: string;
  images: { id: number; type: string }[];
}
export type Header = Omit<Message, "text" | "images"> & { kind: "sms" | "mms"; id: number; date: number };

export class PhoneError extends Error {}
/** A text didn't go out, or maybe did. */
export class SendError extends PhoneError {}

const TIMEOUT_MS = 30_000;
const SENT_WITHIN_MS = 45_000;
const FROM = 137; // Address types in a picture message.
const TO = 151;
const DOWNLOADED = 132; // The message type once the phone has fetched a picture message.
const CALLER = "com.android.shell";

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The only symbols that are kept. With one of these in it, a text message holds less than half as much. */
const SYMBOLS = "\u203c\u2705"; // The double exclamation mark and the check mark.

/** Turns text into characters that every phone shows and that fit the most in one text message. */
export function plain(text: string): string {
  const clean = (piece: string) => piece.normalize("NFKD").replace(/[‘’`´]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...")
    .replace(/[[{]/g, "(").replace(/[\]}]/g, ")").replace(/[^\n\x20-\x7e]|[\\^~|]/g, "");
  return text.split(new RegExp(`([${SYMBOLS}])`)).map((piece, index) => (index % 2 ? piece : clean(piece))).join("");
}

/** Splits a long text into parts, which the phone that gets them joins again. */
export function splitText(text: string): string[] {
  const [alone, joined] = /[^\x00-\x7f]/.test(text) ? [70, 67] : [160, 153];
  return text.length <= alone ? [text] : text.match(new RegExp(`[^]{1,${joined}}`, "g"))!;
}

const MAX_PARTS = 8;

/** Cuts a reply in two before its ingredient list when it is too long to arrive well as one text. */
export function pages(reply: string): string[] {
  const text = plain(reply);
  const cut = text.indexOf("\n\nFULL INGREDIENTS LIST:");
  return cut > 0 && splitText(text).length > MAX_PARTS ? [text.slice(0, cut), text.slice(cut + 2)] : [text];
}

/**
 * Arguments for Android's own "send a text" call, in the order of ISms.aidl. It is the same from Android 11 to 16.
 * There, -1 stands for a missing text or list, and 0 for a missing object.
 */
export function sendCommand(sim: number, to: string, text: string): string {
  const parts = splitText(text);
  const start = `i32 ${sim} s16 ${CALLER} i32 -1 s16 ${quote(to)} i32 -1`;
  // The last two: keep a copy in the phone's sent messages, and no message id.
  return parts.length === 1
    ? `service call isms 5 ${start} s16 ${quote(text)} i32 0 i32 0 i32 1 i64 0`
    : `service call isms 8 ${start} i32 ${parts.length} ${parts.map((part) => `s16 ${quote(part)}`).join(" ")} i32 -1 i32 -1 i32 1 i64 0`;
}

/** Explains the usual connection problems. */
function friendly(problem: string): string {
  if (/no devices|device .*not found|device offline/.test(problem)) {
    return "No phone found. Plug it in, unlock it and turn on USB debugging. On Windows, some phones also need their maker's USB driver.";
  }
  if (/unauthorized/.test(problem)) return "Unlock the phone and accept the question about USB debugging.";
  if (/more than one device/.test(problem)) return "More than one phone is connected. Set PHONE_SERIAL in texting/.env.";
  return problem;
}

export class Phone {
  readonly #adb: string;
  readonly #device: string[];

  constructor(adb = "adb", serial?: string) {
    this.#adb = adb;
    this.#device = serial ? ["-s", serial] : [];
  }

  #run(args: string[]): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.#adb, [...this.#device, ...args], { stdio: ["ignore", "pipe", "pipe"], timeout: TIMEOUT_MS });
      const out: Buffer[] = [];
      let problem = "";
      child.stdout.on("data", (data) => out.push(data));
      child.stderr.on("data", (data) => (problem += data));
      child.on("error", (error: NodeJS.ErrnoException) =>
        reject(new PhoneError(error.code === "ENOENT" ? "adb isn't installed, or ADB_PATH in texting/.env is wrong." : error.message)));
      child.on("close", (code) =>
        code === 0 ? resolve(Buffer.concat(out)) : reject(new PhoneError(friendly(problem.trim()) || `adb stopped with code ${code}`)));
    });
  }

  async shell(command: string): Promise<string> {
    return (await this.#run(["shell", command])).toString("utf8").replaceAll("\r\n", "\n");
  }

  async #query(uri: string, columns: string, where?: string): Promise<string> {
    const output = await this.shell(
      `content query --uri content://${uri} --projection ${columns}${where ? ` --where ${quote(where)}` : ""} 2>&1`);
    if (/^(?:Error while accessing provider|\[ERROR\]|java\.)/m.test(output) && !output.startsWith("Row: ")) {
      throw new PhoneError(`The phone refused to show its messages: ${output.trim().split("\n").slice(0, 2).join(" ")}`);
    }
    return output;
  }

  /**
   * Rows of columns that hold only numbers and addresses. Text that a stranger wrote is never read this way:
   * it could contain a line that looks like another row, with someone else's number in it.
   */
  async #rows(uri: string, columns: string[], where?: string): Promise<string[][]> {
    const row = new RegExp(`^Row: \\d+ ${columns.map((column) => `${column}=([^,\\n]*)`).join(", ")}$`, "gm");
    return [...(await this.#query(uri, columns.join(":"), where)).matchAll(row)].map((match) => match.slice(1));
  }

  /** The one text value that the query finds. */
  async #value(uri: string, column: string, where: string): Promise<string> {
    const value = /^Row: 0 \w+=([^]*?)\n?$/.exec(await this.#query(uri, column, where))?.[1] ?? "";
    return value === "NULL" ? "" : value;
  }

  /** The phone's clock, in milliseconds. Messages are dated by it. */
  async now(): Promise<number> {
    return Number(await this.shell("date +%s")) * 1000;
  }

  async info(): Promise<{ model: string; android: number }> {
    const [model, android] = (await this.shell("getprop ro.product.model; getprop ro.build.version.release")).split("\n");
    return { model, android: Number.parseInt(android) };
  }

  /** Messages received after `since`, the oldest first. `waiting` counts picture messages that the phone hasn't fetched yet. */
  async received(since: number): Promise<{ messages: Header[]; waiting: number }> {
    const [sms, mms] = await Promise.all([
      this.#rows("sms/inbox", ["_id", "date", "sub_id", "address"], `date > ${since}`),
      // Picture messages are dated in seconds.
      this.#rows("mms/inbox", ["_id", "date", "sub_id", "m_type"], `date > ${Math.floor(since / 1000)}`),
    ]);
    const messages: Header[] = sms.map(([id, date, sim, from]) =>
      ({ kind: "sms", id: Number(id), date: Number(date), key: `sms:${id}:${date}`, sim: Number(sim), from }));
    for (const [id, date, sim, type] of mms) {
      if (Number(type) === DOWNLOADED) {
        messages.push({ kind: "mms", id: Number(id), date: Number(date) * 1000, key: `mms:${id}:${date}`, sim: Number(sim), from: "" });
      }
    }
    return {
      messages: messages.sort((a, b) => a.date - b.date),
      waiting: mms.filter(([, , , type]) => Number(type) !== DOWNLOADED).length,
    };
  }

  /** Reads the rest of a message, or null when it went to a group, where a reply could reach the wrong people. */
  async open(header: Header): Promise<Message | null> {
    const { kind, id, date: _, ...message } = header;
    if (kind === "sms") return { ...message, text: await this.#value("sms", "body", `_id=${id}`), images: [] };

    const people = await this.#rows(`mms/${id}/addr`, ["type", "address"]);
    const from = people.find(([type]) => Number(type) === FROM)?.[1];
    if (!from || people.filter(([type]) => Number(type) === TO).length > 1) return null;
    const parts = await this.#rows("mms/part", ["_id", "ct"], `mid=${id}`);
    const texts: string[] = [];
    for (const [part, type] of parts) {
      if (type === "text/plain") texts.push(await this.#value("mms/part", "text", `_id=${part}`));
    }
    return {
      ...message, from, text: texts.join("\n"),
      images: parts.filter(([, type]) => type.startsWith("image/")).map(([part, type]) => ({ id: Number(part), type })),
    };
  }

  image(id: number): Promise<Buffer> {
    return this.#run(["exec-out", `content read --uri content://mms/part/${id}`]);
  }

  /** Android asks on its screen before a program sends more than 30 texts in half an hour. This raises that number. */
  async allowManyTexts(count: number): Promise<void> {
    await this.shell(`settings put global sms_outgoing_check_max_count ${count}`);
  }

  /** Sends a text and waits until the phone lists it as sent. */
  async send(sim: number, to: string, text: string): Promise<void> {
    if (!/^\+?\d{7,15}$/.test(to)) throw new SendError("That isn't a phone number that can get a reply.");
    const recent = `date > ${(await this.now()) - 2000}`;
    const before = new Set((await this.#rows("sms/sent", ["_id"], recent)).map(([id]) => id));
    const answer = await this.shell(sendCommand(sim, to, plain(text)));
    // The answer starts with an error number, and 0 means that the phone took it.
    if (!/Parcel\(\s*(?:0x00000000:\s*)?00000000\b/.test(answer)) throw new SendError(`The phone didn't take the text: ${answer.trim()}`);
    for (const end = Date.now() + SENT_WITHIN_MS; Date.now() < end; await wait(1000)) {
      const sent = await this.#rows("sms/sent", ["_id", "address"], recent);
      if (sent.some(([id, address]) => !before.has(id) && address.replace(/\D/g, "").endsWith(to.replace(/\D/g, "").slice(-7)))) return;
    }
    throw new SendError("The phone took the text but doesn't list it as sent.");
  }
}
