import { aiSearch } from "@/lib/ai";
import { normalizeBarcode } from "@/lib/barcode";
import { isTrusted, limitAnswer, limited, limiter, LimitReached } from "@/lib/limits";
import { lookup, SourcesUnavailable } from "@/lib/lookup";
import { saveNames } from "@/lib/names";
import { rules } from "@/lib/rules";
import { drugLabels, openFacts, usda } from "@/lib/sources";
import { store } from "@/lib/store";
import { webSearch } from "@/lib/web";

export const maxDuration = 300; // The AI search reads several pages.

export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const barcode = normalizeBarcode((await params).code);
  if (!barcode) return Response.json({ error: "invalid_barcode" }, { status: 400 });
  const deep = new URL(request.url).searchParams.has("deep");
  const spend = limiter(request);
  try {
    await spend("check");
    const result = await lookup(barcode, { rules, sources: [openFacts, usda, drugLabels], web: limited(webSearch, spend, "web"), ai: limited(aiSearch, spend, "ai"), deep, store, onFound: async (results) => { if (store) await saveNames(results, store); } });
    const { name, status, source, web, ai, saved } = result;
    console.log("Check", JSON.stringify({ barcode, deep, name, status, source, web, ai, saved, matches: result.matches?.length, limited: result.limited, texting: isTrusted(request) }));
    return Response.json(result);
  } catch (error) {
    if (error instanceof LimitReached) return limitAnswer();
    if (error instanceof SourcesUnavailable) {
      console.log("Check", JSON.stringify({ barcode, deep, status: "unavailable" }));
      return Response.json({ error: "sources_unavailable" }, { status: 503 });
    }
    throw error;
  }
}
