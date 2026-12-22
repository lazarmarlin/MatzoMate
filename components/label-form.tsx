"use client";

import { useId, useState } from "react";
import { readLabel } from "@/lib/read-label";

export function LabelForm({ onSubmit, onCancel }: {
  onSubmit: (text: string) => Promise<void>;
  onCancel: () => void;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const [reading, setReading] = useState<number | null>(null);
  const [fromPhoto, setFromPhoto] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  async function photo(file: File | undefined) {
    if (!file) return;
    setProblem(null);
    setReading(0);
    try {
      const found = await readLabel(file, setReading);
      setText(found);
      setFromPhoto(true);
      if (!found) setProblem("No text found. Try again closer up, in good light, or type the ingredients.");
    } catch {
      setProblem("That photo couldn't be read. Try another, or type the ingredients.");
    } finally {
      setReading(null);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSending(true);
    setProblem(null);
    try {
      await onSubmit(text.trim());
    } catch {
      setProblem("The check didn't go through. Check your connection and try again.");
      setSending(false);
    }
  }

  return (
    <form className="label-form" onSubmit={submit}>
      <label className={`button quiet${reading !== null ? " busy" : ""}`}>
        {reading === null ? "Photograph the ingredients" : `Reading the label… ${Math.round(reading * 100)}%`}
        <input type="file" accept="image/*" capture="environment" disabled={reading !== null}
          onChange={(event) => { photo(event.target.files?.[0]); event.target.value = ""; }} />
      </label>
      <label htmlFor={id}>Ingredients, separated by commas</label>
      <textarea id={id} rows={5} value={text} maxLength={10000} onChange={(event) => setText(event.target.value)} />
      {fromPhoto && text && (
        <p className="notice">Compare this with the package and fix any mistakes. A misread word can change the result.</p>
      )}
      {problem && <p className="notice" role="alert">{problem}</p>}
      <div className="row">
        <button type="submit" disabled={!text.trim() || sending || reading !== null}>Check ingredients</button>
        <button type="button" className="quiet" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
