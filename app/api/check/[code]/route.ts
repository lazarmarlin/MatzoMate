import { normalizeBarcode } from "@/lib/barcode";
import { lookup, SourcesUnavailable } from "@/lib/lookup";
import { rules } from "@/lib/rules";
import { openFoodFacts, usda } from "@/lib/sources";
import { store } from "@/lib/store";
import { webSearch } from "@/lib/web";

export const maxDuration = 60;

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }) {
  const barcode = normalizeBarcode((await params).code);
  if (!barcode) return Response.json({ error: "invalid_barcode" }, { status: 400 });
  try {
    return Response.json(await lookup(barcode, { rules, sources: [openFoodFacts, usda], web: webSearch, store }));
  } catch (error) {
    if (error instanceof SourcesUnavailable) {
      return Response.json({ error: "sources_unavailable" }, { status: 503 });
    }
    throw error;
  }
}
