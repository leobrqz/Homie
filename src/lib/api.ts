export interface ApiError extends Error {
  code?: string;
  fields?: Record<string, string>;
}

const ACTIVE_MEMBER_KEY = "ourhome.activeMemberId";

export function getActiveMemberId(): string | null {
  return typeof localStorage === "undefined"
    ? null
    : localStorage.getItem(ACTIVE_MEMBER_KEY);
}

export function setActiveMemberId(memberId: string): void {
  if (typeof localStorage !== "undefined")
    localStorage.setItem(ACTIVE_MEMBER_KEY, memberId);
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
  if (
    options.body !== undefined &&
    !isFormData &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }
  const requestBody: BodyInit | undefined =
    options.body === undefined
      ? undefined
      : isFormData
        ? (options.body as FormData)
        : JSON.stringify(options.body);
  const response = await fetch(path.startsWith("/api") ? path : `/api${path}`, {
    method: options.method ?? (options.body === undefined ? "GET" : "POST"),
    credentials: "same-origin",
    headers,
    body: requestBody,
  });
  const payload: unknown =
    response.status === 204
      ? undefined
      : await response.json().catch(() => undefined);
  if (!response.ok) {
    const errorPayload = payload as
      | {
          error?: {
            code?: string;
            message?: string;
            fields?: Record<string, string>;
          };
        }
      | undefined;
    const error = new Error(
      errorPayload?.error?.message ??
        "Não foi possível concluir. Tente novamente.",
    ) as ApiError;
    error.code = errorPayload?.error?.code;
    error.fields = errorPayload?.error?.fields;
    throw error;
  }
  return payload as T;
}
