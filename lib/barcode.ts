function checkDigitOk(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length - 1; i++) {
    // Weights run 3, 1, 3, 1… from the digit just before the check digit.
    sum += Number(digits[digits.length - 2 - i]) * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10 === Number(digits.at(-1));
}

/** Expands a short UPC-E code to the full UPC-A code that it stands for. */
function expandUpcE(code: string): string | null {
  if (!/^[01]\d{7}$/.test(code)) return null;
  const [system, a, b, c, d, e, last, check] = code;
  let body: string;
  if ("012".includes(last)) body = `${a}${b}${last}0000${c}${d}${e}`;
  else if (last === "3") body = `${a}${b}${c}00000${d}${e}`;
  else if (last === "4") body = `${a}${b}${c}${d}00000${e}`;
  else body = `${a}${b}${c}${d}${e}0000${last}`;
  return `${system}${body}${check}`;
}

/**
 * Turns a scanned or typed barcode into one 13-digit form (8 digits for EAN-8),
 * or null when it is not a valid product barcode.
 */
export function normalizeBarcode(input: string, format?: string): string | null {
  const digits = input.replace(/[\s-]/g, "");
  if (!/^\d+$/.test(digits)) return null;

  if (digits.length === 8) {
    if (format !== "upc_e" && checkDigitOk(digits)) return digits;
    const full = format === "ean_8" ? null : expandUpcE(digits);
    return full && checkDigitOk(full) ? full.padStart(13, "0") : null;
  }
  if (digits.length === 14 && !digits.startsWith("0")) return null; // A shipping case, not a product.
  if (digits.length < 12 || digits.length > 14 || !checkDigitOk(digits)) return null;
  return digits.slice(-13).padStart(13, "0");
}

/** True when two barcodes differ only in leading zeros. */
export function sameBarcode(a: string, b: string): boolean {
  const strip = (code: string) => code.replace(/\D/g, "").replace(/^0+/, "");
  return strip(a) !== "" && strip(a) === strip(b);
}
