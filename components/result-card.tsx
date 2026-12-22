"use client";

import { useState } from "react";
import type { CheckResult } from "@/lib/lookup";
import type { Flag } from "@/lib/verdict";
import type { NameMatch } from "@/lib/web";
import { LabelForm } from "./label-form";
import { VERDICT } from "./verdict-text";
import { MatchList, NameForm } from "./name-form";
import { PhotoButton } from "./photo-button";

export interface Scan {
  id: string;
  barcode: string | null;
  state: "checking" | "done" | "unavailable";
  result?: CheckResult;
  /** True while the AI search is still running. */
  deeper?: boolean;
  /** Set when the person entered the label, or picked the product by name. */
  from?: "label" | "pick";
}

const FLAG: Record<Flag, string> = {
  chametz: "Chametz",
  trace: "May contain chametz",
  check: "Can be made from chametz",
  kitniyot: "Kitniyot",
};
const ORDER: Flag[] = ["chametz", "trace", "check", "kitniyot"];

export function ResultCard({ scan, onLabel, onClearLabel, onPick, onClearPick, onRetry }: {
  scan: Scan;
  onLabel: (text: string) => Promise<void>;
  onClearLabel: () => void;
  onPick: (match: NameMatch) => void;
  onClearPick: () => void;
  onRetry: () => void;
}) {
  const [editing, setEditing] = useState<"label" | "name" | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const { result } = scan;
  const status = scan.state === "done" && result ? result.status : null;
  const canName = (status === "unknown" || scan.state === "unavailable") && scan.barcode !== null && !scan.from;
  const title = result?.name ?? (scan.barcode ? "Unnamed product" : "Label");
  const groups = ORDER.map((flag) => ({ flag, items: result?.ingredients.filter((item) => item.flag === flag) ?? [] }))
    .filter((group) => group.items.length > 0);

  return (
    <article className={`card ${status ?? "pending"}`} data-testid="card">
      <p className="verdict">
        {scan.state === "checking" ? "Checking…" : scan.state === "unavailable" ? "Couldn't check" : scan.deeper ? "Still looking…" : VERDICT[status!]}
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
        <>
          <p>{result?.url ? `${result.source} has this product, but not its ingredients in English.`
            : result?.name ? "Neither food database has this product." : `No source knows this barcode${result?.ai === "done" ? ", and an AI search didn't find it either" : ""}. Photograph the front of the package or type its name, and the app will look for the ingredients.`}</p>
          {scan.deeper && <p>Now an AI is searching the web and reading pages. This can take a minute or two. You can scan other products meanwhile.</p>}
          {result?.ai === "failed" && <p>The AI search didn&apos;t work this time. You can try again.</p>}
          {!scan.deeper && (result?.searched || (result?.ai === "done" && (result.name || result.matches))) && (
            <p>{result.matches ? "The search found similar products, but none that is surely this one. Is yours here? The brand and flavor have to match."
              : result.ai === "done" ? "An AI searched the web too, but found no page with the ingredients of this exact product."
              : "The web was searched too, but no page had the ingredients of this exact product."}</p>
          )}
          {result?.matches && editing === null && (
            <MatchList matches={result.matches} onPick={onPick} />
          )}
          <p>{result?.matches ? "If it isn't, check the ingredients on the label." : "Or check the ingredients on the label."}</p>
        </>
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

      {editing === "label" ? (
        <LabelForm onCancel={() => setEditing(null)} onSubmit={async (text) => { await onLabel(text); setEditing(null); }} />
      ) : editing === "name" ? (
        <NameForm barcode={scan.barcode!} start={[result?.brand, result?.name].filter(Boolean).join(" ")} photo={photo} onCancel={() => setEditing(null)} onPick={(match) => { onPick(match); setEditing(null); }} />
      ) : scan.state !== "checking" && (
        <div className="row">
          {canName && <PhotoButton main={status === "unknown" && !result?.name} onPhoto={(file) => { setPhoto(file); setEditing("name"); }} />}
          {(scan.state === "unavailable" || result?.ai === "failed") && <button onClick={onRetry}>Try again</button>}
          <button className={status === "unknown" && result?.name ? "" : "quiet"} onClick={() => setEditing("label")}>
            {status === "unknown" || scan.state === "unavailable" ? "Check the label" : "Label says something else"}
          </button>
          {canName && (
            <button className="quiet" onClick={() => { setPhoto(null); setEditing("name"); }}>Search by name</button>
          )}
          {scan.from === "pick" && <button className="quiet" onClick={onClearPick}>Wrong product</button>}
          {scan.from === "label" && scan.barcode && <button className="quiet" onClick={onClearLabel}>Remove my label</button>}
        </div>
      )}

      {scan.from === "label" ? (
        <p className="source">From the label you entered. It is kept on this device.</p>
      ) : scan.from === "pick" && result?.url ? (
        <p className="source">You picked this product by name, from <a href={result.url} target="_blank" rel="noreferrer">{result.source}</a>. Compare the ingredients with the package. Your choice is kept on this device.</p>
      ) : result?.web && result.url ? (
        <p className="source">{result.web === "name" ? `Matched by name${result.ai ? " by an AI" : ""}, not barcode, on` : `Found by ${result.ai ? "an AI" : "web"} search on`} <a href={result.url} target="_blank" rel="noreferrer">{result.source}</a>. {result.web === "name" ? "Make sure it is the same product and flavor, and compare" : "Web pages can be wrong or out of date, so compare"} the ingredients with the package.</p>
      ) : result?.url && (
        <p className="source">{result.ingredients.length > 0 ? "Ingredients" : "Product name"} from <a href={result.url} target="_blank" rel="noreferrer">{result.source}</a>.{result.ingredients.length > 0 && " Recipes change, so compare with the package."}</p>
      )}
    </article>
  );
}
