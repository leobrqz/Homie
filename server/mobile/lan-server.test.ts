import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, createPrivateKey, X509Certificate } from "node:crypto";
import selfsigned from "selfsigned";
import { afterEach, describe, expect, it, vi } from "vitest";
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
  expect(Date.parse(certificate.validFrom)).toBeLessThanOrEqual(Date.now());
  expect(Date.parse(certificate.validTo)).toBeGreaterThanOrEqual(Date.now());
}

async function makeOutOfDateIdentity(address: string, validity: "expired" | "future") {
  const now = Date.now();
  const offset = validity === "expired" ? -2 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  const generated = await selfsigned.generate(
    [{ name: "commonName", value: `OurHome ${address}` }],
    {
      keyType: "ec",
      curve: "P-256",
      algorithm: "sha256",
      notBeforeDate: new Date(validity === "expired" ? now - 10 * 24 * 60 * 60 * 1000 : now + offset),
      notAfterDate: new Date(validity === "expired" ? now + offset : now + 365 * 24 * 60 * 60 * 1000),
      extensions: [
        { name: "basicConstraints", cA: false },
        { name: "keyUsage", digitalSignature: true, keyEncipherment: true },
        { name: "extKeyUsage", serverAuth: true },
        { name: "subjectAltName", altNames: [{ type: 7, ip: address }] },
      ],
    },
  );
  return { key: generated.private, cert: generated.cert };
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

  it("migrates a valid legacy TLS identity without changing its fingerprint or deleting the source", async () => {
    const legacyDirectory = await newDirectory();
    const currentDirectory = await newDirectory();
    const address = "192.168.41.23";
    const legacyPath = join(legacyDirectory, `${address}.identity.json`);
    const currentPath = join(currentDirectory, `${address}.identity.json`);
    const original = await loadOrCreateCertificate(address, legacyDirectory);
    const originalContents = await readFile(legacyPath, "utf8");

    const migrated = await loadOrCreateCertificate(address, currentDirectory, legacyDirectory);

    expect(migrated.fingerprint).toBe(original.fingerprint);
    expectValidPair(migrated, address);
    expect(JSON.parse(await readFile(currentPath, "utf8"))).toEqual(JSON.parse(originalContents));
    expect(await readFile(legacyPath, "utf8")).toBe(originalContents);
    expect((await readdir(currentDirectory)).filter((name) => name.endsWith(".tmp"))).toHaveLength(0);
  });

  it("creates a fresh identity when the legacy certificate does not match the selected IP", async () => {
    const legacyDirectory = await newDirectory();
    const currentDirectory = await newDirectory();
    const address = "10.42.0.7";
    const wrongAddress = "10.42.0.8";
    const invalidIdentity = await loadOrCreateCertificate(wrongAddress, legacyDirectory);
    const legacyPath = join(legacyDirectory, `${address}.identity.json`);
    const legacyContents = JSON.stringify({ key: invalidIdentity.key, cert: invalidIdentity.cert });
    await writeFile(legacyPath, legacyContents);

    const created = await loadOrCreateCertificate(address, currentDirectory, legacyDirectory);

    expectValidPair(created, address);
    expect(created.fingerprint).not.toBe(invalidIdentity.fingerprint);
    expect(await readFile(legacyPath, "utf8")).toBe(legacyContents);
    expect((await readdir(currentDirectory)).filter((name) => name.endsWith(".tmp"))).toHaveLength(0);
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

  it.each([
    { validity: "expired" as const, location: "persisted" as const },
    { validity: "future" as const, location: "persisted" as const },
    { validity: "expired" as const, location: "legacy" as const },
    { validity: "future" as const, location: "legacy" as const },
  ])("replaces a $validity $location certificate with a valid paired identity", async ({ validity, location }) => {
    const currentDirectory = await newDirectory();
    const legacyDirectory = location === "legacy" ? await newDirectory() : undefined;
    const address = "192.168.45.67";
    const invalidIdentity = await makeOutOfDateIdentity(address, validity);
    const sourceDirectory = location === "legacy" ? legacyDirectory! : currentDirectory;
    const sourcePath = join(sourceDirectory, `${address}.identity.json`);
    const sourceContents = JSON.stringify(invalidIdentity);
    await writeFile(sourcePath, sourceContents);
    const invalidCertificate = new X509Certificate(invalidIdentity.cert);
    const invalidFingerprint = createHash("sha256").update(invalidCertificate.raw).digest("hex");

    const replacement = await loadOrCreateCertificate(address, currentDirectory, legacyDirectory);

    expect(replacement.fingerprint).not.toBe(invalidFingerprint);
    expectValidPair(replacement, address);
    expect(JSON.parse(await readFile(join(currentDirectory, `${address}.identity.json`), "utf8")))
      .toEqual({ key: replacement.key, cert: replacement.cert });
    if (location === "legacy") expect(await readFile(sourcePath, "utf8")).toBe(sourceContents);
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

  it("automatically starts only on Tailscale, detects it late, and stops polling", async () => {
    vi.useFakeTimers();
    const database = openDatabase(":memory:");
    databases.push(database);
    let interfaces: { name: string; address: string }[] = [{ name: "Ethernet", address: "192.168.1.20" }];
    const listens: string[] = [];
    const controller = new LanServerController(
      new MobileAccess(database),
      () => ({
        listen: async ({ host }) => { listens.push(host); return `https://${host}:3032`; },
        close: async () => undefined,
      }),
      () => interfaces,
      async () => ({ key: "test-key", cert: "test-cert", fingerprint: "ab".repeat(32) }),
      noDiscovery,
    );

    controller.startAutomatic();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(listens).toEqual([]);

    interfaces = [...interfaces, { name: "Tailscale", address: "100.100.10.20" }];
    await vi.advanceTimersByTimeAsync(2_000);
    expect(listens).toEqual(["100.100.10.20"]);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(listens).toHaveLength(1);

    await controller.stop();
    interfaces = [...interfaces, { name: "Tailscale", address: "100.100.10.21" }];
    await vi.advanceTimersByTimeAsync(4_000);
    expect(listens).toEqual(["100.100.10.20"]);
    vi.useRealTimers();
  });

  it("does not enqueue repeated automatic starts while certificate creation is pending", async () => {
    vi.useFakeTimers();
    const database = openDatabase(":memory:");
    databases.push(database);
    let resolveCertificate!: (identity: { key: string; cert: string; fingerprint: string }) => void;
    let certificateCalls = 0;
    let closeCalls = 0;
    const certificatePending = new Promise<{ key: string; cert: string; fingerprint: string }>((resolve) => {
      resolveCertificate = resolve;
    });
    const controller = new LanServerController(
      new MobileAccess(database),
      () => ({ listen: async () => "https://100.100.10.20:3032", close: async () => { closeCalls += 1; } }),
      () => [{ name: "Tailscale", address: "100.100.10.20" }],
      async () => { certificateCalls += 1; return certificatePending; },
      noDiscovery,
    );
    controller.startAutomatic();
    await vi.advanceTimersByTimeAsync(6_000);
    expect(certificateCalls).toBe(1);

    const stopping = controller.stop();
    resolveCertificate({ key: "test-key", cert: "test-cert", fingerprint: "ab".repeat(32) });
    await stopping;
    await vi.advanceTimersByTimeAsync(4_000);
    expect(certificateCalls).toBe(1);
    expect(closeCalls).toBe(1);
    vi.useRealTimers();
  });
});
