"use client";

import { useEffect, useRef, useState } from "react";
import { createDetector } from "@/lib/scanner";

const REPEAT_MS = 4000;

export function Scanner({ onScan }: { onScan: (value: string, format: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const callback = useRef(onScan);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    callback.current = onScan;
  }, [onScan]);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout>;

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setProblem("This browser can't use the camera here. Type the barcode instead.");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
        });
      } catch {
        setProblem("The camera is blocked. Allow it in your browser settings, or type the barcode.");
        return;
      }
      if (stopped || !video.current) return stream.getTracks().forEach((track) => track.stop());
      video.current.srcObject = stream;
      await video.current.play().catch(() => {});

      const detector = await createDetector().catch(() => null);
      if (!detector) {
        setProblem("The barcode reader didn't load. Check your connection, or type the barcode.");
        return;
      }
      let last = "";
      let lastAt = 0;
      const tick = async () => {
        if (stopped || !video.current) return;
        const [code] = await detector.detect(video.current).catch(() => []);
        if (stopped) return;
        if (code && (code.rawValue !== last || Date.now() - lastAt > REPEAT_MS)) {
          last = code.rawValue;
          callback.current(code.rawValue, code.format);
        }
        if (code) lastAt = Date.now();
        timer = setTimeout(tick, 120);
      };
      tick();
    }
    start();

    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  if (problem) return <p className="notice" role="alert">{problem}</p>;
  return (
    <div className="viewfinder">
      <video ref={video} playsInline muted aria-label="Camera view" />
      <span aria-hidden="true" />
    </div>
  );
}
