import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { connect, SignInNeeded } from "./app.ts";
import { createBot, emptyMemory, type Memory } from "./bot.ts";
import { pages, Phone, PhoneError } from "./phone.ts";
import { readBarcode } from "./read-barcode.ts";

const HOUR = 3_600_000;
const EVERY_MS = 3000;
const LATE_AFTER_MS = 2 * 60_000;

const { values: options } = parseArgs({ options: { check: { type: "boolean" }, "dry-run": { type: "boolean" } } });

try {
  process.loadEnvFile(fileURLToPath(new URL(".env", import.meta.url)));
} catch {
  // Without the file, the settings come from the environment.
}
const number = (name: string, fallback: number) => {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${name} has to be a whole number.`);
  return value;
};

const log = (text: string) => console.log(`${new Date().toLocaleTimeString()}  ${text}`);
const masked = (from: string) => `number ending in ${from.slice(-2)}`;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface State {
  /** The phone's time when this program first ran. Older messages are never answered. */
  since: number;
  /** Messages that were answered in the last hours. */
  done: Record<string, number>;
  memory: Memory;
}
// Kept outside the repository, because it holds phone numbers.
const STATE = process.env.STATE_FILE || join(homedir(), ".matzo-mate-texting.json");
let state: State = { since: 0, done: {}, memory: emptyMemory() };
function save() {
  writeFileSync(`${STATE}.new`, JSON.stringify(state), { mode: 0o600 });
  renameSync(`${STATE}.new`, STATE);
}

const phone = new Phone(process.env.ADB_PATH || "adb", process.env.PHONE_SERIAL || undefined);
const address = process.env.APP_URL || "https://matzo-mate-stylus7.vercel.app";
const app = connect(address, process.env.BYPASS_SECRET);
const limits = { perPerson: number("PRODUCTS_PER_PERSON", 25), perDay: number("PRODUCTS_PER_DAY", 200), aiPerDay: number("AI_SEARCHES_PER_DAY", 20) };

async function check() {
  const { model, android } = await phone.info();
  log(`Phone: ${model}, Android ${android}`);
  if (android < 11) throw new PhoneError("Sending texts needs Android 11 or later.");
  await phone.received(await phone.now());
  log("The phone's messages can be read.");
  if (!process.env.BYPASS_SECRET) log("BYPASS_SECRET is empty in texting/.env, so the app's limits for visitors apply.");
  const result = await app.check("0008361003579").catch((error: Error) => {
    if (options.check || error instanceof SignInNeeded) throw error;
    log(`${error.message}. Texts get an apology until it works.`);
  });
  if (result) log(`Matzo Mate answers at ${address}. Test product: ${result.name ?? "no name"}, ${result.status}.`);
}

async function run() {
  try {
    const saved = JSON.parse(readFileSync(STATE, "utf8")) as Partial<State>;
    state = { ...state, ...saved, memory: { ...state.memory, ...saved.memory } };
  } catch (error) {
    // A damaged file must not be taken for a first run, which would answer messages again.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (!state.since) {
    state.since = await phone.now();
    if (!options["dry-run"]) save();
  }
  if (options["dry-run"]) log("Practice run: replies are shown here and not sent.");
  else await phone.allowManyTexts(200);

  const handle = createBot({
    app, readBarcode, limits, log,
    image: (id) => phone.image(id),
    memory: state.memory,
    save: options["dry-run"] ? () => {} : save,
    allowed: (process.env.ALLOWED_NUMBERS ?? "").split(",").filter((entry) => entry.trim()),
    async send(message, text) {
      if (options["dry-run"]) return console.log(`\n--- Reply to ${masked(message.from)} ---\n${pages(text).join("\n\n--- Second text ---\n")}\n`);
      for (const page of pages(text)) await phone.send(message.sim, message.from, page);
      log(`Replied to ${masked(message.from)}`);
    },
  });

  log("Waiting for texts. A number has to text \"start matzomate\" first. Press Ctrl+C to stop.");
  let problem = "";
  let waitingSince = 0;
  for (;;) {
    try {
      // After a break, only the last hour is answered.
      const since = Math.max(state.since, (await phone.now()) - HOUR);
      const { messages, waiting } = await phone.received(since);
      if (problem) log("The phone is back.");
      problem = "";
      waitingSince = waiting > 0 ? waitingSince || Date.now() : 0;
      if (waitingSince && Date.now() - waitingSince > LATE_AFTER_MS) {
        log("A photo is waiting on the phone. Turn on mobile data and automatic download of picture messages.");
        waitingSince = Date.now();
      }
      for (const header of messages) {
        if (state.done[header.key]) continue;
        const message = await phone.open(header);
        // Noted before answering, so that a crash can't make it reply twice.
        state.done[header.key] = Date.now();
        for (const [key, at] of Object.entries(state.done)) if (Date.now() - at > 3 * HOUR) delete state.done[key];
        if (!options["dry-run"]) save();
        if (message) void handle(message);
      }
    } catch (error) {
      const text = (error as Error).message;
      if (text !== problem) log(`${text} Trying again.`);
      problem = text;
    }
    await wait(EVERY_MS);
  }
}

try {
  await check();
  if (!options.check) await run();
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
