"use client";

import { useEffect, useId, useRef, useState } from "react";
import { readFront } from "@/lib/photo";
import type { NameMatch } from "@/lib/web";
import { PhotoButton } from "./photo-button";
import { VERDICT } from "./verdict-text";

export function MatchList({ matches, onPick }: { matches: NameMatch[]; onPick: (match: NameMatch) => void }) {
  return (
    <ul className="matches">
      {matches.map((match) => (
        <li key={match.url}>
          <button type="button" className="quiet" onClick={() => onPick(match)}>
            <span>{match.name}</span>
            <span className="meta">{match.source} · <span className={`tag ${match.verdict.status}`}>{VERDICT[match.verdict.status]}</span></span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function NameForm({ start, photo, barcode, onPick, onCancel }: {
  start: string;
  /** A photo of the front of the package, to read the name from right away. */
  photo: File | null;
  barcode: string;
  onPick: (match: NameMatch) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(start);
  const [matches, setMatches] = useState<NameMatch[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [searching, setSearching] = useState<"photo" | "web" | "ai" | null>(null);
  /** True when the AI could still look for the name that was searched. */
  const [more, setMore] = useState(false);

  const started = useRef(false);

  async function read(file: File) {
    setSearching("photo");
    setProblem(null);
    setMatches(null);
    setMore(false);
    try {
      const found = await readFront(file);
      if (found) {
        setName(found);
        return await search(found, false);
      }
      setProblem("The name couldn't be read. Try again closer up, with the whole front in the picture, or type it.");
    } catch {
      setProblem("The photo couldn't be read. Try again, or type the name.");
    }
    setSearching(null);
  }

  useEffect(() => {
    if (!photo || started.current) return;
    started.current = true;
    read(photo);
  });

  async function search(name: string, deep: boolean): Promise<void> {
    setSearching(deep ? "ai" : "web");
    setProblem(null);
    setMatches(null);
    setMore(false);
    try {
      const response = await fetch(`/api/name?q=${encodeURIComponent(name)}${deep ? `&deep=${barcode}` : ""}`);
      if (response.status === 400) setProblem("Type the brand and the product in English letters.");
      else if (!response.ok) throw new Error(`Name search answered ${response.status}`);
      else {
        const { matches: found, ai } = (await response.json()) as { matches: NameMatch[]; ai: boolean };
        if (!deep && ai && found.length === 0) return await search(name, true);
        setMatches(found);
        setMore(!deep && ai);
      }
    } catch {
      setProblem("The search didn't go through. Try again, or check the label.");
    } finally {
      setSearching(null);
    }
  }

  return (
    <form className="name-form" onSubmit={(event) => { event.preventDefault(); search(name, false); }}>
      <PhotoButton disabled={searching !== null} onPhoto={read} />
      <label htmlFor={id}>Brand, product and flavor</label>
      <input id={id} value={name} maxLength={120} readOnly={searching !== null} autoComplete="off" onChange={(event) => setName(event.target.value)} />
      <div role="status">
        {searching && <p className="meta">{searching === "photo" ? "Reading the name…" : searching === "ai" ? "An AI is searching the web and reading pages. This can take a minute or two." : "Searching…"}</p>}
        {matches?.length === 0 && <p className="notice">No ingredients found for that name. Check the spelling, or check the label.</p>}
        {matches && matches.length > 0 && <p>Which one is on the package? The flavor has to match too.</p>}
      </div>
      {matches && matches.length > 0 && (
        <MatchList matches={matches} onPick={onPick} />
      )}
      {more && <button type="button" className="quiet" onClick={() => search(name, true)}>None of these? Search with AI</button>}
      {problem && <p className="notice" role="alert">{problem}</p>}
      <div className="row">
        <button type="submit" disabled={!name.trim() || searching !== null}>Search</button>
        <button type="button" className="quiet" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
