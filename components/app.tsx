"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeBarcode } from "@/lib/barcode";
import { clearHistory, getHistory, getLabel, getPick, remember, saveLabel, savePick, type HistoryEntry } from "@/lib/history";
import type { CheckResult } from "@/lib/lookup";
import { isExact } from "@/lib/product-name";
import type { Status, Verdict } from "@/lib/verdict";
import type { FoundByName, NameMatch } from "@/lib/web";
import { LabelForm } from "./label-form";
import { ResultCard, type Scan } from "./result-card";
import { VERDICT } from "./verdict-text";
import { Scanner } from "./scanner";

const SPOKEN: Record<Status, string> = {
  chametz: "contains chametz.",
  none_found: "no chametz found. Check for a Passover certification.",
  unknown: "ingredients unknown. Check the label.",
};

async function checkLabel(text: string): Promise<Verdict> {
  const response = await fetch("/api/label", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!response.ok) throw new Error(`Label check answered ${response.status}`);
  return response.json();
}

const nothing = (barcode: string | null): CheckResult =>
  ({ barcode, name: null, brand: null, source: null, url: null, web: null, status: "unknown", ingredients: [], extracts: [] });

const picked = (barcode: string, { name, source, url }: FoundByName, verdict: Verdict): CheckResult =>
  ({ barcode, name, brand: null, source, url, web: "name", ...verdict });

