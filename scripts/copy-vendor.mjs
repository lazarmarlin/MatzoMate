// Copies the barcode reader and the label text reader out of node_modules,
// so that the app serves them itself and does not depend on another site.
import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";

const out = "public/vendor";
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

cpSync("node_modules/zxing-wasm/dist/reader/zxing_reader.wasm", `${out}/zxing_reader.wasm`);
cpSync("node_modules/tesseract.js/dist/worker.min.js", `${out}/tesseract-worker.js`);
cpSync("node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz", `${out}/eng.traineddata.gz`);
for (const file of readdirSync("node_modules/tesseract.js-core")) {
  if (file.endsWith("-lstm.wasm.js")) cpSync(`node_modules/tesseract.js-core/${file}`, `${out}/${file}`);
}
