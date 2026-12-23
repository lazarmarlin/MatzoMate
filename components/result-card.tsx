"use client";

import { useState } from "react";
import type { CheckResult } from "@/lib/lookup";
import { isExtract, type Flag } from "@/lib/verdict";
import type { NameMatch } from "@/lib/web";
import { LabelForm } from "./label-form";
import { VERDICT } from "./verdict-text";
import { NameForm } from "./name-form";
import { PhotoButton } from "./photo-button";

export interface Scan {
  id: string;
  barcode: string | null;
  /** "limited" means that this visitor checked too many products today. */
  state: "checking" | "done" | "unavailable" | "limited";
  result?: CheckResult;
  /** Products matched by name, best first. The first is shown, and the person says if it is the right one. */
  guess?: { matches: NameMatch[]; /** The typed name that the AI could still look for. */ next: string | null };
  /** True when the person said no to everything that was found. */
  rejected?: boolean;
  /** The name they searched for. */
  typed?: string;
  /** True while the AI search is still running. */
  deeper?: boolean;
  /** Set when the person entered the label, or confirmed a product that was matched by name. */
  from?: "label" | "pick";
}

const FLAG: Record<Flag, string> = {
  chametz: "Chametz",
  trace: "May contain chametz",
  check: "Can be made from chametz",
  kitniyot: "Kitniyot",
};
const ORDER: Flag[] = ["chametz", "trace", "check", "kitniyot"];

