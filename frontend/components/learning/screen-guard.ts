"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Deterrents against capturing lesson files. A web page cannot block the operating system's
 * screenshot tools or a phone camera, so this only covers the cheap cases:
 *
 * - Pages are hidden while the window is in the background (switching to a snipping tool,
 *   screen-recording app or another window), and again when the tab is hidden.
 * - The Print Screen key and the common screenshot shortcuts (Cmd+Shift+3/4/5 on a Mac,
 *   Win+Shift+S on Windows) briefly hide the pages and overwrite the clipboard, when the browser
 *   gets to see those keys at all (the operating system often handles them first).
 * - Printing is blocked (Ctrl/Cmd+P) and the files are left out of any printout.
 *
 * The server-side watermark (backend common/watermark.py) is what makes a copy traceable.
 */

const FLASH_MS = 2500;

export type GuardReason = "away" | "capture" | "print" | null;

function isCaptureShortcut(e: KeyboardEvent) {
  if (e.key === "PrintScreen") return true;
  const key = e.key.toLowerCase();
  return e.metaKey && e.shiftKey && ["3", "4", "5", "s", "#", "$", "%"].includes(key);
}

export function useScreenGuard() {
  const [away, setAway] = useState(false);
  const [flash, setFlash] = useState<"capture" | "print" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const flashFor = useCallback((reason: "capture" | "print") => {
    setFlash(reason);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setFlash(null), FLASH_MS);
  }, []);

  useEffect(() => {
    const onBlur = () => {
      // Clicking into the lesson video (an iframe) moves focus out of the window too; that's fine.
      if (document.activeElement?.tagName === "IFRAME") return;
      setAway(true);
    };
    const onFocus = () => setAway(false);
    const onVisibility = () => setAway(document.visibilityState === "hidden");
    const onKey = (e: KeyboardEvent) => {
      if (isCaptureShortcut(e)) {
        flashFor("capture");
        navigator.clipboard?.writeText("Lesson files from Hexacademy Nepal can't be copied.").catch(() => {});
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        flashFor("print");
      }
    };
    const onBeforePrint = () => setFlash("print");
    const onAfterPrint = () => setFlash(null);

    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    window.addEventListener("beforeprint", onBeforePrint);
    window.addEventListener("afterprint", onAfterPrint);
    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
      window.removeEventListener("beforeprint", onBeforePrint);
      window.removeEventListener("afterprint", onAfterPrint);
      clearTimeout(timer.current);
    };
  }, [flashFor]);

  const reason: GuardReason = flash ?? (away ? "away" : null);
  const resume = useCallback(() => {
    setAway(false);
    setFlash(null);
  }, []);
  return { reason, resume };
}
