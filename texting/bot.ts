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
  /** Numbers that texted "start matzomate", until they text STOP. Nobody else gets replies. */
  started: string[];
}
export const emptyMemory = (): Memory => ({ day: "", products: {}, total: 0, ai: 0, helped: [], started: [] });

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

const KEEP_QUESTION_MS = 3_600_000;
const MAX_HELP = 5; // In a day.
const MAX_PHOTO = 3.5 * 1024 * 1024;
const STOP = /^\s*(?:stop|stopall|unsubscribe|cancel|end|quit)\s*[.!]?\s*$/i;
const YES = /^\s*(?:y|yes|yep|yeah|yup|correct|right|ok|okay|thanks|thank you|thx)\b/i;
const NO = /^\s*(?:no|n|nope|nah|wrong)\b[\s,.:;!-]*/i;
/** Words that come with a no but don't name a product. */
const FILLER = /\b(?:no|not|it|its|it's|it’s|is|isn't|isn’t|that|thats|that's|that’s|this|the|a|one|product|item|flavor|wrong|right|correct|different|sorry|thanks|thank|you|sure|at|all)\b/gi;
const START = /^\W*start\s*matz[oa]h?[\s-]*mate\W*$/i;

/** The last 10 digits, so that +1 and spaces make no difference. */
export const sameNumber = (number: string) => number.replace(/\D/g, "").slice(-10);

/** The photo's real type, or null when the app can't read it. */
export function photoType(image: Buffer): string | null {
  if (image.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (image.subarray(1, 4).toString("latin1") === "PNG") return "image/png";
  if (image.subarray(0, 4).toString("latin1") === "RIFF" && image.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

const sameName = (a: NameMatch, b: NameMatch) => a.name.trim().toLowerCase() === b.name.trim().toLowerCase();

/** What the last answer asked. */
interface Question {
  /** The product that was shown and the ones to try next. Empty when the person was asked for a name. */
  matches: NameMatch[];
  seen: string[];
  /** Set when an AI search for this name could still help. */
  deeper: string | null;
  until: number;
}

/** Answers messages. It finds out what was asked, and Matzo Mate does the lookup. */
export function createBot({ app, image, readBarcode, send, limits, memory, save, allowed = [], log, today = () => new Date().toLocaleDateString("en-CA") }: Options) {
  const questions = new Map<string, Question>();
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

  /** Explains how it works, but not over and over, because another program could be texting. */
  async function help(message: Message, text: string): Promise<void> {
    newDay();
    const person = sameNumber(message.from);
    const enough = memory.helped.filter((helped) => helped === person).length >= MAX_HELP;
    if (!enough) memory.helped.push(person);
    save();
    if (!enough) await send(message, text);
  }

  async function answer(message: Message): Promise<void> {
    const person = sameNumber(message.from);
    const reply = (text: string) => send(message, text);

    /** Says so once a day, not for each message. */
    function sayLimit() {
      const used = `limit:${person}`;
      if (memory.helped.includes(used)) return;
      memory.helped.push(used);
      save();
      return reply(replies.LIMIT);
    }
    /** Answers with the first match right away, which is the best one, and asks afterwards whether it was the right one. */
    function show(matches: NameMatch[], deeper: string | null, seen: string[] = []) {
      const [match, ...rest] = matches;
      questions.set(person, { matches, seen: [...seen, match.url], deeper, until: Date.now() + KEEP_QUESTION_MS });
      log(`Matched by name: ${match.verdict.status}`);
      const mixed = match.verdict.status !== "chametz" && rest.some((other) => other.verdict.status === "chametz");
      return reply(replies.guess(match, mixed));
    }
    function askForName(text: string) {
      questions.set(person, { matches: [], seen: [], deeper: null, until: Date.now() + KEEP_QUESTION_MS });
      return reply(text);
    }
    async function searchDeep(name: string, seen: string[] = []) {
      const nothing = seen.length > 0 ? replies.WHICH : replies.notFound(name);
      if (!takeAI()) return askForName(nothing);
      await reply(replies.LOOKING);
      const { matches } = await app.search(name, true);
      const fresh = matches.filter(({ url }) => !seen.includes(url));
      return fresh.length > 0 ? show(fresh, null, seen) : askForName(nothing);
    }
    async function searchName(name: string) {
      const { matches, ai } = await app.search(name);
      if (matches.length > 0) return show(matches, ai ? name : null);
      return ai ? searchDeep(name) : askForName(replies.notFound(name));
    }
    async function checkBarcode(barcode: string) {
      let result = await app.check(barcode);
      if (result.status === "unknown" && result.ai === "next" && takeAI()) {
        await reply(replies.LOOKING);
        result = await app.check(barcode, true);
      }
      log(`Barcode ${barcode}: ${result.status}`);
      if (result.matches?.length) return show(result.matches, null);
      if (result.status === "unknown" || result.web !== "name") return reply(replies.product(result));
      const { status, ingredients, extracts, source, url } = result;
      return show([{ name: replies.fullName(result.name ?? `barcode ${barcode}`, result.brand), source: source ?? "the web", url: url ?? "",
        ingredients: "", verdict: { status, ingredients, extracts } }], null);
    }

    const typed = barcodeInText(message.text);
    const question = questions.get(person);
    if (question && question.until > Date.now() && message.images.length === 0 && typed === null) {
      const { matches, seen, deeper } = question;
      if (YES.test(message.text)) {
        questions.delete(person);
        return matches.length > 0 ? reply(replies.THANKS) : undefined;
      }
      const no = NO.test(message.text) || /^\s*(?:it'?s |that'?s )?not (?:it|that|this|right|the right)\b/i.test(message.text);
      // "No, the grill one" says what to search for. So does any answer after we asked for the name.
      const name = message.text.replace(NO, "").trim();
      if ((no || matches.length === 0) && /\p{L}{3}/u.test(name.replace(FILLER, ""))) {
        if (!take(person)) return sayLimit();
        questions.delete(person);
        return searchName(name);
      }
      if (no) {
        // Other shops can sell the same wrong product.
        const others = matches.filter((match) => !sameName(match, matches[0]));
        if (others.length > 0) return show(others, deeper, seen);
        questions.delete(person);
        return deeper ? searchDeep(deeper, seen) : askForName(replies.WHICH);
      }
    }

    if (message.images.length === 0 && (typed === null || typed === "incomplete")) {
      return help(message, typed ? replies.INCOMPLETE : replies.HELP);
    }

    if (!take(person)) return sayLimit();
    questions.delete(person);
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
    return searchName(name);
  }

  async function handle(message: Message): Promise<void> {
    const person = sameNumber(message.from);
    // Short numbers and names are banks, shops and other programs.
    if (!/^\+?[\d\s().-]+$/.test(message.from) || person.length < 10) return;
    if (allowed.length > 0 && !allowed.some((number) => sameNumber(number) === person)) return;
    if (STOP.test(message.text)) {
      memory.started = memory.started.filter((number) => number !== person);
      questions.delete(person);
      return save();
    }
    if (START.test(message.text)) {
      if (!memory.started.includes(person)) memory.started.push(person);
      return help(message, replies.INTRO);
    }
    if (!memory.started.includes(person)) return log("Ignored a text from someone who hasn't texted \"start matzomate\".");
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
