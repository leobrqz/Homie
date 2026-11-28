import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type Database from "better-sqlite3";

const PAIRING_TTL_MS = 2 * 60 * 1000;

type PendingPairing = { codeHash: Buffer; expiresAt: number };
export type MobileDevice = {
  id: string;
  label: string;
  createdAt: string;
  revokedAt: string | null;
};

export class MobileAccess {
  private pending: PendingPairing | null = null;

  constructor(private readonly db: Database.Database) {}

  createPairingCode(): { code: string; expiresAt: string } {
    const code = randomBytes(24).toString("base64url");
    const expiresAt = Date.now() + PAIRING_TTL_MS;
    this.pending = {
      codeHash: this.hash(code),
      expiresAt,
    };
    return { code, expiresAt: new Date(expiresAt).toISOString() };
  }

  exchangePairingCode(
    code: string,
    label: string,
  ): { deviceId: string; token: string } | null {
    const pending = this.pending;
    if (!pending || pending.expiresAt < Date.now()) {
      this.pending = null;
      return null;
    }
    const candidate = this.hash(code);
    if (
      candidate.length !== pending.codeHash.length ||
      !timingSafeEqual(candidate, pending.codeHash)
    )
      return null;
    this.pending = null;

    const deviceId = randomUUID();
    const token = randomBytes(32).toString("base64url");
    this.db
      .prepare(
        "INSERT INTO mobile_devices(id,label,token_hash,created_at) VALUES(?,?,?,?)",
      )
      .run(deviceId, label.trim().slice(0, 80) || "Aparelho Android", this.hash(token).toString("hex"), new Date().toISOString());
    return { deviceId, token };
  }

  isAuthorized(token: string | undefined): boolean {
    if (!token || token.length > 512) return false;
    const digest = this.hash(token).toString("hex");
    return Boolean(
      this.db
        .prepare("SELECT 1 FROM mobile_devices WHERE token_hash=? AND revoked_at IS NULL")
        .get(digest),
    );
  }

  listDevices(): MobileDevice[] {
    return this.db
      .prepare(
        "SELECT id,label,created_at createdAt,revoked_at revokedAt FROM mobile_devices ORDER BY revoked_at IS NOT NULL,created_at DESC",
      )
      .all() as MobileDevice[];
  }

  revoke(deviceId: string): boolean {
    return (
      this.db
        .prepare(
          "UPDATE mobile_devices SET revoked_at=COALESCE(revoked_at,?) WHERE id=?",
        )
        .run(new Date().toISOString(), deviceId).changes > 0
    );
  }

  private hash(value: string): Buffer {
    return createHash("sha256").update(value, "utf8").digest();
  }
}
