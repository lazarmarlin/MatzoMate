"use client";

import { useId, useState } from "react";
import type { NameMatch } from "@/lib/web";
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

export function NameForm({ start, onPick, onCancel }: {
  start: string;
  onPick: (match: NameMatch) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(start);
  const [matches, setMatches] = useState<NameMatch[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSearching(true);
    setProblem(null);
    setMatches(null);
    try {
      const response = await fetch(`/api/name?q=${encodeURIComponent(name)}`);
      if (response.status === 400) setProblem("Type the brand and the product in English letters.");
      else if (!response.ok) throw new Error(`Name search answered ${response.status}`);
      else setMatches(((await response.json()) as { matches: NameMatch[] }).matches);
    } catch {
      setProblem("The search didn't go through. Try again, or check the label.");
    } finally {
      setSearching(false);
    }
  }

  return (
    <form className="name-form" onSubmit={submit}>
      <label htmlFor={id}>Brand, product and flavor</label>
      <input id={id} value={name} maxLength={120} autoComplete="off" onChange={(event) => setName(event.target.value)} />
      <div role="status">
        {searching && <p className="meta">Searching…</p>}
        {matches?.length === 0 && <p className="notice">No ingredients found for that name. Check the spelling, or check the label.</p>}
        {matches && matches.length > 0 && <p>Which one is on the package? The flavor has to match too.</p>}
      </div>
      {matches && matches.length > 0 && (
        <MatchList matches={matches} onPick={onPick} />
      )}
      {problem && <p className="notice" role="alert">{problem}</p>}
      <div className="row">
        <button type="submit" disabled={!name.trim() || searching}>Search</button>
        <button type="button" className="quiet" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
