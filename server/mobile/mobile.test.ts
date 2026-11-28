import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../core/db.js";
import { buildApp } from "../app.js";
import { MobileAccess } from "./mobile-access.js";
import selfsigned from "selfsigned";

const apps: Array<{ close: () => Promise<void> }> = [];
const databases: ReturnType<typeof openDatabase>[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  databases.splice(0).forEach((database) => database.close());
});

describe("mobile device pairing", () => {
  it("exchanges a short-lived single-use QR code and stores only a token hash", async () => {
    const database = openDatabase(":memory:");
    databases.push(database);
    const access = new MobileAccess(database);
    const pairing = access.createPairingCode();
    const certificate = await selfsigned.generate([{ name: "commonName", value: "test" }], { algorithm: "sha256" });
    const app = buildApp({
      database,
      networkAccess: true,
      host: "192.168.1.20",
      https: { key: certificate.private, cert: certificate.cert },
      mobileAccess: access,
    });
    apps.push(app);

    const paired = await app.inject({
      method: "POST",
      url: "/api/mobile/pair",
      payload: { code: pairing.code, deviceLabel: "Telefone da casa" },
    });
    expect(paired.statusCode).toBe(200);
    const credentials = paired.json<{ deviceId: string; token: string }>();
    expect(credentials.deviceId).toBeTruthy();
    expect(credentials.token).toHaveLength(43);
    expect(access.isAuthorized(credentials.token)).toBe(true);

    const tokenRow = database.prepare("SELECT token_hash FROM mobile_devices WHERE id=?").get(credentials.deviceId) as { token_hash: string };
    expect(tokenRow.token_hash).not.toBe(credentials.token);

    const reused = await app.inject({
      method: "POST",
      url: "/api/mobile/pair",
      payload: { code: pairing.code, deviceLabel: "Outro telefone" },
    });
    expect(reused.statusCode).toBe(401);

    const denied = await app.inject({ method: "GET", url: "/api/local-context" });
    expect(denied.statusCode).toBe(401);
    const allowed = await app.inject({
      method: "GET",
      url: "/api/local-context",
      headers: { authorization: `Bearer ${credentials.token}` },
    });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json()).toMatchObject({ setupRequired: true });

    access.revoke(credentials.deviceId);
    expect(access.isAuthorized(credentials.token)).toBe(false);
  });

  it("does not consume a live pairing code after an incorrect attempt", () => {
    const database = openDatabase(":memory:");
    databases.push(database);
    const access = new MobileAccess(database);
    const pairing = access.createPairingCode();
    expect(access.exchangePairingCode(`${pairing.code}x`, "Telefone")).toBeNull();
    expect(access.exchangePairingCode(pairing.code, "Telefone")).not.toBeNull();
  });

  it("protects loopback binding and rejects a deceptive numeric-prefix Origin", async () => {
    expect(() => buildApp({ host: "127.atacante.example" })).toThrow(/interface local/);
    expect(() => buildApp({ host: "127.8.9.10" })).not.toThrow();

    const app = buildApp({ databasePath: ":memory:" });
    apps.push(app);
    const deceptive = await app.inject({
      method: "POST",
      url: "/api/setup",
      headers: {
        host: "127.atacante.example",
        origin: "http://127.atacante.example",
      },
      payload: { householdName: "Casa", memberName: "Morador" },
    });
    expect(deceptive.statusCode).toBe(403);

    const validLocal = await app.inject({
      method: "POST",
      url: "/api/setup",
      headers: { host: "127.0.0.1", origin: "http://127.0.0.1" },
      payload: { householdName: "Casa", memberName: "Morador" },
    });
    expect(validLocal.statusCode).toBe(200);
  });

  it("limits invalid pairing attempts per IP and allows requests after the window", async () => {
    const database = openDatabase(":memory:");
    databases.push(database);
    const access = new MobileAccess(database);
    const certificate = await selfsigned.generate([{ name: "commonName", value: "test" }], { algorithm: "sha256" });
    const app = buildApp({
      database,
      networkAccess: true,
      host: "192.168.1.20",
      https: { key: certificate.private, cert: certificate.cert },
      mobileAccess: access,
      rateLimit: { globalMax: 20, pairingMax: 2, timeWindowMs: 60 },
    });
    apps.push(app);
    await app.ready();
    const attempt = () => app.inject({ method: "POST", url: "/api/mobile/pair", payload: { code: "wrong", deviceLabel: "Telefone" } });
    expect((await attempt()).statusCode).toBe(401);
    expect((await attempt()).statusCode).toBe(401);
    expect((await attempt()).statusCode).toBe(429);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect((await attempt()).statusCode).toBe(401);

    const { code } = access.createPairingCode();
    const paired = await app.inject({ method: "POST", url: "/api/mobile/pair", payload: { code, deviceLabel: "Telefone" } });
    expect(paired.statusCode).toBe(200);
    const token = paired.json<{ token: string }>().token;
    const ordinaryRequest = await app.inject({ method: "GET", url: "/api/local-context", headers: { authorization: `Bearer ${token}` } });
    expect(ordinaryRequest.statusCode).toBe(200);
  });
});
