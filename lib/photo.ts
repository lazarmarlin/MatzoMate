/** Draws a photo upright, with its longer side no longer than `maxSide`. This also drops its location data. */
export async function shrink(file: File, maxSide: number): Promise<HTMLCanvasElement> {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas;
}

/** Thrown when the day's photo searches are used up. */
export class UsedUp extends Error {}

/** Sends a photo of the front of a package to an AI, which reads the product's name. Null when it can't. */
export async function readFront(file: File): Promise<string | null> {
  const canvas = await shrink(file, 1600);
  const body = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!body) throw new Error("The photo couldn't be converted");
  const response = await fetch("/api/front", { method: "POST", body });
  if (response.status === 429) throw new UsedUp();
  if (!response.ok) throw new Error(`Reading the front answered ${response.status}`);
  return ((await response.json()) as { name: string | null }).name;
}
