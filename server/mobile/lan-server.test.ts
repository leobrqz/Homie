import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPrivateKey, X509Certificate } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../core/db.js";
import { MobileAccess } from "./mobile-access.js";
import { LanServerController, loadOrCreateCertificate } from "./lan-server.js";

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

describe("LAN server lifecycle and TLS identity", () => {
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
});
