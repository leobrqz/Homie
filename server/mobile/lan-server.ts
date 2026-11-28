import { createHash, createPrivateKey, randomUUID, X509Certificate } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import selfsigned from "selfsigned";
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

function isPrivateIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) return false;
  const [first, second] = parts;
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
}

export function getLanInterfaces(): LanInterface[] {
  const rows: LanInterface[] = [];
  for (const [name, entries] of Object.entries(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== "IPv4" || entry.internal || !isPrivateIpv4(entry.address)) continue;
      rows.push({ address: entry.address, name });
    }
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name) || a.address.localeCompare(b.address));
}

function dataDirectory(): string {
  const base = process.env.LOCALAPPDATA || join(homedir(), ".local", "share");
  return join(base, "OurHome", "tls");
}

export async function loadOrCreateCertificate(
  address: string,
  directory = dataDirectory(),
): Promise<{ key: string; cert: string; fingerprint: string }> {
  const safeName = address.replace(/[^0-9a-fA-F.-]/g, "_");
  const identityPath = join(directory, `${safeName}.identity.json`);
  await mkdir(directory, { recursive: true });
  const parseIdentity = (key: string, cert: string) => {
    const parsed = new X509Certificate(cert);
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
  return identity;
}

export class LanServerController {
  private server: MobileLanServer | null = null;
  private address: string | null = null;
  private fingerprint: string | null = null;

  constructor(
    private readonly access: MobileAccess,
    private readonly serverFactory: MobileLanServerFactory,
    private readonly interfaceProvider: () => LanInterface[] = getLanInterfaces,
    private readonly certificateProvider: typeof loadOrCreateCertificate = loadOrCreateCertificate,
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

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operations.then(operation, operation);
    this.operations = result.then(() => undefined, () => undefined);
    return result;
  }

  start(address: string): Promise<ReturnType<LanServerController["status"]>> {
    return this.enqueue(async () => {
      if (!this.interfaces().some((entry) => entry.address === address)) {
        throw new Error("Escolha um endereço IPv4 privado ativo deste computador.");
      }
      await this.stopActive();
      const identity = await this.certificateProvider(address);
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
      return this.status();
    });
  }

  stop(): Promise<void> {
    return this.enqueue(() => this.stopActive());
  }

  private async stopActive(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.address = null;
    this.fingerprint = null;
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
