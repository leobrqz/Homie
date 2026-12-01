import { afterEach, describe, expect, it, vi } from "vitest";
import { createWindowsUpdateBridge, type WindowsUpdateSnapshot } from "./windows-update-contract";

const snapshot: WindowsUpdateSnapshot = {
  status: "idle",
  currentVersion: "0.1.5",
  availableVersion: null,
  progress: null,
  error: null,
};

describe("browser updater API bridge", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("uses the protected POST routes with same-origin credentials and the action header", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => snapshot });
    vi.stubGlobal("fetch", fetchMock);
    const bridge = createWindowsUpdateBridge();

    await bridge.getState();
    await bridge.check();
    await bridge.download();
    await bridge.installAndRestart();

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/desktop/update/state",
      "/api/desktop/update/check",
      "/api/desktop/update/download",
      "/api/desktop/update/apply",
    ]);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init).toMatchObject({ method: "POST", credentials: "same-origin", body: "{}" });
      expect(init.headers).toMatchObject({ "X-OurHome-Desktop-Action": "1", "Content-Type": "application/json" });
    }
  });

  it("polls API progress while subscribed and stops polling after unsubscribe", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => snapshot });
    vi.stubGlobal("fetch", fetchMock);
    const bridge = createWindowsUpdateBridge();
    const listener = vi.fn();
    const unsubscribe = bridge.subscribe(listener);
    await vi.waitFor(() => expect(listener).toHaveBeenCalledOnce());
    const beforeUnsubscribe = fetchMock.mock.calls.length;

    unsubscribe();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchMock).toHaveBeenCalledTimes(beforeUnsubscribe);
  });
});
