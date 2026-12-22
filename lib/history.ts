import type { Status } from "./verdict";

export interface HistoryEntry {
  barcode: string;
  name: string;
  status: Status;
}

const KEY = "matzomate.history";
const LABELS = "matzomate.labels";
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