export function App({ listSize }: { listSize: number }) {
  const [scans, setScans] = useState<Scan[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [scanning, setScanning] = useState(false);
  const [typing, setTyping] = useState(false);
  const [sound, setSound] = useState(true);
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const pending = useRef(new Set<string>());
  const soundOn = useRef(sound);
  /** Counts the answers for each scan, so that a slow search can't replace a newer one. */
  const turns = useRef(new Map<string, number>());
  /** What the person said is not the product, so that scanning it again doesn't ask the same. */
  const rejected = useRef(new Map<string, FoundByName[]>());

  useEffect(() => setHistory(getHistory()), []);
  useEffect(() => {
    soundOn.current = sound;
    if (!sound) window.speechSynthesis?.cancel();
  }, [sound]);

  const turn = useCallback((id: string) => {
    const mine = (turns.current.get(id) ?? 0) + 1;
    turns.current.set(id, mine);
    return () => turns.current.get(id) === mine;
  }, []);

  const announce = useCallback((name: string | null, status: Status, asking = false) => {
    navigator.vibrate?.(status === "chametz" ? [100, 50, 100] : 40);
    if (!soundOn.current) return;
    if (status === "chametz" || (status === "none_found" && !asking)) {
      new Audio(`/sounds/${status === "chametz" ? "error" : "ding"}.mp3`).play().catch(() => {});
    }
    const spoken = `${(name ?? "This product").slice(0, 50)}: ${SPOKEN[status]}`;
    window.speechSynthesis?.speak(new SpeechSynthesisUtterance(asking ? `Best match, ${spoken} Is this the right product?` : spoken));
  }, []);

  const put = useCallback((scan: Scan) => {
    setScans((all) => all.some((item) => item.id === scan.id)
      ? all.map((item) => (item.id === scan.id ? scan : item))
      : [scan, ...all]);
  }, []);

  /** Shows the best match and asks if it is the right product. False when the person rejected all of them. */
  const propose = useCallback((scan: Scan, matches: NameMatch[], next: string | null): boolean => {
    const no = rejected.current.get(scan.id) ?? [];
    // Another shop with the same product isn't another answer.
    const left = matches.filter((match) => !no.some(({ url, name }) => url === match.url || isExact(match.name, name)));
    if (left.length === 0) return false;
    const [{ name, verdict }] = left;
    put({ ...scan, state: "done", guess: { matches: left, next }, from: undefined, rejected: false, deeper: false });
    announce(name, verdict.status, true);
    setHistory(remember({ barcode: scan.barcode!, name, status: verdict.status, unconfirmed: true }));
    return true;
  }, [announce, put]);

  const finish = useCallback((scan: Scan, result: CheckResult, from?: Scan["from"], quiet = false) => {
    if (result.matches && !from) {
      const { matches, ...rest } = result;
      // What is left when the person says no to all of them.
      const unknown: CheckResult = result.status === "unknown" ? rest
        : { ...rest, ...nothing(result.barcode) };
      if (propose({ ...scan, result: unknown }, matches, null)) return;
      put({ ...scan, state: "done", result: unknown, rejected: true, deeper: false });
      return;
    }
    put({ ...scan, state: "done", result, from, guess: undefined, rejected: false, deeper: false });
    if (!quiet) announce(result.name, result.status);
    if (result.barcode) {
      setHistory(remember({ barcode: result.barcode, name: result.name ?? "Unnamed product", status: result.status }));
    }
  }, [announce, propose, put]);

  const check = useCallback(async (input: string, format?: string) => {
    const barcode = normalizeBarcode(input, format);
    if (!barcode) {
      setProblem("That isn't a full product barcode. Enter all the digits printed under the bars.");
      return false;
    }
    setProblem(null);
    if (pending.current.has(barcode)) return true;
    pending.current.add(barcode);
    const current = turn(barcode);
    const scan: Scan = { id: barcode, barcode, state: "checking" };
    setScans((all) => [scan, ...all.filter((item) => item.id !== barcode)]);
    try {
      const response = await fetch(`/api/check/${barcode}`);
      if (response.status === 429) {
        put({ ...scan, state: "limited" });
        return true;
      }
      const found: CheckResult | null = response.ok ? await response.json() : null;
      const label = getLabel(barcode);
      if (label) {
        const verdict = await checkLabel(label);
        finish(scan, { barcode, name: found?.name ?? null, brand: found?.brand ?? null, source: null, url: null, web: null, ...verdict }, "label");
        return true;
      }
      // A confirmed product is only for barcodes that no source has.
      const pick = found && (found.status === "unknown" || found.web === "name") ? getPick(barcode) : null;
      if (pick) finish(scan, picked(barcode, pick, await checkLabel(pick.ingredients)), "pick");
      else if (found?.ai === "next") {
        // Show what is known so far, because the AI search can take a minute or two.
        put({ ...scan, state: "done", result: found, deeper: true });
        const deep: CheckResult = await fetch(`/api/check/${barcode}?deep`)
          .then((answer) => (answer.ok ? answer.json() : null)).catch(() => null) ?? { ...found, ai: "failed" };
        // The person may have answered it themselves in the meantime.
        if (current()) finish(scan, deep);
      }
      else if (found) finish(scan, found);
      else put({ ...scan, state: "unavailable" });
    } catch {
      put({ ...scan, state: "unavailable" });
    } finally {
      pending.current.delete(barcode);
    }
    return true;
  }, [finish, put, turn]);

  // The browse page links here with a product.
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("code");
    if (!code) return;
    window.history.replaceState(null, "", window.location.pathname);
    check(code);
  }, [check]);

  const label = useCallback(async (scan: Scan, text: string) => {
    const verdict = await checkLabel(text);
    if (scan.barcode) saveLabel(scan.barcode, text);
    turn(scan.id);
    const { barcode, result } = scan;
    finish(scan, { barcode, name: result?.name ?? null, brand: result?.brand ?? null, source: null, url: null, web: null, ...verdict }, "label");
  }, [finish, turn]);

  /** Shows what a search by name found. */
  const found = useCallback((scan: Scan, matches: NameMatch[], typed: string, more: boolean) => {
    turn(scan.id);
    rejected.current.delete(scan.id); // They searched again, so an earlier no may have been a mistake.
    propose({ ...scan, typed, result: scan.result ?? nothing(scan.barcode) }, matches, more ? typed : null);
  }, [propose, turn]);

  const confirm = useCallback((scan: Scan) => {
    const { verdict, ...match } = scan.guess!.matches[0];
    turn(scan.id);
    savePick(scan.barcode!, match);
    finish(scan, picked(scan.barcode!, match, verdict), "pick", true);
  }, [finish, turn]);

  const reject = useCallback(async (scan: Scan) => {
    const barcode = scan.barcode!;
    const wrong = scan.guess?.matches[0] ?? getPick(barcode);
    if (wrong) rejected.current.set(scan.id, [...(rejected.current.get(scan.id) ?? []), wrong]);
    if (!scan.guess) { // It was confirmed before.
      savePick(barcode, null);
      check(barcode);
      return;
    }
    const current = turn(scan.id);
    const { matches, next } = scan.guess;
    if (propose(scan, matches, next)) return;
    const over: Scan = { ...scan, guess: undefined, rejected: true, deeper: false };
    if (next) {
      put({ ...over, rejected: false, deeper: true });
      const answer: { matches: NameMatch[] } | null = await fetch(`/api/name?q=${encodeURIComponent(next)}&deep=${barcode}`)
        .then((response) => (response.ok ? response.json() : null)).catch(() => null);
      if (!current() || (answer && propose(over, answer.matches, null))) return;
    }
    put(over);
    setHistory(remember({ barcode, name: scan.result?.name ?? "Unnamed product", status: "unknown" }));
  }, [check, propose, put, turn]);

  return (
    <main>
      <header>
        <h1>Matzo Mate</h1>
        <button className="quiet small" aria-pressed={sound} onClick={() => setSound(!sound)}>
          Sound {sound ? "on" : "off"}
        </button>
      </header>

      {scanning && <Scanner onScan={check} />}
      <button className="wide" onClick={() => setScanning(!scanning)}>{scanning ? "Stop scanning" : "Scan a barcode"}</button>

      <form className="row entry" onSubmit={async (event) => { event.preventDefault(); if (await check(code)) setCode(""); }}>
        <input aria-label="Barcode number" placeholder="Or type the barcode" inputMode="numeric" autoComplete="off"
          value={code} onChange={(event) => setCode(event.target.value)} />
        <button type="submit" className="quiet" disabled={!code.trim()}>Check</button>
      </form>
      {problem && <p className="notice" role="alert">{problem}</p>}

      {typing ? (
        <section className="card">
          <LabelForm onCancel={() => setTyping(false)} onSubmit={async (text) => {
            await label({ id: crypto.randomUUID(), barcode: null, state: "checking" }, text);
            setTyping(false);
          }} />
        </section>
      ) : (
        <button className="link" onClick={() => setTyping(true)}>No barcode? Check a label</button>
      )}
      <Link className="link browse-link" href="/browse">Browse products with no chametz found</Link>

      <section aria-label="Results" aria-live="polite">
        {scans.map((scan) => (
          <ResultCard key={scan.id} scan={scan} onLabel={(text) => label(scan, text)}
            onFound={(...search) => found(scan, ...search)}
            onConfirm={() => confirm(scan)}
            onReject={() => reject(scan)}
            onRetry={() => check(scan.barcode!)}
            onClearLabel={() => { saveLabel(scan.barcode!, null); check(scan.barcode!); }} />
        ))}
      </section>

      {history.length > 0 && (
        <section className="history">
          <div className="history-head">
            <h2>Recent</h2>
            <button className="link" onClick={() => { clearHistory(); setHistory([]); }}>Clear</button>
          </div>
          <ul>
            {history.map((entry) => (
              <li key={entry.barcode}>
                <button onClick={() => { check(entry.barcode); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
                  <span>{entry.name}</span>
                  <span className={`tag ${entry.unconfirmed ? "unknown" : entry.status}`}>{entry.unconfirmed ? "Not confirmed" : VERDICT[entry.status]}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer>
        Results come from an ingredient list with {listSize} entries. They are a guide, not a ruling.
        Product data: <a href="https://world.openfoodfacts.org">Open Food Facts</a>, <a href="https://world.openbeautyfacts.org">Open Beauty Facts</a> and <a href="https://world.openproductsfacts.org">Open Products Facts</a> (ODbL), <a href="https://fdc.nal.usda.gov">USDA FoodData Central</a> and <a href="https://open.fda.gov">openFDA</a>.
      </footer>
    </main>
  );
}
