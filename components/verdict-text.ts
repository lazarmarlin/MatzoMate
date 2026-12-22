import type { Status } from "@/lib/verdict";

export const VERDICT: Record<Status, string> = {
  chametz: "Contains chametz",
  none_found: "No chametz found",
  unknown: "Unknown",
};
