import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import { normalizeBarcode } from "../lib/barcode.ts";

const FORMATS = { "EAN-13": "ean_13", "EAN-8": "ean_8", "UPC-A": "upc_a", "UPC-E": "upc_e" } as const;

let ready: Promise<unknown> | undefined;
const prepare = async () => prepareZXingModule({
  overrides: { wasmBinary: new Uint8Array(await readFile(fileURLToPath(import.meta.resolve("zxing-wasm/reader/zxing_reader.wasm")))).buffer },
  fireImmediately: true,
});

/** Finds a product barcode in a JPEG or PNG photo, or null. */
export async function readBarcode(image: Buffer): Promise<string | null> {
  await (ready ??= prepare());
  const found = await readBarcodes(new Uint8Array(image), { formats: Object.keys(FORMATS) as (keyof typeof FORMATS)[], tryHarder: true });
  for (const { text, format } of found) {
    const barcode = normalizeBarcode(text, FORMATS[format as keyof typeof FORMATS]);
    if (barcode) return barcode;
  }
  return null;
}

const DIGITS = /\d(?:[\s-]*\d){7,13}/g;

/** Finds a barcode number in what a person typed. "incomplete" means that there is a long number, but it can't be one. */
export function barcodeInText(text: string): string | "incomplete" | null {
  const numbers = [...(text.match(DIGITS) ?? []), ...(text.match(/\d{8,}/g) ?? [])];
  for (const number of numbers) {
    const barcode = normalizeBarcode(number);
    if (barcode) return barcode;
  }
  return numbers.length > 0 ? "incomplete" : null;
}
