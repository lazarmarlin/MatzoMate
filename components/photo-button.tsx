/** Takes a photo of the front of the package, for the AI to read the name. */
export function PhotoButton({ main = false, disabled = false, onPhoto }: { main?: boolean; disabled?: boolean; onPhoto: (file: File) => void }) {
  return (
    <div className="front-photo">
      <label className={`button${main ? "" : " quiet"}${disabled ? " busy" : ""}`}>
        Photograph the front
        <input type="file" accept="image/*" capture="environment" disabled={disabled}
          onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) onPhoto(file); }} />
      </label>
      <p className="meta">The photo goes to Anthropic&apos;s AI, which reads the name. This app doesn&apos;t keep it.</p>
    </div>
  );
}
