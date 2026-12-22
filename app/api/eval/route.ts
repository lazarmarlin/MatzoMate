import { imageType, nameFromPhoto } from "@/lib/front";
export const maxDuration = 120;
const HOSTS = /^https:\/\/(images\.openfoodfacts\.org|cdn\.quicklly\.com|spikodrinks\.com|[a-z0-9.-]*quicklly\.com|[a-z0-9.-]*cloudfront\.net)\//;
/** Temporary: reads known package photos to measure the reader. */
export async function GET(request: Request) {
  const urls = new URL(request.url).searchParams.getAll("u").slice(0, 12);
  return Response.json(await Promise.all(urls.map(async (item) => {
    try {
      let url = item;
      if (/^\d+$/.test(item)) {
        const { product } = await (await fetch(`https://world.openfoodfacts.org/api/v2/product/${item}?fields=product_name,brands,image_front_url`)).json();
        url = product.image_front_url;
        item = `${item} [${product.brands} / ${product.product_name}] ${url}`;
      }
      if (!HOSTS.test(url)) return { item, error: "host" };
      const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
      const type = imageType(bytes);
      const start = Date.now();
      return { item, kb: bytes.length >> 10, name: type && await nameFromPhoto(bytes, type), type, ms: Date.now() - start };
    } catch (error) { return { item, error: String(error) }; }
  })));
}
