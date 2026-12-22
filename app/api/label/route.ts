import { rules } from "@/lib/rules";
import { judge } from "@/lib/verdict";

const MAX_LENGTH = 10_000;

/** Checks ingredient text that the person typed or photographed. Nothing is saved. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
  if (typeof body?.text !== "string" || body.text.length > MAX_LENGTH) {
    return Response.json({ error: "invalid_text" }, { status: 400 });
  }
  return Response.json(judge(body.text, rules));
}
