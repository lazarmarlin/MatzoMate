import { normalizeBarcode } from "./barcode";

export interface Scanned {
  rawValue: string;
  format: string;
}
export interface Reader {
  /** Tries to read one frame. Each call looks at it in a different way. */
  read(video: HTMLVideoElement): Promise<Scanned | null>;
}

const NATIVE_FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e"] as const;
const FORMATS = { "EAN-13": "ean_13", "EAN-8": "ean_8", "UPC-A": "upc_a", "UPC-E": "upc_e" } as const;

/**
 * The reader only follows straight horizontal and vertical lines, so tilted barcodes need a turned picture,
 * and small ones an enlarged picture. `part` is how much of the visible picture to look at.
 */
const LOOKS = [
  { turn: 0, part: 1, enlarge: 1 },
  { turn: -22, part: 0.85, enlarge: 1.25 },
  { turn: 0, part: 0.65, enlarge: 2 },
  { turn: 22, part: 0.85, enlarge: 1.25 },
];
const MAX_SIDE = 1400;

/** The part of the video that is on screen when it fills its box, in video pixels. */
export function visibleSize(video: { width: number; height: number }, box: { width: number; height: number }) {
  const scale = Math.max(box.width / video.width, box.height / video.height);
  return { width: box.width / scale, height: box.height / scale };
}

function draw(canvas: HTMLCanvasElement, video: HTMLVideoElement, { turn, part, enlarge }: (typeof LOOKS)[number]) {
  const visible = visibleSize({ width: video.videoWidth, height: video.videoHeight },
    { width: video.clientWidth || 4, height: video.clientHeight || 3 });
  const [width, height] = [visible.width * part, visible.height * part];
  const scale = Math.min(enlarge, MAX_SIDE / Math.max(width, height));
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((turn * Math.PI) / 180);
  context.scale(scale, scale);
  context.drawImage(video, -video.videoWidth / 2, -video.videoHeight / 2);
  return context;
}

type Native = { detect(source: HTMLCanvasElement): Promise<Scanned[]> };

/** The browser's own reader, which Chrome on Android has. */
async function nativeReader(): Promise<Native | null> {
  const Detector = (globalThis as { BarcodeDetector?: {
    new (options: { formats: readonly string[] }): Native;
    getSupportedFormats(): Promise<string[]>;
  } }).BarcodeDetector;
  const supported = await Detector?.getSupportedFormats().catch(() => [] as string[]);
  return Detector && NATIVE_FORMATS.every((format) => supported?.includes(format)) ? new Detector({ formats: NATIVE_FORMATS }) : null;
}

async function bundledReader() {
  const { prepareZXingModule, readBarcodes } = await import("zxing-wasm/reader");
  await prepareZXingModule({
    overrides: { locateFile: (path: string) => (path.endsWith(".wasm") ? "/vendor/zxing_reader.wasm" : path) },
    fireImmediately: true,
  });
  return async (image: ImageData): Promise<Scanned[]> =>
    (await readBarcodes(image, { formats: Object.keys(FORMATS) as (keyof typeof FORMATS)[] }))
      .map(({ text, format }) => ({ rawValue: text, format: FORMATS[format as keyof typeof FORMATS] ?? "ean_13" }));
}

/** Uses the browser's reader where there is one, and always the bundled one, because each reads codes the other misses. */
export async function createReader(): Promise<Reader> {
  const [native, bundled] = await Promise.all([nativeReader(), bundledReader().catch(() => null)]);
  if (!native && !bundled) throw new Error("No barcode reader");
  const canvas = document.createElement("canvas");
  let count = 0;
  const valid = (codes: Scanned[]) => codes.find((code) => normalizeBarcode(code.rawValue, code.format));

  return {
    async read(video) {
      if (!video.videoWidth) return null;
      if (native) {
        draw(canvas, video, LOOKS[0]);
        const found = valid(await native.detect(canvas).catch(() => []));
        if (found) return found;
      }
      if (!bundled) return null;
      const context = draw(canvas, video, LOOKS[count++ % LOOKS.length]);
      return valid(await bundled(context.getImageData(0, 0, canvas.width, canvas.height))) ?? null;
    },
  };
}

const AGREE_WITHIN_MS = 1500;
const REPEAT_MS = 4000;

/**
 * Accepts a code once two frames agree on it, because a blurry frame can give a wrong number that
 * looks valid. The same code counts again only after it has been out of view for a while.
 */
export function agreement() {
  let candidate = { value: "", at: 0 };
  let accepted = { value: "", at: 0 };
  return (code: Scanned, now: number): boolean => {
    const value = normalizeBarcode(code.rawValue, code.format);
    if (!value) return false;
    if (value === accepted.value && now - accepted.at < REPEAT_MS) {
      accepted.at = now;
      return false;
    }
    const agrees = value === candidate.value && now - candidate.at < AGREE_WITHIN_MS;
    candidate = { value, at: now };
    if (agrees) accepted = { value, at: now };
    return agrees;
  };
}
