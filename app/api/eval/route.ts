import { search } from "@/lib/web";
export const maxDuration = 120;
/** Temporary: finds real barcodes to test with, and shows how the open databases answer. */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const shops = await Promise.all(query.getAll("shop").slice(0, 12).map(async (name) => {
    const pages = await search(name, { include_domains: ["kroger.com"] }).catch(() => []);
    return { name, urls: pages.map(({ url }) => url).filter((url) => /\/p\/.*\/\d{13}/.test(url)).slice(0, 2) };
  }));
  const raw = await Promise.all(query.getAll("raw").slice(0, 8).map(async (url) => {
    if (!/^https:\/\/(?:world\.open(?:food|beauty|products)facts\.org|api\.fda\.gov)\//.test(url)) return { url, error: "host" };
    const response = await fetch(url, { headers: { "User-Agent": "MatzoMate/1.0" }, redirect: query.has("manual") ? "manual" : "follow" });
    return { url, status: response.status, at: response.url, location: response.headers.get("location"), body: (await response.text()).slice(0, 1800) };
  }));
  return Response.json({ shops, raw });
}
