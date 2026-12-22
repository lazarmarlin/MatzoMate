export type Group = "chametz" | "check" | "kitniyot" | "allowed";

export interface Rule {
  term: string;
  group: Group;
  pattern: RegExp;
}

const GROUPS: readonly Group[] = ["chametz", "check", "kitniyot", "allowed"];

function toPattern(term: string): RegExp {
  const words = term
    .split(/[\s-]+/)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  // \p{L} instead of \b so that accented letters count as part of a word.
  return new RegExp(`(?<![\\p{L}\\d])${words.join("[\\s-]+")}(?:s|es)?(?![\\p{L}\\d])`, "giu");
}

/** Reads data/ingredients.txt. Throws on a mistake, so a bad list can't be deployed. */
export function parseList(text: string): Rule[] {
  const rules: Rule[] = [];
  const seen = new Map<string, Group>();
  let group: Group | null = null;

  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim().toLowerCase().replace(/[‘’]/g, "'");
    if (!line || line.startsWith("#")) return;

    const heading = line.match(/^\[(.+)\]$/);
    if (heading) {
      const name = heading[1].trim() as Group;
      if (!GROUPS.includes(name)) throw new Error(`Line ${index + 1}: unknown heading [${name}]`);
      group = name;
      return;
    }
    if (!group) throw new Error(`Line ${index + 1}: "${line}" is not under a heading`);

    const earlier = seen.get(line);
    if (earlier && earlier !== group) {
      throw new Error(`Line ${index + 1}: "${line}" is listed under both [${earlier}] and [${group}]`);
    }
    if (earlier) return;
    seen.set(line, group);
    rules.push({ term: line, group, pattern: toPattern(line) });
  });

  if (!rules.some((rule) => rule.group === "chametz")) {
    throw new Error("The list has no [chametz] ingredients");
  }
  // Longest first, so "rice flour" claims its words before "flour" sees them.
  return rules.sort((a, b) => b.term.length - a.term.length);
}
