import createClient from "openapi-fetch";
import type { paths } from "./generated/sevdesk-api.js";

/** Upstream request timeout in ms (override with SEVDESK_TIMEOUT_MS). */
const TIMEOUT_MS = Number(process.env.SEVDESK_TIMEOUT_MS) || 30_000;
/** sevdesk API base URL (only change for tests/mocks). */
export const SEVDESK_BASE_URL = (process.env.SEVDESK_BASE_URL || "https://my.sevdesk.de/api/v1").replace(/\/+$/, "");

export function createSevdeskClient(apiToken: string) {
  return createClient<paths>({
    baseUrl: SEVDESK_BASE_URL,
    headers: {
      Authorization: apiToken,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    // Resolve globalThis.fetch lazily so tests can intercept it; abort hanging requests.
    fetch: (request: Request) => globalThis.fetch(request, { signal: AbortSignal.timeout(TIMEOUT_MS) }),
  });
}

export type SevdeskClient = ReturnType<typeof createSevdeskClient>;
