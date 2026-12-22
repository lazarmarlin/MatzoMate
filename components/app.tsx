"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeBarcode } from "@/lib/barcode";
import { clearHistory, getHistory, getLabel, getPick, remember, saveLabel, savePick, type HistoryEntry } from "@/lib/history";
import type { CheckResult } from "@/lib/lookup";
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

  useEffect(() => setHistory(getHistory()), []);
  useEffect(() => {
    soundOn.current = sound;
    if (!sound) window.speechSynthesis?.cancel();
  }, [sound]);

  const announce = useCallback((name: string | null, status: Status) => {
    navigator.vibrate?.(status === "chametz" ? [100, 50, 100] : 40);
    if (!soundOn.current) return;
    if (status !== "unknown") {
      new Audio(`/sounds/${status === "chametz" ? "error" : "ding"}.mp3`).play().catch(() => {});
    }
    window.speechSynthesis?.speak(new SpeechSynthesisUtterance(`${(name ?? "This product").slice(0, 50)}: ${SPOKEN[status]}`));
  }, []);

  const put = useCallback((scan: Scan) => {
    setScans((all) => all.some((item) => item.id === scan.id)
      ? all.map((item) => (item.id === scan.id ? scan : item))
      : [scan, ...all]);
  }, []);

  const finish = useCallback((scan: Scan, result: CheckResult, from?: Scan["from"]) => {
    put({ ...scan, state: "done", result, from, deeper: false });
    announce(result.name, result.status);
    if (result.barcode) {
      setHistory(remember({ barcode: result.barcode, name: result.name ?? "Unnamed product", status: result.status }));
    }
  }, [announce, put]);

  const check = useCallback(async (input: string, format?: string) => {
    const barcode = normalizeBarcode(input, format);
    if (!barcode) {
      setProblem("That isn't a full product barcode. Enter all the digits printed under the bars.");
      return false;
    }
    setProblem(null);
    if (pending.current.has(barcode)) return true;
    pending.current.add(barcode);
    const scan: Scan = { id: barcode, barcode, state: "checking" };
    setScans((all) => [scan, ...all.filter((item) => item.id !== barcode)]);
    try {
      const response = await fetch(`/api/check/${barcode}`);
      const found: CheckResult | null = response.ok ? await response.json() : null;
      const label = getLabel(barcode);
      if (label) {
        const verdict = await checkLabel(label);
        finish(scan, { barcode, name: found?.name ?? null, brand: found?.brand ?? null, source: null, url: null, web: null, ...verdict }, "label");
        return true;
      }
      // A choice made by name is only for products that nobody has.
      const pick = found?.status === "unknown" ? getPick(barcode) : null;
      if (pick) finish(scan, picked(barcode, pick, await checkLabel(pick.ingredients)), "pick");
      else if (found?.ai === "next") {
        // Show what is known so far, because the AI search can take a minute or two.
        put({ ...scan, state: "done", result: found, deeper: true });
        const deep: CheckResult = await fetch(`/api/check/${barcode}?deep`)
          .then((answer) => (answer.ok ? answer.json() : null)).catch(() => null) ?? { ...found, ai: "failed" };
        // The person may have answered it themselves in the meantime.
        if (!getLabel(barcode) && !getPick(barcode)) finish(scan, deep);
      }
      else if (found) finish(scan, found);
      else put({ ...scan, state: "unavailable" });
    } catch {
      put({ ...scan, state: "unavailable" });
    } finally {
      pending.current.delete(barcode);
    }
    return true;
  }, [finish, put]);

  const label = useCallback(async (scan: Scan, text: string) => {
    const verdict = await checkLabel(text);
    if (scan.barcode) saveLabel(scan.barcode, text);
    const { barcode, result } = scan;
    finish(scan, { barcode, name: result?.name ?? null, brand: result?.brand ?? null, source: null, url: null, web: null, ...verdict }, "label");
  }, [finish]);

  const pick = useCallback((scan: Scan, { verdict, ...match }: NameMatch) => {
    savePick(scan.barcode!, match);
    finish(scan, picked(scan.barcode!, match, verdict), "pick");
  }, [finish]);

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

      <section aria-label="Results" aria-live="polite">
        {scans.map((scan) => (
          <ResultCard key={scan.id} scan={scan} onLabel={(text) => label(scan, text)}
            onPick={(match) => pick(scan, match)}
            onClearPick={() => { savePick(scan.barcode!, null); check(scan.barcode!); }}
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
                  <span className={`tag ${entry.status}`}>{VERDICT[entry.status]}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer>
        Results come from an ingredient list with {listSize} entries. They are a guide, not a ruling.
        Product data: <a href="https://world.openfoodfacts.org">Open Food Facts</a> (ODbL) and <a href="https://fdc.nal.usda.gov">USDA FoodData Central</a>.
      </footer>
    </main>
  );
}
