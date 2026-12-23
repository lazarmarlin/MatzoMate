"use client";

import { useEffect, useId, useRef, useState } from "react";
import { readFront, UsedUp } from "@/lib/photo";
import type { NameMatch } from "@/lib/web";
import { PhotoButton } from "./photo-button";

export function NameForm({ start, photo, barcode, onFound, onCancel }: {
  start: string;
  /** A photo of the front of the package, to read the name from right away. */
  photo: File | null;
  barcode: string;
  /** Gets the matches, best first, and the name to search with AI if none of them is right. */
  onFound: (matches: NameMatch[], typed: string, more: boolean) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(start);
  const [nothing, setNothing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [searching, setSearching] = useState<"photo" | "web" | "ai" | null>(null);

  const started = useRef(false);

  async function read(file: File) {
    setSearching("photo");
    setProblem(null);
    setNothing(false);
    try {
      const found = await readFront(file);
      if (found) {
        setName(found);
        return await search(found, false);
      }
      setProblem("The name couldn't be read. Try again closer up, with the whole front in the picture, or type it.");
    } catch (error) {
      setProblem(error instanceof UsedUp ? "Today's photo searches are used up. Type the name instead." : "The photo couldn't be read. Try again, or type the name.");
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
    setNothing(false);
    try {
      const response = await fetch(`/api/name?q=${encodeURIComponent(name)}${deep ? `&deep=${barcode}` : ""}`);
      if (response.status === 400) setProblem("Type the brand and the product in English letters.");
      else if (response.status === 429) setProblem("Today's searches are used up. Try again tomorrow, or check the label.");
      else if (!response.ok) throw new Error(`Name search answered ${response.status}`);
      else {
        const { matches: found, ai } = (await response.json()) as { matches: NameMatch[]; ai: boolean };
        if (!deep && ai && found.length === 0) return await search(name, true);
        if (found.length > 0) return onFound(found, name, !deep && ai);
        setNothing(true);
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
        {nothing && <p className="notice">No ingredients found for that name. Check the spelling, or check the label.</p>}
      </div>
      {problem && <p className="notice" role="alert">{problem}</p>}
      <div className="row">
        <button type="submit" disabled={!name.trim() || searching !== null}>Search</button>
        <button type="button" className="quiet" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