export function ResultCard({ scan, onLabel, onClearLabel, onFound, onConfirm, onReject, onRetry }: {
  scan: Scan;
  onLabel: (text: string) => Promise<void>;
  onClearLabel: () => void;
  onFound: (matches: NameMatch[], typed: string, more: boolean) => void;
  onConfirm: () => void;
  onReject: () => void;
  onRetry: () => void;
}) {
  const [editing, setEditing] = useState<"label" | "name" | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const guess = scan.guess?.matches[0];
  const result = guess && scan.result ? { ...scan.result, ...guess, ...guess.verdict } : scan.result;
  // The regular and the Passover version often come up together.
  const doubt = guess?.verdict.status === "none_found" && scan.guess!.matches.some(({ verdict }) => verdict.status === "chametz");
  const status = scan.state === "done" && result ? result.status : null;
  const canName = (status === "unknown" || scan.state === "unavailable") && scan.barcode !== null && !scan.from && !guess;
  const title = result?.name ?? (scan.barcode ? "Unnamed product" : "Label");
  const groups = ORDER.map((flag) => ({ flag, items: result?.ingredients.filter((item) => item.flag === flag && !(flag === "check" && isExtract(item.text))) ?? [] }))
    .filter((group) => group.items.length > 0);

  return (
    <article className={`card ${status ?? "pending"}${guess ? " guess" : ""}`} data-testid="card">
      {guess && <p className="meta">Best match, not confirmed yet</p>}
      <p className="verdict">
        {scan.state === "checking" ? "Checking…" : scan.state === "unavailable" || scan.state === "limited" ? "Couldn't check" : scan.deeper ? "Still looking…" : VERDICT[status!]}
      </p>
      {scan.state === "done" && <h2>{title}</h2>}
      {(result?.brand || scan.barcode) && (
        <p className="meta">{[result?.brand, scan.barcode].filter(Boolean).join(" · ")}</p>
      )}

      {scan.state === "checking" && <p className="meta">A rare product can take up to half a minute.</p>}
      {scan.state === "unavailable" && (
        <p>Not every source answered, so this product may still be listed somewhere.</p>
      )}
      {scan.state === "limited" && <p>You&apos;ve checked as many products as one visitor can in a day. You can still check the ingredients on the label.</p>}
      {status === "chametz" && (
        <p>If the package has a Passover certification you trust, follow that. Passover matzah lists wheat too.</p>
      )}
      {status === "none_found" && (
        <p>This doesn&apos;t make it kosher for Passover. Look for a Passover certification on the package.</p>
      )}
      {status === "unknown" && (
        <>
          <p>{scan.rejected ? "Nothing else was found that fits. Photograph the front of the package or type its full name, and the app will search again."
            : result?.url ? `${result.source} has this product, but not its ingredients in English.`
            : result?.name ? "The product databases don't have its ingredients." : `No source knows this barcode${result?.ai === "done" ? ", and an AI search didn't find it either" : ""}. Photograph the front of the package or type its name, and the app will look for the ingredients.`}</p>
          {scan.deeper && <p>Now an AI is searching the web and reading pages. This can take a minute or two. You can scan other products meanwhile.</p>}
          {!scan.deeper && result?.limited && <p>Today&apos;s searches are used up, so not every source was tried. Try again tomorrow.</p>}
          {result?.ai === "failed" && !result.limited && <p>The AI search didn&apos;t work this time. You can try again.</p>}
          {!scan.deeper && !scan.rejected && (result?.searched || (result?.ai === "done" && result.name)) && (
            <p>{result.ai === "done" ? "An AI searched the web too, but found no page with the ingredients of this exact product."
              : "The web was searched too, but no page had the ingredients of this exact product."}</p>
          )}
          <p>Or check the ingredients on the label.</p>
        </>
      )}

      {result && result.extracts?.length > 0 && (
        <div className="group extracts">
          <p><strong>This product has extracts!</strong> Extracts commonly contain alcohol and must be determined to be safe on a case by case basis!</p>
          <ul>{result.extracts.map((extract) => <li key={extract}>{extract}</li>)}</ul>
        </div>
      )}

      {groups.map(({ flag, items }) => (
        <div key={flag} className={`group ${flag}`}>
          <h3>{FLAG[flag]}</h3>
          <ul>{items.map((item) => <li key={item.text}>{item.text}</li>)}</ul>
        </div>
      ))}

      {result && result.ingredients.length > 0 && (
        <details open={guess !== undefined} key={guess?.url}>
          <summary>All {result.ingredients.length} ingredients</summary>
          <p>{result.ingredients.map((item) => item.text).join(", ")}</p>
        </details>
      )}

      {guess && editing === null && (
        <div className="question">
          <h3>Is this the right product?</h3>
          <p>The brand and flavor have to match the package.{doubt && " Another close match contains chametz, so check the exact name."}</p>
          <div className="row">
            <button onClick={onConfirm}>Yes</button>
            <button className="quiet" onClick={onReject}>No</button>
          </div>
        </div>
      )}

      {editing === "label" ? (
        <LabelForm onCancel={() => setEditing(null)} onSubmit={async (text) => { await onLabel(text); setEditing(null); }} />
      ) : editing === "name" ? (
        <NameForm barcode={scan.barcode!} start={scan.typed ?? [scan.result?.brand, scan.result?.name].filter(Boolean).join(" ")} photo={photo} onCancel={() => setEditing(null)} onFound={(...found) => { setEditing(null); onFound(...found); }} />
      ) : scan.state !== "checking" && !guess && (
        <div className="row">
          {canName && <PhotoButton main={status === "unknown" && !result?.name} onPhoto={(file) => { setPhoto(file); setEditing("name"); }} />}
          {(scan.state === "unavailable" || (result?.ai === "failed" && !result.limited)) && <button onClick={onRetry}>Try again</button>}
          <button className={status === "unknown" && result?.name ? "" : "quiet"} onClick={() => setEditing("label")}>
            {status === "unknown" || scan.state !== "done" ? "Check the label" : "Label says something else"}
          </button>
          {canName && (
            <button className="quiet" onClick={() => { setPhoto(null); setEditing("name"); }}>Search by name</button>
          )}
          {scan.from === "pick" && <button className="quiet" onClick={onReject}>Wrong product</button>}
          {scan.from === "label" && scan.barcode && <button className="quiet" onClick={onClearLabel}>Remove my label</button>}
        </div>
      )}

      {scan.from === "label" ? (
        <p className="source">From the label you entered. It is kept on this device.</p>
      ) : guess ? (
        <p className="source">Matched by name, not barcode, on <a href={guess.url} target="_blank" rel="noreferrer">{guess.source}</a>.</p>
      ) : scan.from === "pick" && result?.url ? (
        <p className="source">You confirmed this product, from <a href={result.url} target="_blank" rel="noreferrer">{result.source}</a>. Compare the ingredients with the package. Your answer is kept on this device.</p>
      ) : result?.web && result.url ? (
        <p className="source">Found by {result.ai ? "an AI" : "web"} search on <a href={result.url} target="_blank" rel="noreferrer">{result.source}</a>. Web pages can be wrong or out of date, so compare the ingredients with the package.</p>
      ) : result?.url && (
        <p className="source">{result.ingredients.length > 0 ? "Ingredients" : "Product name"} from <a href={result.url} target="_blank" rel="noreferrer">{result.source}</a>.{result.ingredients.length > 0 && " Recipes change, so compare with the package."}</p>
      )}
    </article>
  );
}
