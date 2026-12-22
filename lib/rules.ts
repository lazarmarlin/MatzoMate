import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseList } from "./list";

export const rules = parseList(readFileSync(join(process.cwd(), "data", "ingredients.txt"), "utf8"));
