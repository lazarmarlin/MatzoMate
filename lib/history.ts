import type { Status } from "./verdict";
import type { FoundByName } from "./web";

export interface HistoryEntry {
  barcode: string;
  name: string;
  status: Status;
  /** True while the person hasn't said that this is the right product. */
  unconfirmed?: boolean;
}

const KEY = "matzomate.history";
const LABELS = "matzomate.labels";
const PICKS = "matzomate.picks";
const LIMIT = 30;

function read<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing or a full disk. The app still works without history.
  }
}

export const getHistory = () => read<HistoryEntry[]>(KEY, []);

export function remember(entry: HistoryEntry): HistoryEntry[] {
  const next = [entry, ...getHistory().filter((item) => item.barcode !== entry.barcode)].slice(0, LIMIT);
  write(KEY, next);
  return next;
}

export function clearHistory() {
  write(KEY, []);
}

/** Label text that the person entered for a barcode. It stays on this device. */
export const getLabel = (barcode: string): string | null => read<Record<string, string>>(LABELS, {})[barcode] ?? null;

export function saveLabel(barcode: string, text: string | null) {
  const labels = read<Record<string, string>>(LABELS, {});
  if (text === null) delete labels[barcode];
  else labels[barcode] = text;
  write(LABELS, labels);
}

/** The product that the person confirmed for a barcode, after it was matched by name. It stays on this device. */
export const getPick = (barcode: string): FoundByName | null => read<Record<string, FoundByName>>(PICKS, {})[barcode] ?? null;

export function savePick(barcode: string, pick: FoundByName | null) {
  const picks = read<Record<string, FoundByName>>(PICKS, {});
  if (pick === null) delete picks[barcode];
  else picks[barcode] = pick;
  write(PICKS, picks);
}
