import { imageType, MAX_BYTES, nameFromPhoto, UnreadableImage } from "@/lib/front";
import { limitAnswer, limiter, LimitReached } from "@/lib/limits";

export const maxDuration = 120;

const invalid = () => Response.json({ error: "invalid_image" }, { status: 400 });

/** Reads a product's name from a photo of the front of its package. The body is the image itself. Nothing is saved. */
export async function POST(request: Request) {
  if (!process.env.ANTHROPIC_API_KEY) return Response.json({ error: "unavailable" }, { status: 503 });
  if (Number(request.headers.get("content-length")) > MAX_BYTES) return invalid();
  const bytes = new Uint8Array(await request.arrayBuffer());
  const type = imageType(bytes);
  if (!type || bytes.length > MAX_BYTES) return invalid();
  try {
    await limiter(request)("front");
    return Response.json({ name: await nameFromPhoto(bytes, type) });
  } catch (error) {
    if (error instanceof LimitReached) return limitAnswer();
    if (error instanceof UnreadableImage) return invalid();
    console.error("Reading the front failed", error);
    return Response.json({ error: "unavailable" }, { status: 503 });
  }
}
