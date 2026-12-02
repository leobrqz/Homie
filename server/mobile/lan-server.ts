import { createHash, createPrivateKey, randomUUID, X509Certificate } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { networkInterfaces } from "node:os";
import { join, resolve } from "node:path";
import selfsigned from "selfsigned";
import { createMobileDiscoveryServer, isRfc1918Ipv4, type MobileDiscoveryServer, type MobileDiscoveryServerFactory } from "./discovery.js";
import type { MobileAccess } from "./mobile-access.js";

export const MOBILE_API_PORT = 3032;

export type LanInterface = {
  address: string;
  name: string;
};

export type PairingPayload = {
  version: 1;
  baseUrl: string;
  suggestedDeviceLabel: string;
  code: string;
  certificateSha256: string;
  expiresAt: string;
};

export type MobileLanServer = {
  listen(options: { host: string; port: number }): Promise<string>;
  close(): Promise<void>;
};

export type MobileLanServerFactory = (options: {
  address: string;
  key: string;
  cert: string;
}) => MobileLanServer;

/** Addresses that can be selected for the mobile listener.
 *
 * Tailscale assigns addresses from RFC 6598's shared address space.  Keep the
 * range explicit instead of accepting the whole 100/8, which may contain
 * public or otherwise unrelated addresses on a host.
 */
export function isAllowedLanIpv4(address: string): boolean {
  if (!/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(address)) return false;
  const parts = address.split(".").map(Number);
  if (parts.some((value) => value < 0 || value > 255)) return false;
  const [first, second] = parts;
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168)
    || (first === 100 && second >= 64 && second <= 127);
}

export function getLanInterfaces(source: ReturnType<typeof networkInterfaces> = networkInterfaces()): LanInterface[] {
  const rows: LanInterface[] = [];
  for (const [name, entries] of Object.entries(source)) {
    for (const entry of entries ?? []) {
      if (entry.family !== "IPv4" || entry.internal || !isAllowedLanIpv4(entry.address)) continue;
      const address = entry.address;
      rows.push({ address, name });
    }
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name) || a.address.localeCompare(b.address));
}

function dataDirectory(): string {
  const base = process.env.OURHOME_DATA_DIR || join(
    process.env.LOCALAPPDATA || join(homedir(), ".local", "share"),
    "OurHomeData",
  );
  return resolve(base, "tls");
}

function legacyDataDirectory(): string {
  const explicit = process.env.OURHOME_LEGACY_TLS_DIR;
  if (explicit) return resolve(explicit);
  const base = process.env.LOCALAPPDATA || join(homedir(), ".local", "share");
  return resolve(base, "OurHome", "tls");
}

