import { after } from "next/server";
import { toListed } from "@/lib/browse";
import type { Listed } from "@/lib/categories";
import { limiter } from "@/lib/limits";
import { rules } from "@/lib/rules";
import { BATCH, sortProducts } from "@/lib/sort";
import { catalog } from "@/lib/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Lists the saved products with no chametz found. Each lookup adds to them. */
export async function GET(request: Request) {
  if (!catalog) return Response.json({ error: "unavailable" }, { status: 503 });
  try {
    const listed = (await catalog.list()).flatMap((row) => toListed(row, rules) ?? []);
    const unsorted = listed.filter((product) => product.category === null);
    if (unsorted.length > 0 && process.env.ANTHROPIC_API_KEY) {
      const { setCategories } = catalog;
      // The visitor doesn't wait for this. Until then the products are under "Other".
      after(async () => {
        try {
          await limiter(request)("sort");
          await setCategories(await sortProducts(unsorted.slice(0, BATCH)));
        } catch (error) {
          console.error("Sorting products failed", error);
        }
      });
    }
    const products: Listed[] = listed.map((product) => ({ ...product, category: product.category ?? "other" }));
    products.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
    // A new deployment empties this cache, so a change to the ingredient list shows at once.
    return Response.json({ products }, { headers: { "Cache-Control": `public, max-age=0, s-maxage=${unsorted.length > 0 ? 10 : 300}` } });
  } catch (error) {
    console.error("Browsing failed", error);
    return Response.json({ error: "unavailable" }, { status: 503 });
  }
}
