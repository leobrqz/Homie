import { afterEach, describe, expect, it, vi } from "vitest";
import type { DesktopUpdateController } from "./desktop-updates.js";
import { buildApp } from "./app.js";

const idleState = {
  status: "idle" as const,
  currentVersion: "0.1.5",
  availableVersion: null,
  progress: null,
  error: null,
};

function createController(): DesktopUpdateController {
  return {
    getState: () => idleState,
    check: async () => idleState,
    download: async () => idleState,
    requestApply: () => ({ ...idleState, status: "applying" }),
    notifyApplyRequested: vi.fn(),
    applyAfterLauncherExit: vi.fn(),
  };
}

describe("launcher-only update routes", () => {
  const apps: ReturnType<typeof buildApp>[] = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  it("allows same-origin browser requests with the explicit action header", async () => {
    const app = buildApp({
      databasePath: ":memory:",
      desktopUpdates: createController(),
      desktopUpdateHost: "127.0.0.1:3031",
    });
    apps.push(app);
    const response = await app.inject({
      method: "POST",
      url: "/api/desktop/update/state",
      payload: {},
      headers: {
        "content-type": "application/json",
        host: "127.0.0.1:3031",
        origin: "http://127.0.0.1:3031",
        "x-ourhome-desktop-action": "1",
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(idleState);
  });

  it("dispatches the check, download, and coordinated apply actions", async () => {
    const controller = createController();
    const app = buildApp({
      databasePath: ":memory:",
      desktopUpdates: controller,
      desktopUpdateHost: "127.0.0.1:3031",
    });
    apps.push(app);
    const headers = {
      host: "127.0.0.1:3031",
      origin: "http://127.0.0.1:3031",
      "x-ourhome-desktop-action": "1",
      "content-type": "application/json",
    };
    for (const action of ["check", "download", "apply"]) {
      const response = await app.inject({ method: "POST", url: `/api/desktop/update/${action}`, headers, payload: {} });
      expect(response.statusCode).toBe(200);
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(controller.notifyApplyRequested).toHaveBeenCalledOnce();
  });

  it.each([
    ["missing Origin", { host: "127.0.0.1:3031", "x-ourhome-desktop-action": "1" }],
    ["wrong Host", { host: "attacker.test", origin: "http://127.0.0.1:3031", "x-ourhome-desktop-action": "1" }],
    ["wrong Origin", { host: "127.0.0.1:3031", origin: "http://localhost:3031", "x-ourhome-desktop-action": "1" }],
    ["missing action header", { host: "127.0.0.1:3031", origin: "http://127.0.0.1:3031" }],
    ["forwarded authority", { host: "127.0.0.1:3031", origin: "http://127.0.0.1:3031", "x-ourhome-desktop-action": "1", "x-forwarded-host": "127.0.0.1:3031" }],
    ["forwarded port", { host: "127.0.0.1:3031", origin: "http://127.0.0.1:3031", "x-ourhome-desktop-action": "1", "x-forwarded-port": "3031" }],
  ])("rejects %s", async (_label, headers) => {
    const app = buildApp({
      databasePath: ":memory:",
      desktopUpdates: createController(),
      desktopUpdateHost: "127.0.0.1:3031",
    });
    apps.push(app);
    const response = await app.inject({ method: "POST", url: "/api/desktop/update/state", headers, payload: {} });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toMatch(/^(desktop_)?origin_denied$/);
  });

  it("does not register update routes on the network-access application", async () => {
    const app = buildApp({
      databasePath: ":memory:",
      host: "192.168.253.10",
      networkAccess: true,
      mobileAccess: { isAuthorized: () => true } as never,
      desktopUpdates: createController(),
      desktopUpdateHost: "127.0.0.1:3031",
    });
    apps.push(app);
    const response = await app.inject({ method: "POST", url: "/api/desktop/update/state", payload: {} });
    expect(response.statusCode).toBe(404);
  });
});
