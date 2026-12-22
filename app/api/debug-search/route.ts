// TEMPORARY: shows what a search returns, to tune lib/web.ts. Remove before release.
import { findIngredients, hasBarcode, productTitle } from "@/lib/page";
import { titleMatches } from "@/lib/product-name";
import { search } from "@/lib/web";

export const maxDuration = 60;

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const [q, code, name] = ["q", "code", "name"].map((key) => params.get(key) ?? "");
  const pages = await search(q);
  return Response.json(pages.map((page) => {
    const raw = page.raw_content ?? "";
    const at = raw.search(/\bingredients\s*[:\n]/i);
    return [page.url.slice(0, 90), productTitle(page.title), hasBarcode(`${page.url} ${page.title} ${page.content} ${raw}`, code),
      titleMatches(productTitle(page.title) ?? "", name), findIngredients(raw)?.slice(0, 120) ?? null, at < 0 ? null : raw.slice(at, at + 200)];
  }));
}
