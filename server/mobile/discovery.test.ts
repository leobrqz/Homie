import type { RemoteInfo } from "node:dgram";
import { describe, expect, it } from "vitest";
import {
  createDiscoveryReply,
  createDiscoveryResponse,
  isRfc1918Ipv4,
  isValidDiscoverySource,
  MOBILE_DISCOVERY_MAX_BYTES,
  MOBILE_DISCOVERY_REQUEST_TYPE,
  MOBILE_DISCOVERY_RESPONSE_TYPE,
  parseDiscoveryRequest,
  sanitizeDiscoveryName,
} from "./discovery.js";

const nonce = Buffer.alloc(16, 7).toString("base64url");

function remote(address: string, port = 45000, family: RemoteInfo["family"] = "IPv4"): RemoteInfo {
  return { address, port, family, size: 1 };
}

describe("mobile LAN discovery protocol", () => {
  it("accepts only the exact request with a canonical 16-byte nonce", () => {
    const body = Buffer.from(JSON.stringify({ type: MOBILE_DISCOVERY_REQUEST_TYPE, version: 1, nonce }));
    expect(parseDiscoveryRequest(body)).toEqual({ nonce });
    expect(parseDiscoveryRequest(Buffer.from(JSON.stringify({ type: MOBILE_DISCOVERY_REQUEST_TYPE, version: 1, nonce, extra: true })))).toBeNull();
    expect(parseDiscoveryRequest(Buffer.from(JSON.stringify({ type: MOBILE_DISCOVERY_REQUEST_TYPE, version: 2, nonce })))).toBeNull();
    expect(parseDiscoveryRequest(Buffer.from(JSON.stringify({ type: MOBILE_DISCOVERY_REQUEST_TYPE, version: 1, nonce: `${nonce}=` })))).toBeNull();
    expect(parseDiscoveryRequest(Buffer.from("{"))).toBeNull();
    expect(parseDiscoveryRequest(Buffer.alloc(MOBILE_DISCOVERY_MAX_BYTES + 1))).toBeNull();
  });

  it("reflects the nonce in a bounded response containing only discovery fields", () => {
    const response = createDiscoveryReply(
      Buffer.from(JSON.stringify({ type: MOBILE_DISCOVERY_REQUEST_TYPE, version: 1, nonce })),
      "192.168.1.20",
      "  Family <Home>\n",
    );
    expect(response).not.toBeNull();
    expect(response!.byteLength).toBeLessThanOrEqual(MOBILE_DISCOVERY_MAX_BYTES);
    expect(JSON.parse(response!.toString("utf8"))).toEqual({
      type: MOBILE_DISCOVERY_RESPONSE_TYPE,
      version: 1,
      nonce,
      address: "192.168.1.20",
      port: 3032,
      name: "Family Home",
    });
    expect(sanitizeDiscoveryName("x".repeat(100))).toHaveLength(64);
    expect(createDiscoveryResponse(nonce, "192.168.1.20", "家".repeat(64))!.byteLength).toBeLessThanOrEqual(MOBILE_DISCOVERY_MAX_BYTES);
    expect(createDiscoveryResponse(nonce, "100.100.1.1", "home")).toBeNull();
  });

  it("recognizes RFC1918 only and validates unicast source address and port", () => {
    expect(isRfc1918Ipv4("10.0.0.1")).toBe(true);
    expect(isRfc1918Ipv4("172.31.255.255")).toBe(true);
    expect(isRfc1918Ipv4("192.168.1.1")).toBe(true);
    expect(isRfc1918Ipv4("100.100.1.1")).toBe(false);
    expect(isRfc1918Ipv4("8.8.8.8")).toBe(false);
    expect(isValidDiscoverySource(remote("192.168.1.9"))).toBe(true);
    expect(isValidDiscoverySource(remote("100.100.1.9"))).toBe(false);
    expect(isValidDiscoverySource(remote("192.168.1.9", 0))).toBe(false);
    expect(isValidDiscoverySource(remote("192.168.1.9", 65536))).toBe(false);
    expect(isValidDiscoverySource(remote("192.168.1.9", 45000, "IPv6"))).toBe(false);
  });
});
