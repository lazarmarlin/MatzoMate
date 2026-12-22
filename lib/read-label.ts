const MAX_SIDE = 2200;

async function shrink(file: File): Promise<HTMLCanvasElement> {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas;
}

/** Reads the text in a photo of a label. Runs on the phone: the photo is never uploaded. */
export async function readLabel(file: File, onProgress: (fraction: number) => void): Promise<string> {
  const canvas = await shrink(file);
  const { createWorker, OEM } = await import("tesseract.js");
  const vendor = `${location.origin}/vendor`;
  const worker = await createWorker("eng", OEM.LSTM_ONLY, {
    workerPath: `${vendor}/tesseract-worker.js`,
    corePath: vendor,
    langPath: vendor,
    logger: (event) => event.status === "recognizing text" && onProgress(event.progress),
  });
  try {
    const { data } = await worker.recognize(canvas);
    // Keep what follows the "Ingredients" heading, when there is one.
    const text = data.text.replace(/-\n(?=\p{Ll})/gu, "").replace(/\s+/g, " ").trim();
    return text.replace(/^.*?\bingredients?\s*[:;.]?\s*/i, "");
  } finally {
    await worker.terminate();
  }
}
