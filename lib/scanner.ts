export interface Scanned {
  rawValue: string;
  format: string;
}
export interface Detector {
  detect(source: HTMLVideoElement): Promise<Scanned[]>;
}

const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e"] as const;

/** Uses the browser's own barcode reader, or a bundled one where there is none (such as iPhones). */
export async function createDetector(): Promise<Detector> {
  const native = (globalThis as { BarcodeDetector?: {
    new (options: { formats: readonly string[] }): Detector;
    getSupportedFormats(): Promise<string[]>;
  } }).BarcodeDetector;
  if (native) {
    const supported = await native.getSupportedFormats().catch(() => [] as string[]);
    if (FORMATS.every((format) => supported.includes(format))) return new native({ formats: FORMATS });
  }
  const { BarcodeDetector, prepareZXingModule } = await import("barcode-detector/ponyfill");
  await prepareZXingModule({
    overrides: { locateFile: (path: string) => (path.endsWith(".wasm") ? "/vendor/zxing_reader.wasm" : path) },
    fireImmediately: true,
  });
  return new BarcodeDetector({ formats: [...FORMATS] });
}