export async function loadOrCreateCertificate(
  address: string,
  directory = dataDirectory(),
  legacyDirectory?: string,
): Promise<{ key: string; cert: string; fingerprint: string }> {
  const safeName = address.replace(/[^0-9a-fA-F.-]/g, "_");
  const destinationDirectory = resolve(directory);
  const identityPath = join(destinationDirectory, `${safeName}.identity.json`);
  await mkdir(destinationDirectory, { recursive: true });
  const parseIdentity = (key: string, cert: string) => {
    const parsed = new X509Certificate(cert);
    const validFrom = Date.parse(parsed.validFrom);
    const validTo = Date.parse(parsed.validTo);
    const now = Date.now();
    if (!Number.isFinite(validFrom) || !Number.isFinite(validTo) || validFrom > now || validTo < now)
      throw new Error("Certificado local expirado ou ainda não válido.");
    if (!parsed.checkPrivateKey(createPrivateKey(key)) || !parsed.checkIP(address))
      throw new Error("Certificado local não corresponde à chave ou ao endereço da rede.");
    return {
      key,
      cert,
      fingerprint: createHash("sha256").update(parsed.raw).digest("hex"),
    };
  };
  let previous: string | undefined;
  try {
    previous = await readFile(identityPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (previous) {
    try {
      const identity = JSON.parse(previous) as { key?: unknown; cert?: unknown };
      if (typeof identity.key === "string" && typeof identity.cert === "string")
        return parseIdentity(identity.key, identity.cert);
    } catch {
      // A damaged or interrupted identity is replaced by a complete pair below.
    }
  }

  if (legacyDirectory && resolve(legacyDirectory) !== destinationDirectory) {
    const legacyPath = join(resolve(legacyDirectory), `${safeName}.identity.json`);
    let legacyContents: string | undefined;
    try {
      legacyContents = await readFile(legacyPath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (legacyContents) {
      let migrated: { key: string; cert: string; fingerprint: string } | undefined;
      try {
        const legacyIdentity = JSON.parse(legacyContents) as { key?: unknown; cert?: unknown };
        if (typeof legacyIdentity.key === "string" && typeof legacyIdentity.cert === "string")
          migrated = parseIdentity(legacyIdentity.key, legacyIdentity.cert);
      } catch {
        // Invalid legacy identity is left intact; create a new identity below.
      }
      if (migrated) {
        await persistIdentity(identityPath, migrated);
        return migrated;
      }
    }
  }

  const generated = await selfsigned.generate(
    [{ name: "commonName", value: `OurHome ${address}` }],
    {
      keyType: "ec",
      curve: "P-256",
      algorithm: "sha256",
      notAfterDate: new Date(Date.now() + 5 * 365 * 24 * 60 * 60 * 1000),
      extensions: [
        { name: "basicConstraints", cA: false },
        { name: "keyUsage", digitalSignature: true, keyEncipherment: true },
        { name: "extKeyUsage", serverAuth: true },
        { name: "subjectAltName", altNames: [{ type: 7, ip: address }] },
      ],
    },
  );
  const identity = parseIdentity(generated.private, generated.cert);
  await persistIdentity(identityPath, identity);
  return identity;
}

async function persistIdentity(
  identityPath: string,
  identity: { key: string; cert: string },
): Promise<void> {
  const temporaryPath = `${identityPath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, JSON.stringify({ key: identity.key, cert: identity.cert }), {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx",
    });
    await rename(temporaryPath, identityPath);
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

export class LanServerController {
  private server: MobileLanServer | null = null;
  private discovery: MobileDiscoveryServer | null = null;
  private address: string | null = null;
  private fingerprint: string | null = null;

  constructor(
    private readonly access: MobileAccess,
    private readonly serverFactory: MobileLanServerFactory,
    private readonly interfaceProvider: () => LanInterface[] = getLanInterfaces,
    private readonly certificateProvider: typeof loadOrCreateCertificate = loadOrCreateCertificate,
    private readonly discoveryFactory: MobileDiscoveryServerFactory = createMobileDiscoveryServer,
  ) {}

  interfaces(): LanInterface[] {
    return this.interfaceProvider();
  }

  status(): { running: boolean; address: string | null; port: number; fingerprint: string | null } {
    return {
      running: this.server !== null,
      address: this.address,
      port: MOBILE_API_PORT,
      fingerprint: this.fingerprint,
    };
  }

  private operations: Promise<unknown> = Promise.resolve();
  private automaticTimer: NodeJS.Timeout | undefined;
  private automaticStopped = false;
  private automaticAttempt: Promise<unknown> | undefined;

  /** Desktop hosts poll the OS inventory without blocking the loopback API. */
  startAutomatic(): void {
    if (this.automaticTimer) return;
    this.automaticStopped = false;
    const reconcile = () => {
      if (this.automaticStopped || this.server || this.automaticAttempt) return;
      const candidates = this.interfaces();
      const selected = candidates.find((entry) => entry.name.toLowerCase().includes("tailscale")
        && isAllowedLanIpv4(entry.address) && !isRfc1918Ipv4(entry.address));
      if (selected) {
        const attempt = this.start(selected.address);
        this.automaticAttempt = attempt;
        void attempt.catch(() => undefined).finally(() => {
          if (this.automaticAttempt === attempt) this.automaticAttempt = undefined;
        });
      }
    };
    reconcile();
    this.automaticTimer = setInterval(reconcile, 2_000);
    this.automaticTimer.unref();
  }

  stopAutomatic(): void {
    this.automaticStopped = true;
    if (this.automaticTimer) clearInterval(this.automaticTimer);
    this.automaticTimer = undefined;
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operations.then(operation, operation);
    this.operations = result.then(() => undefined, () => undefined);
    return result;
  }

  start(address: string): Promise<ReturnType<LanServerController["status"]>> {
    return this.enqueue(async () => {
      if (!isAllowedLanIpv4(address) || !this.interfaces().some((entry) => entry.address === address)) {
        throw new Error("Escolha um endereço IPv4 privado ou Tailscale ativo deste computador.");
      }
      await this.stopActive();
      const identity = await this.certificateProvider(address, undefined, legacyDataDirectory());
      const server = this.serverFactory({ address, key: identity.key, cert: identity.cert });
      try {
        await server.listen({ host: address, port: MOBILE_API_PORT });
      } catch (error) {
        await server.close().catch(() => undefined);
        throw error;
      }
      this.server = server;
      this.address = address;
      this.fingerprint = identity.fingerprint;
      if (isRfc1918Ipv4(address)) {
        let discovery: MobileDiscoveryServer | undefined;
        try {
          discovery = this.discoveryFactory({ address });
          await discovery.start();
          this.discovery = discovery;
        } catch {
          await discovery?.close().catch(() => undefined);
          // Discovery is an optional convenience; HTTPS pairing remains available.
        }
      }
      return this.status();
    });
  }

  stop(): Promise<void> {
    this.stopAutomatic();
    return this.enqueue(() => this.stopActive());
  }

  private async stopActive(): Promise<void> {
    const server = this.server;
    const discovery = this.discovery;
    this.server = null;
    this.discovery = null;
    this.address = null;
    this.fingerprint = null;
    await discovery?.close().catch(() => undefined);
    if (server) await server.close();
  }

  createPairing(label = "OurHome"): PairingPayload {
    if (!this.server || !this.address || !this.fingerprint) {
      throw new Error("Ative o acesso pela rede local antes de parear um aparelho.");
    }
    const { code, expiresAt } = this.access.createPairingCode();
    return {
      version: 1,
      baseUrl: `https://${this.address}:${MOBILE_API_PORT}`,
      suggestedDeviceLabel: label.trim().slice(0, 80) || "Aparelho Android",
      code,
      certificateSha256: this.fingerprint,
      expiresAt,
    };
  }
}
