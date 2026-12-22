import type { NameMatch } from "../lib/web.ts";
import type { App } from "./app.ts";
import { SendError, type Message } from "./phone.ts";
import { barcodeInText } from "./read-barcode.ts";
import * as replies from "./replies.ts";

export interface Limits {
  /** Products that one number can ask about in a day. */
  perPerson: number;
  /** Products for everyone together in a day. */
  perDay: number;
  /** AI searches for everyone together in a day. These cost a few cents each. */
  aiPerDay: number;
}
/** What has to survive a restart. */
export interface Memory {
  day: string;
  products: Record<string, number>;
  total: number;
  ai: number;
  /** Numbers that got the instructions today, so that two programs can't keep answering each other. */
  helped: string[];
  /** Numbers that texted STOP. */
  stopped: string[];
}
export const emptyMemory = (): Memory => ({ day: "", products: {}, total: 0, ai: 0, helped: [], stopped: [] });

interface Options {
  app: App;
  image(id: number): Promise<Buffer>;
  readBarcode(image: Buffer): Promise<string | null>;
  send(message: Message, text: string): Promise<void>;
  limits: Limits;
  memory: Memory;
  save(): void;
  /** Only these numbers get replies. Empty means everyone. */
  allowed?: string[];
  log(text: string): void;
  today?(): string;
}

const MAX_CHOICES = 4;
const KEEP_CHOICES_MS = 3_600_000;
const MAX_PHOTO = 3.5 * 1024 * 1024;
const STOP = /^\s*(?:stop|stopall|unsubscribe|cancel|end|quit)\s*[.!]?\s*$/i;
const START = /^\s*(?:start|unstop)\s*[.!]?\s*$/i;

/** The last 10 digits, so that +1 and spaces make no difference. */
export const sameNumber = (number: string) => number.replace(/\D/g, "").slice(-10);

