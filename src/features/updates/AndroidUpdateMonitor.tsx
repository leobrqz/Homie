import { useEffect } from "react";
import { checkAndroidUpdate, isAutomaticUpdateCheckEnabled } from "./android-update-store";

const MONITOR_TICK_MS = 60 * 60 * 1000;

/** Runs a throttled GitHub check outside the local-PC pairing gate. */
export function AndroidUpdateMonitor() {
  useEffect(() => {
    void checkAndroidUpdate(false);
    const timer = window.setInterval(() => {
      if (isAutomaticUpdateCheckEnabled()) void checkAndroidUpdate(false);
    }, MONITOR_TICK_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible" && isAutomaticUpdateCheckEnabled()) void checkAndroidUpdate(false);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return null;
}
