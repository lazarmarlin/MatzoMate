import { shrink } from "./photo";

const MAX_SIDE = 2200;

/** Reads the text in a photo of a label. Runs on the phone: the photo is never uploaded. */
export async function readLabel(file: File, onProgress: (fraction: number) => void): Promise<string> {
  const canvas = await shrink(file, MAX_SIDE);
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
