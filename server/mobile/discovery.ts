import { createSocket, type RemoteInfo, type Socket } from "node:dgram";
import { hostname } from "node:os";

export const MOBILE_DISCOVERY_PORT = 3033;
export const MOBILE_DISCOVERY_MAX_BYTES = 256;
export const MOBILE_DISCOVERY_REQUEST_TYPE = "ourhome-mobile-discover";
export const MOBILE_DISCOVERY_RESPONSE_TYPE = "ourhome-mobile-host";

const noncePattern = /^[A-Za-z0-9_-]{22}$/;

export function isRfc1918Ipv4(address: string): boolean {
  if (!/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(address)) return false;
  const parts = address.split(".").map(Number);
  if (parts.some((value) => value > 255)) return false;
  const [first, second] = parts;
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
}

function isValidNonce(value: unknown): value is string {
  if (typeof value !== "string" || !noncePattern.test(value)) return false;
  try {
    const decoded = Buffer.from(value, "base64url");
    return decoded.length === 16 && decoded.toString("base64url") === value;
  } catch {
    return false;
  }
}

/** Accept only the exact discovery request shape and its canonical 16-byte nonce. */
export function parseDiscoveryRequest(payload: Uint8Array): { nonce: string } | null {
  if (payload.byteLength > MOBILE_DISCOVERY_MAX_BYTES) return null;
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(payload).toString("utf8"));
  } catch {
    return null;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const request = value as Record<string, unknown>;
  if (Object.keys(request).length !== 3 ||
    request.type !== MOBILE_DISCOVERY_REQUEST_TYPE || request.version !== 1 || !isValidNonce(request.nonce)) return null;
  return { nonce: request.nonce };
}

export function sanitizeDiscoveryName(value: string): string {
  const sanitized = Array.from(value.normalize("NFKC").replace(/[^\p{L}\p{N} ._-]/gu, "").trim())
    .slice(0, 64).join("").trim();
  return sanitized || "OurHome";
}

export function createDiscoveryResponse(nonce: string, address: string, name = hostname()): Buffer | null {
  if (!isValidNonce(nonce) || !isRfc1918Ipv4(address)) return null;
  const nameCharacters = Array.from(sanitizeDiscoveryName(name));
  while (nameCharacters.length > 0) {
    const response = Buffer.from(JSON.stringify({
      type: MOBILE_DISCOVERY_RESPONSE_TYPE,
      version: 1,
      nonce,
      address,
      port: 3032,
      name: nameCharacters.join(""),
    }), "utf8");
    if (response.byteLength <= MOBILE_DISCOVERY_MAX_BYTES) return response;
    nameCharacters.pop();
  }
  const fallback = Buffer.from(JSON.stringify({
    type: MOBILE_DISCOVERY_RESPONSE_TYPE,
    version: 1,
    nonce,
    address,
    port: 3032,
    name: "OurHome",
  }), "utf8");
  return fallback.byteLength <= MOBILE_DISCOVERY_MAX_BYTES ? fallback : null;
}

export function createDiscoveryReply(payload: Uint8Array, address: string, name = hostname()): Buffer | null {
  const request = parseDiscoveryRequest(payload);
  return request ? createDiscoveryResponse(request.nonce, address, name) : null;
}

export type MobileDiscoveryServer = {
  start(): Promise<void>;
  close(): Promise<void>;
};

export type MobileDiscoveryServerFactory = (options: { address: string; name?: string }) => MobileDiscoveryServer;

export function isValidDiscoverySource(info: RemoteInfo): boolean {
  return info.family === "IPv4" && Number.isInteger(info.port) && info.port >= 1 && info.port <= 65535 &&
    isRfc1918Ipv4(info.address);
}

export function createMobileDiscoveryServer(options: { address: string; name?: string }): MobileDiscoveryServer {
  if (!isRfc1918Ipv4(options.address)) throw new Error("Discovery requires a selected RFC1918 IPv4 address.");
  const socket: Socket = createSocket("udp4");
  let started = false;
  let closed = false;

  socket.on("error", () => undefined);
  socket.on("message", (message, remote) => {
    if (closed || !isValidDiscoverySource(remote)) return;
    const reply = createDiscoveryReply(message, options.address, options.name ?? hostname());
    if (!reply) return;
    socket.send(reply, remote.port, remote.address, () => undefined);
  });

  return {
    start: () => new Promise<void>((resolve, reject) => {
      if (closed) return reject(new Error("Discovery server is closed."));
      if (started) return resolve();
      let onError: (error: Error) => void = () => undefined;
      let onListening = () => undefined;
      onError = (error: Error) => {
        socket.off("listening", onListening);
        reject(error);
      };
      onListening = () => {
        socket.off("error", onError);
        started = true;
        resolve();
      };
      socket.once("error", onError);
      socket.once("listening", onListening);
      try {
        socket.bind(MOBILE_DISCOVERY_PORT, options.address);
      } catch (error) {
        socket.off("error", onError);
        socket.off("listening", onListening);
        reject(error);
      }
    }),
    close: () => new Promise<void>((resolve) => {
      if (closed) return resolve();
      closed = true;
      if (!started) {
        socket.close(() => resolve());
        return;
      }
      socket.close(() => resolve());
    }),
  };
}
