"use client";

import { useEffect, useRef, useState } from "react";
import { adjust, openCamera, type Camera } from "@/lib/camera";
import { agreement, createReader } from "@/lib/scanner";

const PAUSE_MS = 40;
const HINT_AFTER_MS = 7000;
const FLASH_MS = 600;

export function Scanner({ onScan }: { onScan: (value: string, format: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const callback = useRef(onScan);
  const [camera, setCamera] = useState<Camera | null>(null);
  const [light, setLight] = useState(false);
  const [near, setNear] = useState(false);
  const [hint, setHint] = useState(false);
  const [read, setRead] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    callback.current = onScan;
  }, [onScan]);

  useEffect(() => {
    let stopped = false;
    let current: Camera | undefined;
    let opening = false;
    let timer: ReturnType<typeof setTimeout>;
    let flash: ReturnType<typeof setTimeout>;

    async function connect(): Promise<boolean> {
      opening = true;
      try {
        const opened = await openCamera();
        if (stopped || !video.current) {
          opened.stream.getTracks().forEach((track) => track.stop());
          return false;
        }
        current = opened;
        // Zoomed in, the phone can stay far enough away to focus and the bars are still large.
        setNear(!!opened.zoom && (await adjust(opened.stream, { zoom: opened.zoom.close })));
        setLight(false);
        setCamera(opened);
        video.current.srcObject = opened.stream;
        await video.current.play().catch(() => {});
        return true;
      } catch {
        setProblem("The camera is blocked. Allow it in your browser settings, or type the barcode.");
        return false;
      } finally {
        opening = false;
      }
    }

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setProblem("This browser can't use the camera here. Type the barcode instead.");
        return;
      }
      const [connected, reader] = await Promise.all([connect(), createReader().catch(() => null)]);
      if (!connected || stopped) return;
      if (!reader) {
        current?.stream.getTracks().forEach((track) => track.stop());
        setProblem("The barcode reader didn't load. Check your connection, or type the barcode.");
        return;
      }
      const accept = agreement();
      let lastRead = Date.now();
      const tick = async () => {
        if (stopped || !video.current) return;
        const code = document.hidden ? null : await reader.read(video.current).catch(() => null);
        if (stopped) return;
        if (code) lastRead = Date.now();
        if (code && accept(code, Date.now())) {
          setRead(true);
          clearTimeout(flash);
          flash = setTimeout(() => setRead(false), FLASH_MS);
          callback.current(code.rawValue, code.format);
        }
        setHint(Date.now() - lastRead > HINT_AFTER_MS);
        timer = setTimeout(tick, PAUSE_MS);
      };
      tick();
    }

    // Phones may turn the camera off while the app is in the background.
    const resume = () => {
      if (document.hidden || opening || !current) return;
      if (current.stream.getVideoTracks()[0].readyState === "ended") connect();
      else video.current?.play().catch(() => {});
    };
    document.addEventListener("visibilitychange", resume);
    start();

    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(flash);
      document.removeEventListener("visibilitychange", resume);
      current?.stream.getTracks().forEach((track) => track.stop());
    };
  }, []);

  if (problem) return <p className="notice" role="alert">{problem}</p>;
  return (
    <div className="scanner">
      <div className={`viewfinder${read ? " read" : ""}`}>
        <video ref={video} playsInline muted aria-label="Camera view" />
        <span aria-hidden="true" />
      </div>
      {camera && (camera.hasLight || camera.zoom) && (
        <div className="row">
          {camera.hasLight && (
            <button className="quiet small" aria-pressed={light}
              onClick={async () => { if (await adjust(camera.stream, { torch: !light })) setLight(!light); }}>
              Light {light ? "on" : "off"}
            </button>
          )}
          {camera.zoom && (
            <button className="quiet small" aria-pressed={near}
              onClick={async () => { if (await adjust(camera.stream, { zoom: near ? camera.zoom!.normal : camera.zoom!.close })) setNear(!near); }}>
              Zoom {near ? "on" : "off"}
            </button>
          )}
        </div>
      )}
      <p className="meta" role="status">
        {hint && `Not reading? Move back until the bars look sharp, and keep the whole barcode in the box.${camera?.hasLight && !light ? " In dim light, turn on the light." : ""}`}
      </p>
    </div>
  );
}
