import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPrivateKey, X509Certificate } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../core/db.js";
import { MobileAccess } from "./mobile-access.js";
import { getLanInterfaces, isAllowedLanIpv4, LanServerController, loadOrCreateCertificate } from "./lan-server.js";
import type { MobileDiscoveryServerFactory } from "./discovery.js";

const temporaryDirectories: string[] = [];
const databases: ReturnType<typeof openDatabase>[] = [];

afterEach(async () => {
  databases.splice(0).forEach((database) => database.close());
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function newDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "ourhome-mobile-"));
  temporaryDirectories.push(directory);
  return directory;
}

function expectValidPair(identity: { key: string; cert: string }, address: string) {
  const certificate = new X509Certificate(identity.cert);
  expect(certificate.checkPrivateKey(createPrivateKey(identity.key))).toBe(true);
  expect(certificate.checkIP(address)).toBeTruthy();
}

const noDiscovery: MobileDiscoveryServerFactory = () => ({ start: async () => undefined, close: async () => undefined });

describe("LAN server lifecycle and TLS identity", () => {
  it("accepts only RFC1918 and the complete Tailscale shared range", () => {
    expect(isAllowedLanIpv4("10.0.0.1")).toBe(true);
    expect(isAllowedLanIpv4("172.31.255.255")).toBe(true);
    expect(isAllowedLanIpv4("192.168.1.1")).toBe(true);
    expect(isAllowedLanIpv4("100.63.255.255")).toBe(false);
    expect(isAllowedLanIpv4("100.64.0.0")).toBe(true);
    expect(isAllowedLanIpv4("100.127.255.255")).toBe(true);
    expect(isAllowedLanIpv4("100.128.0.0")).toBe(false);
    expect(isAllowedLanIpv4("8.8.8.8")).toBe(false);
    expect(isAllowedLanIpv4("100.0.0.1")).toBe(false);
    expect(isAllowedLanIpv4("0x64.64.0.1")).toBe(false);
    expect(isAllowedLanIpv4("100.64..1")).toBe(false);
    expect(isAllowedLanIpv4("100.064.0.1")).toBe(false);
    expect(isAllowedLanIpv4("100.64.0")).toBe(false);
  });

  it("enumerates an active Tailscale address without widening interface selection", () => {
    const interfaces = getLanInterfaces({
      Ethernet: [{ address: "192.168.1.53", netmask: "255.255.255.0", family: "IPv4", mac: "", internal: false, cidr: "192.168.1.53/24" }],
      Tailscale: [{ address: "100.100.10.20", netmask: "255.192.0.0", family: "IPv4", mac: "", internal: false, cidr: "100.100.10.20/10" }],
      Public: [{ address: "203.0.113.10", netmask: "255.255.255.0", family: "IPv4", mac: "", internal: false, cidr: "203.0.113.10/24" }],
      InvalidTail: [{ address: "100.128.0.1", netmask: "255.192.0.0", family: "IPv4", mac: "", internal: false, cidr: "100.128.0.1/10" }],
    });
    expect(interfaces).toEqual([
      { name: "Ethernet", address: "192.168.1.53" },
      { name: "Tailscale", address: "100.100.10.20" },
    ]);
  });

  it("atomically repairs a partial key/certificate file and preserves a valid identity", async () => {
    const directory = await newDirectory();
    const address = "192.168.12.34";
    const filename = join(directory, `${address}.identity.json`);
    const original = await loadOrCreateCertificate(address, directory);
    const persisted = await loadOrCreateCertificate(address, directory);
    expect(persisted.fingerprint).toBe(original.fingerprint);
    expect(persisted.key).toBe(original.key);

    await writeFile(filename, JSON.stringify({ key: original.key, cert: "" }));
    const repaired = await loadOrCreateCertificate(address, directory);
    expect(repaired.fingerprint).not.toBe(original.fingerprint);
    expectValidPair(repaired, address);
    expect(JSON.parse(await readFile(filename, "utf8"))).toMatchObject({ key: repaired.key, cert: repaired.cert });
    expect((await readdir(directory)).filter((name) => name.endsWith(".tmp"))).toHaveLength(0);
  });

  it("repairs a key/certificate mismatch instead of retaining an unusable identity", async () => {
    const directory = await newDirectory();
    const address = "10.30.4.5";
    const original = await loadOrCreateCertificate(address, directory);
    const otherDirectory = await newDirectory();
    const other = await loadOrCreateCertificate(address, otherDirectory);
    const filename = join(directory, `${address}.identity.json`);
    await writeFile(filename, JSON.stringify({ key: original.key, cert: other.cert }));
    const repaired = await loadOrCreateCertificate(address, directory);
    expectValidPair(repaired, address);
    expect(repaired.fingerprint).not.toBe(other.fingerprint);
  });

  it("serializes stop behind an in-progress start so no listener remains active", async () => {
    const database = openDatabase(":memory:");
    databases.push(database);
    const access = new MobileAccess(database);
    let releaseCertificate!: () => void;
    let reportCertificateStarted!: () => void;
    const certificateStarted = new Promise<void>((resolve) => { reportCertificateStarted = resolve; });
    const certificateWait = new Promise<void>((resolve) => { releaseCertificate = resolve; });
    let listenCount = 0;
    let closeCount = 0;
    const controller = new LanServerController(
      access,
      () => ({
        listen: async () => { listenCount += 1; return "https://192.168.0.2:3032"; },
        close: async () => { closeCount += 1; },
      }),
      () => [{ name: "wifi", address: "192.168.0.2" }],
      async () => {
        reportCertificateStarted();
        await certificateWait;
        return { key: "test-key", cert: "test-cert", fingerprint: "ab".repeat(32) };
      },
      noDiscovery,
    );

    const start = controller.start("192.168.0.2");
    await certificateStarted;
    const stop = controller.stop();
    releaseCertificate();
    await start;
    await stop;

    expect(listenCount).toBe(1);
    expect(closeCount).toBe(1);
    expect(controller.status()).toMatchObject({ running: false, address: null, fingerprint: null });
  });

  it("binds the listener to the selected Tailscale address", async () => {
    const database = openDatabase(":memory:");
    databases.push(database);
    const access = new MobileAccess(database);
    let listenOptions: { host: string; port: number } | undefined;
    const controller = new LanServerController(
      access,
      () => ({
        listen: async (options) => { listenOptions = options; return "https://100.100.10.20:3032"; },
        close: async () => undefined,
      }),
      () => [{ name: "Tailscale", address: "100.100.10.20" }],
      async () => ({ key: "test-key", cert: "test-cert", fingerprint: "cd".repeat(32) }),
      () => { throw new Error("Tailscale must not start discovery"); },
    );

    await controller.start("100.100.10.20");
    expect(listenOptions).toEqual({ host: "100.100.10.20", port: 3032 });
    await controller.stop();
  });

  it("rejects a public address even when an injected provider reports it", async () => {
    const database = openDatabase(":memory:");
    databases.push(database);
    const access = new MobileAccess(database);
    let certificateCalls = 0;
    const controller = new LanServerController(
      access,
      () => ({ listen: async () => "https://203.0.113.10:3032", close: async () => undefined }),
      () => [{ name: "Public", address: "203.0.113.10" }],
      async () => { certificateCalls += 1; return { key: "key", cert: "cert", fingerprint: "ef".repeat(32) }; },
      noDiscovery,
    );

    await expect(controller.start("203.0.113.10")).rejects.toThrow("IPv4 privado ou Tailscale");
    expect(certificateCalls).toBe(0);
  });

  it("starts RFC1918 discovery after HTTPS and closes it during shutdown", async () => {
    const database = openDatabase(":memory:");
    databases.push(database);
    const access = new MobileAccess(database);
    const events: string[] = [];
    let discoveryOptions: { address: string; name?: string } | undefined;
    const controller = new LanServerController(
      access,
      () => ({
        listen: async ({ host }) => { events.push("https-start"); return `https://${host}:3032`; },
        close: async () => { events.push("https-stop"); },
      }),
      () => [{ name: "wifi", address: "192.168.0.2" }],
      async () => ({ key: "test-key", cert: "test-cert", fingerprint: "ab".repeat(32) }),
      (options) => {
        discoveryOptions = options;
        return {
          start: async () => { events.push("udp-start"); },
          close: async () => { events.push("udp-stop"); },
        };
      },
    );

    await controller.start("192.168.0.2");
    expect(discoveryOptions).toEqual({ address: "192.168.0.2" });
    expect(events).toEqual(["https-start", "udp-start"]);
    await controller.stop();
    expect(events).toEqual(["https-start", "udp-start", "udp-stop", "https-stop"]);
  });

  it("keeps HTTPS available when UDP discovery cannot bind", async () => {
    const database = openDatabase(":memory:");
    databases.push(database);
    const access = new MobileAccess(database);
    let httpsCloseCount = 0;
    let discoveryCloseCount = 0;
    const controller = new LanServerController(
      access,
      () => ({ listen: async () => "https://10.20.30.40:3032", close: async () => { httpsCloseCount += 1; } }),
      () => [{ name: "wifi", address: "10.20.30.40" }],
      async () => ({ key: "test-key", cert: "test-cert", fingerprint: "ab".repeat(32) }),
      () => ({
        start: async () => { throw new Error("UDP unavailable"); },
        close: async () => { discoveryCloseCount += 1; },
      }),
    );

    await expect(controller.start("10.20.30.40")).resolves.toMatchObject({ running: true, address: "10.20.30.40" });
    expect(discoveryCloseCount).toBe(1);
    await controller.stop();
    expect(httpsCloseCount).toBe(1);
    expect(discoveryCloseCount).toBe(1);
  });
});
