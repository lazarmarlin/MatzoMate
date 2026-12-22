// These settings exist in browsers, but not yet in TypeScript's types.
interface Abilities extends MediaTrackCapabilities {
  focusMode?: string[];
  torch?: boolean;
  zoom?: { min: number; max: number };
}
type Setting = { focusMode?: string; torch?: boolean; zoom?: number };

export interface Camera {
  stream: MediaStream;
  hasLight: boolean;
  /** The zoom levels for normal and close, or null when the camera can't zoom. */
  zoom: { normal: number; close: number } | null;
}

const abilities = (track: MediaStreamTrack): Abilities => track.getCapabilities?.() ?? {};

/** Changes one camera setting. Returns false when the camera refuses. */
export const adjust = (stream: MediaStream, setting: Setting): Promise<boolean> =>
  stream.getVideoTracks()[0].applyConstraints({ advanced: [setting as MediaTrackConstraintSet] }).then(() => true, () => false);

const open = (camera: MediaTrackConstraints) =>
  navigator.mediaDevices.getUserMedia({ video: { ...camera, width: { ideal: 1920 }, height: { ideal: 1080 } } });
const close = (stream: MediaStream) => stream.getTracks().forEach((track) => track.stop());

/** Phones with several back cameras sometimes offer one that can't focus up close. Looks for one that can. */
async function openFocusing(): Promise<MediaStream> {
  const first = await open({ facingMode: "environment" });
  const canFocus = (stream: MediaStream) => {
    const modes = abilities(stream.getVideoTracks()[0]).focusMode;
    return !modes || modes.includes("continuous"); // Some browsers don't say.
  };
  if (canFocus(first)) return first;
  const used = first.getVideoTracks()[0].getSettings().deviceId;
  const others = (await navigator.mediaDevices.enumerateDevices())
    .filter((device) => device.kind === "videoinput" && device.deviceId !== used && /back|rear|environment/i.test(device.label));
  close(first); // Many phones can't open two cameras at once.
  for (const { deviceId } of others) {
    const other = await open({ deviceId: { exact: deviceId } }).catch(() => null);
    if (other && canFocus(other)) return other;
    if (other) close(other);
  }
  return open({ facingMode: "environment" });
}

export async function openCamera(): Promise<Camera> {
  const stream = await openFocusing();
  const { focusMode, torch, zoom } = abilities(stream.getVideoTracks()[0]);
  if (focusMode?.includes("continuous")) await adjust(stream, { focusMode: "continuous" });
  const normal = Math.max(1, zoom?.min ?? 1);
  const levels = zoom && zoom.max >= normal * 1.5 ? { normal, close: Math.min(zoom.max, normal * 2) } : null;
  return { stream, hasLight: !!torch, zoom: levels };
}
