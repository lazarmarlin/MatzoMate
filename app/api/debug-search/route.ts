// TEMPORARY: shows what the search service returns, to tune lib/web.ts. Remove before release.
import { findIngredients, hasBarcode, isCatalog } from "@/lib/page";

export const maxDuration = 60;

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const code = params.get("code") ?? "0";
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.TAVILY_API_KEY}` },
    body: JSON.stringify({ query: params.get("q"), max_results: 20, include_raw_content: "text",
      exact_match: params.has("exact"), search_depth: params.get("depth") ?? "basic" }),
    cache: "no-store",
  });
  const data = await response.json();
  const rows = await Promise.all((data.results ?? []).map(async (page: Record<string, string>) => {
    const raw = page.raw_content ?? "";
    const at = raw.search(/ingredients/i);
    let direct = "";
    let html = "";
    try {
      const got = await fetch(page.url, { headers: { "User-Agent": "MatzoMate/1.0" }, signal: AbortSignal.timeout(8000) });
      html = await got.text();
      direct = `${got.status} ${html.length}`;
    } catch (error) { direct = String(error).slice(0, 60); }
    const hAt = html.search(/ingredients/i);
    return { url: page.url, title: page.title?.slice(0, 80), raw: raw.length, code: hasBarcode(`${page.url} ${page.title} ${page.content} ${raw}`, code),
      catalog: isCatalog(raw), list: findIngredients(raw)?.slice(0, 160) ?? null, near: at < 0 ? null : raw.slice(at, at + 160),
      direct, htmlCode: hasBarcode(html, code), htmlNear: hAt < 0 ? null : html.slice(hAt, hAt + 120) };
  }));
  return Response.json({ status: response.status, error: data.detail ?? null, rows });
}
