"use client";

import { useState } from "react";
import type { CheckResult } from "@/lib/lookup";
import type { Flag, Status } from "@/lib/verdict";
import { LabelForm } from "./label-form";

export interface Scan {
  id: string;
  barcode: string | null;
  state: "checking" | "done" | "unavailable";
  result?: CheckResult;
  fromLabel?: boolean;
}

export const VERDICT: Record<Status, string> = {
  chametz: "Contains chametz",
  none_found: "No chametz found",
  unknown: "Unknown",
};

const FLAG: Record<Flag, string> = {
  chametz: "Chametz",
  trace: "May contain chametz",
  check: "Can be made from chametz",
  kitniyot: "Kitniyot",
};
const ORDER: Flag[] = ["chametz", "trace", "check", "kitniyot"];

export function ResultCard({ scan, onLabel, onClearLabel, onRetry }: {
  scan: Scan;
  onLabel: (text: string) => Promise<void>;
  onClearLabel: () => void;
  onRetry: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const { result } = scan;
  const status = scan.state === "done" && result ? result.status : null;
  const title = result?.name ?? (scan.barcode ? "Unnamed product" : "Label");
  const groups = ORDER.map((flag) => ({ flag, items: result?.ingredients.filter((item) => item.flag === flag) ?? [] }))
    .filter((group) => group.items.length > 0);

  return (
    <article className={`card ${status ?? "pending"}`} data-testid="card">
      <p className="verdict">
        {scan.state === "checking" ? "Checking…" : scan.state === "unavailable" ? "Couldn't check" : VERDICT[status!]}
      </p>
      {scan.state === "done" && <h2>{title}</h2>}
      {(result?.brand || scan.barcode) && (
        <p className="meta">{[result?.brand, scan.barcode].filter(Boolean).join(" · ")}</p>
      )}

      {scan.state === "checking" && <p className="meta">A rare product can take up to half a minute.</p>}
      {scan.state === "unavailable" && (
        <p>Not every source answered, so this product may still be listed somewhere.</p>
      )}
      {status === "chametz" && (
        <p>If the package has a Passover certification you trust, follow that. Passover matzah lists wheat too.</p>
      )}
      {status === "none_found" && (
        <p>This doesn&apos;t make it kosher for Passover. Look for a Passover certification on the package.</p>
      )}
      {status === "unknown" && (
        <p>{result?.source ? "This product was found, but not its ingredients in English." : "This product wasn't found."} Check the label itself.</p>
      )}

      {groups.map(({ flag, items }) => (
        <div key={flag} className={`group ${flag}`}>
          <h3>{FLAG[flag]}</h3>
          <ul>{items.map((item) => <li key={item.text}>{item.text}</li>)}</ul>
        </div>
      ))}

      {result && result.ingredients.length > 0 && (
        <details>
          <summary>All {result.ingredients.length} ingredients</summary>
          <p>{result.ingredients.map((item) => item.text).join(", ")}</p>
        </details>
      )}

      {editing ? (
        <LabelForm onCancel={() => setEditing(false)} onSubmit={async (text) => { await onLabel(text); setEditing(false); }} />
      ) : scan.state !== "checking" && (
        <div className="row">
          {scan.state === "unavailable" && <button onClick={onRetry}>Try again</button>}
          <button className={status === "unknown" ? "" : "quiet"} onClick={() => setEditing(true)}>
            {status === "unknown" || scan.state === "unavailable" ? "Check the label" : "Label says something else"}
          </button>
          {scan.fromLabel && scan.barcode && <button className="quiet" onClick={onClearLabel}>Remove my label</button>}
        </div>
      )}

      {scan.fromLabel ? (
        <p className="source">From the label you entered. It is kept on this device.</p>
      ) : result?.web && result.url ? (
        <p className="source">{result.web === "name" ? "Matched by name, not barcode, on" : "Found by web search on"} <a href={result.url} target="_blank" rel="noreferrer">{result.source}</a>. {result.web === "name" ? "Make sure it is the same product and flavor, and compare" : "Web pages can be wrong or out of date, so compare"} the ingredients with the package.</p>
      ) : result?.url && (
        <p className="source">Ingredients from <a href={result.url} target="_blank" rel="noreferrer">{result.source}</a>. Recipes change, so compare with the package.</p>
      )}
    </article>
  );
}
