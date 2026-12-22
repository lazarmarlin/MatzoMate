#!/usr/bin/env node
// Stands in for adb and an Android phone. A real shell runs the commands, so quoting is tested too.
// FAKE_PHONE is a folder with phone.json (sms, mms, addr, parts, sent) and the photos.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const folder = process.env.FAKE_PHONE;
const file = join(folder, "phone.json");
const args = process.argv.slice(2);

/** Reads the arguments the way ISms.aidl does. */
function sendText(args) {
  const code = Number(args.shift());
  const take = (type) => {
    const [got, value] = args.splice(0, 2);
    if (got !== type) throw new Error(`Expected ${type}, got ${got}`);
    return value;
  };
  const text = () => (args[0] === "i32" ? (take("i32") === "-1" ? null : "bad") : take("s16"));
  const [sim, caller, tag, to, center] = [take("i32"), text(), text(), text(), text()];
  let parts;
  if (code === 5) {
    parts = [text()];
    if (take("i32") !== "0" || take("i32") !== "0") throw new Error("Bad intents");
  } else if (code === 8) {
    parts = Array.from({ length: Number(take("i32")) }, () => text());
    if (take("i32") !== "-1" || take("i32") !== "-1") throw new Error("Bad intents");
  } else throw new Error("Unknown call");
  const [keep, id] = [take("i32"), take("i64")];
  if (args.length || caller !== "com.android.shell" || tag !== null || center !== null || keep !== "1" || id !== "0") throw new Error("Bad call");
  return { sim: Number(sim), address: to, body: parts.join(""), parts: parts.length };
}

function content(args) {
  const phone = JSON.parse(readFileSync(file, "utf8"));
  const option = (name) => args[args.indexOf(`--${name}`) + 1];
  const uri = option("uri").replace("content://", "");
  if (args[0] === "read") return process.stdout.write(readFileSync(join(folder, `${uri.split("/").at(-1)}.image`)));
  const where = args.includes("--where") ? /^(\w+) ?(=|>) ?(\d+)$/.exec(option("where")) : null;
  const table = uri === "sms/inbox" || uri === "sms" ? phone.sms : uri === "sms/sent" ? phone.sent : uri === "mms/inbox" ? phone.mms
    : uri === "mms/part" ? phone.parts : phone.addr.filter((row) => row.mid === Number(uri.split("/")[1]));
  const rows = table.filter((row) => !where || (where[2] === ">" ? row[where[1]] > Number(where[3]) : row[where[1]] === Number(where[3])));
  if (rows.length === 0) return console.log("No result found.");
  rows.forEach((row, index) => console.log(`Row: ${index} ${option("projection").split(":").map((name) => `${name}=${row[name] ?? "NULL"}`).join(", ")}`));
}

if (args[0] === "shell" || args[0] === "exec-out") {
  const self = fileURLToPath(import.meta.url);
  const commands = ["content", "service", "settings", "getprop"]
    .map((name) => `${name}() { FAKE_COMMAND=${name} '${process.execPath}' '${self}' "$@"; }`).join("\n");
  const { status } = spawnSync("sh", ["-c", `${commands}\n${args[1]}`], { stdio: "inherit" });
  process.exitCode = status;
} else if (process.env.FAKE_COMMAND === "content") content(args);
else if (process.env.FAKE_COMMAND === "getprop") console.log(args[0].endsWith("model") ? "Fake Phone" : "14");
else if (process.env.FAKE_COMMAND === "service") {
  const phone = JSON.parse(readFileSync(file, "utf8"));
  phone.sent.push({ _id: phone.sent.length + 1, date: Date.now(), ...sendText(args.slice(2)) });
  writeFileSync(file, JSON.stringify(phone));
  console.log("Result: Parcel(00000000    '....')");
} else if (process.env.FAKE_COMMAND !== "settings") throw new Error(`Unknown command in ${basename(folder)}: ${args}`);
