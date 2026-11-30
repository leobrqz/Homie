import { Capacitor, registerPlugin } from "@capacitor/core";

export interface ApiError extends Error {
  code?: string;
  fields?: Record<string, string>;
}

type NativeResponse = {
  status: number;
  contentType: string;
  body?: string;
  bodyBase64?: string;
};

export type MobilePairingPayload = {
  version: 1;
  baseUrl: string;
  code: string;
  certificateSha256: string;
  suggestedDeviceLabel: string;
  expiresAt: string;
};

export type MobileConnectionState = {
  paired: boolean;
  online: boolean;
  authorized: boolean;
};

export type MobileDiscoveryCandidate = {
  address: string;
  port: 3032;
  name: string;
};

export type MobileDiscoveryResult = {
  hosts: MobileDiscoveryCandidate[];
};

type NativeOurHomeApi = {
  pair(options: { payload: MobilePairingPayload; deviceLabel: string }): Promise<{ deviceId: string; pairedAt: string }>;
  request(options: {
    path: string;
    method: string;
    headers: Record<string, string>;
    body?: string;
    bodyBase64?: string;
    contentType: string;
    responseBase64?: boolean;
  }): Promise<NativeResponse>;
  connectionStatus(): Promise<MobileConnectionState>;
  discoverComputers(): Promise<MobileDiscoveryResult>;
  cancelDiscovery(): Promise<void>;
  disconnect(): Promise<void>;
};

const nativeApi = registerPlugin<NativeOurHomeApi>("OurHomeApi");
const ACTIVE_MEMBER_KEY = "ourhome.activeMemberId";

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

export function getActiveMemberId(): string | null {
  return typeof localStorage === "undefined"
    ? null
    : localStorage.getItem(ACTIVE_MEMBER_KEY);
}

export function setActiveMemberId(memberId: string): void {
  if (typeof localStorage !== "undefined")
    localStorage.setItem(ACTIVE_MEMBER_KEY, memberId);
}

export async function mobileConnectionStatus(): Promise<MobileConnectionState> {
  return nativeApi.connectionStatus();
}

export async function discoverMobileComputers(): Promise<MobileDiscoveryCandidate[]> {
  const result = await nativeApi.discoverComputers();
  return result.hosts;
}

export async function cancelMobileDiscovery(): Promise<void> {
  await nativeApi.cancelDiscovery();
}

export async function pairMobileDevice(
  payload: MobilePairingPayload,
  deviceLabel: string,
): Promise<void> {
  await nativeApi.pair({ payload, deviceLabel });
}

export async function disconnectMobileDevice(): Promise<void> {
  await nativeApi.disconnect();
  if (typeof localStorage !== "undefined") localStorage.removeItem(ACTIVE_MEMBER_KEY);
}

function apiError(payload: unknown, fallback: string): ApiError {
  const errorPayload = payload as
    | { error?: { code?: string; message?: string; fields?: Record<string, string> } }
    | undefined;
  const error = new Error(errorPayload?.error?.message ?? fallback) as ApiError;
  error.code = errorPayload?.error?.code;
  error.fields = errorPayload?.error?.fields;
  return error;
}

function parseJson(value: string | undefined): unknown {
  if (!value) return undefined;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
  }
  return btoa(binary);
}

function quoteMultipart(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/[\r\n]/g, " ");
}

async function serializeFormData(form: FormData): Promise<{ bodyBase64: string; contentType: string }> {
  const boundary = `----OurHome${crypto.randomUUID().replaceAll("-", "")}`;
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  for (const [name, value] of form.entries()) {
    if (typeof value === "string") {
      chunks.push(encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${quoteMultipart(name)}"\r\n\r\n${value}\r\n`));
    } else {
      const fileName = quoteMultipart(value.name || "arquivo");
      const mimeType = value.type || "application/octet-stream";
      chunks.push(encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${quoteMultipart(name)}"; filename="${fileName}"\r\nContent-Type: ${mimeType}\r\n\r\n`));
      chunks.push(new Uint8Array(await value.arrayBuffer()));
      chunks.push(encoder.encode("\r\n"));
    }
  }
  chunks.push(encoder.encode(`--${boundary}--\r\n`));
  const size = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.length;
  }
  return { bodyBase64: bytesToBase64(body), contentType: `multipart/form-data; boundary=${boundary}` };
}

async function nativeRequest(
  path: string,
  options: { method: string; headers: Headers; body?: unknown; responseBase64?: boolean },
): Promise<NativeResponse> {
  const headers = Object.fromEntries(options.headers.entries());
  let body: string | undefined;
  let bodyBase64: string | undefined;
  let contentType = headers["content-type"] ?? "application/json; charset=utf-8";
  if (options.body instanceof FormData) {
    const multipart = await serializeFormData(options.body);
    bodyBase64 = multipart.bodyBase64;
    contentType = multipart.contentType;
  } else if (options.body !== undefined) {
    body = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
  }
  delete headers["content-type"];
  return nativeApi.request({
    path,
    method: options.method,
    headers,
    body,
    bodyBase64,
    contentType,
    responseBase64: options.responseBase64,
  });
}

export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; headers?: HeadersInit } = {},
): Promise<T> {
  const isFormData =
    typeof FormData !== "undefined" && options.body instanceof FormData;
  const headers = new Headers(options.headers);
  const memberId = getActiveMemberId();
  if (memberId) headers.set("X-OurHome-Member-Id", memberId);
  if (options.body !== undefined && !isFormData && !headers.has("Content-Type"))
    headers.set("Content-Type", "application/json");
  const method = options.method ?? (options.body === undefined ? "GET" : "POST");
  const apiPath = path.startsWith("/api") ? path : `/api${path}`;
  if (isNativeApp()) {
    const response = await nativeRequest(apiPath, { method, headers, body: options.body });
    const payload = response.status === 204 ? undefined : parseJson(response.body);
    if (response.status < 200 || response.status >= 300)
      throw apiError(payload, "Não foi possível concluir. Tente novamente.");
    return payload as T;
  }
  const requestBody: BodyInit | undefined =
    options.body === undefined
      ? undefined
      : isFormData
        ? (options.body as FormData)
        : JSON.stringify(options.body);
  const response = await fetch(apiPath, {
    method,
    credentials: "same-origin",
    headers,
    body: requestBody,
  });
  const payload: unknown = response.status === 204 ? undefined : await response.json().catch(() => undefined);
  if (!response.ok)
    throw apiError(payload, "Não foi possível concluir. Tente novamente.");
  return payload as T;
}

export async function apiBinary(path: string): Promise<Blob> {
  const apiPath = path.startsWith("/api") ? path : `/api${path}`;
  if (isNativeApp()) {
    const headers: Record<string, string> = {};
    const memberId = getActiveMemberId();
    if (memberId) headers["X-OurHome-Member-Id"] = memberId;
    const response = await nativeRequest(apiPath, { method: "GET", headers: new Headers(headers), responseBase64: true });
    if (response.status < 200 || response.status >= 300)
      throw apiError(parseJson(response.body), "Não foi possível baixar o arquivo.");
    const binary = atob(response.bodyBase64 ?? "");
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return new Blob([bytes], { type: response.contentType || "application/octet-stream" });
  }
  const response = await fetch(apiPath, { credentials: "same-origin" });
  if (!response.ok) throw new Error("Não foi possível baixar o arquivo.");
  return response.blob();
}