/** The photo's real type, or null when the app can't read it. */
export function photoType(image: Buffer): string | null {
  if (image.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (image.subarray(1, 4).toString("latin1") === "PNG") return "image/png";
  if (image.subarray(0, 4).toString("latin1") === "RIFF" && image.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

/** Answers messages. It finds out what was asked, and Matzo Mate does the lookup. */
export function createBot({ app, image, readBarcode, send, limits, memory, save, allowed = [], log, today = () => new Date().toLocaleDateString("en-CA") }: Options) {
  const waiting = new Map<string, { matches: NameMatch[]; name: string | null; more: boolean; until: number }>();
  const queues = new Map<string, Promise<void>>();

  function newDay() {
    const day = today();
    if (memory.day !== day) Object.assign(memory, { day, products: {}, total: 0, ai: 0, helped: [] });
  }

  /** Counts one more product, or returns false at the limit. */
  function take(person: string): boolean {
    newDay();
    const used = memory.products[person] ?? 0;
    if (used >= limits.perPerson || memory.total >= limits.perDay) return false;
    memory.products[person] = used + 1;
    memory.total++;
    save();
    return true;
  }
  function takeAI(): boolean {
    newDay();
    if (memory.ai >= limits.aiPerDay) {
      log("Reached today's limit for AI searches.");
      return false;
    }
    memory.ai++;
    save();
    return true;
  }

  async function answer(message: Message): Promise<void> {
    const person = sameNumber(message.from);
    const reply = (text: string) => send(message, text);

    function offer(matches: NameMatch[], name: string | null, more: boolean) {
      const shown = matches.slice(0, MAX_CHOICES);
      waiting.set(person, { matches: shown, name, more, until: Date.now() + KEEP_CHOICES_MS });
      return reply(replies.choices(shown, { read: name ?? undefined, more }));
    }
    async function searchDeep(name: string) {
      if (!takeAI()) return reply(replies.notFound(name));
      await reply(replies.LOOKING);
      const { matches } = await app.search(name, true);
      return matches.length > 0 ? offer(matches, name, false) : reply(replies.notFound(name));
    }
    async function checkBarcode(barcode: string) {
      let result = await app.check(barcode);
      if (result.status === "unknown" && result.ai === "next" && takeAI()) {
        await reply(replies.LOOKING);
        result = await app.check(barcode, true);
      }
      log(`Barcode ${barcode}: ${result.status}`);
      return result.status === "unknown" && result.matches?.length
        ? offer(result.matches, null, false) : reply(replies.product(result));
    }

    const typed = barcodeInText(message.text);
    const choice = /^\s*#?([0-9])[.)]?\s*$/.exec(message.text)?.[1];
    if (message.images.length === 0 && choice !== undefined) {
      const list = waiting.get(person);
      if (list && list.until > Date.now()) {
        const match = list.matches[Number(choice) - 1];
        if (match) {
          log(`Picked: ${match.verdict.status}`);
          return reply(replies.picked(match)); // The list stays, in case the wrong number was typed.
        }
        if (choice === "0" && list.more && list.name) {
          waiting.delete(person);
          return searchDeep(list.name);
        }
        return reply(replies.choices(list.matches, { read: list.name ?? undefined, more: list.more }));
      }
    }

    if (message.images.length === 0 && (typed === null || typed === "incomplete")) {
      newDay();
      if (memory.helped.filter((helped) => helped === person).length >= 3) return;
      memory.helped.push(person);
      save();
      return reply(typed ? replies.INCOMPLETE : replies.HELP);
    }

    if (!take(person)) {
      // Say so once, not for each message.
      const used = `limit:${person}`;
      if (memory.helped.includes(used)) return;
      memory.helped.push(used);
      save();
      return reply(replies.LIMIT);
    }
    waiting.delete(person);
    if (typed && typed !== "incomplete") return checkBarcode(typed);

    const photos: { data: Buffer; type: string }[] = [];
    for (const { id } of message.images) {
      const data = await image(id);
      const type = photoType(data);
      if (type && data.length <= MAX_PHOTO) photos.push({ data, type });
    }
    for (const { data } of photos) {
      const barcode = await readBarcode(data).catch(() => null);
      if (barcode) return checkBarcode(barcode);
    }
    // No barcode, so it should be the front of the package.
    const name = photos.length > 0 ? await app.front(photos[0].data, photos[0].type) : null;
    log(`Photo without a barcode: ${name ? "read a name" : "couldn't read it"}`);
    if (!name) return reply(replies.BAD_PHOTO);
    const { matches, ai } = await app.search(name);
    if (matches.length > 0) return offer(matches, name, ai);
    return ai ? searchDeep(name) : reply(replies.notFound(name));
  }

  async function handle(message: Message): Promise<void> {
    const person = sameNumber(message.from);
    // Short numbers and names are banks, shops and other programs.
    if (!/^\+?[\d\s().-]+$/.test(message.from) || person.length < 10) return;
    if (allowed.length > 0 && !allowed.some((number) => sameNumber(number) === person)) return;
    if (STOP.test(message.text) || START.test(message.text)) {
      memory.stopped = memory.stopped.filter((number) => number !== person);
      if (STOP.test(message.text)) memory.stopped.push(person);
      save();
      return START.test(message.text) ? send(message, replies.HELP) : undefined;
    }
    if (memory.stopped.includes(person)) return;
    try {
      await answer(message);
    } catch (error) {
      log(`Couldn't answer: ${(error as Error).message}`);
      if (error instanceof SendError) return; // Another text would fail too, or arrive twice.
      await send(message, replies.FAILED).catch((problem: Error) => log(`Couldn't send that either: ${problem.message}`));
    }
  }

  /** Answers one person's messages in order, and different people at the same time. */
  return (message: Message): Promise<void> => {
    const person = sameNumber(message.from);
    const next = (queues.get(person) ?? Promise.resolve()).then(() => handle(message))
      .catch((error: Error) => log(`Couldn't answer: ${error.message}`));
    queues.set(person, next);
    return next.finally(() => {
      if (queues.get(person) === next) queues.delete(person);
    });
  };
}
