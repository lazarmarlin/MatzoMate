// TEMPORARY: runs the web search without the saved products, to tune it. Remove before release.
import { nameFromBarcode } from "@/lib/product-name";
import { searchWeb } from "@/lib/web";

export const maxDuration = 60;

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const rows = await Promise.all((params.get("codes") ?? "").split(",").map(async (code) => {
    const barcode = code.padStart(13, "0");
    const name = await nameFromBarcode(barcode).catch(String);
    const results = await searchWeb(barcode, params.get("name")).catch(String);
    return { code, name, results };
  }));
  return Response.json(rows);
}
