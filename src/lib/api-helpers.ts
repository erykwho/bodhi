import { NextResponse } from "next/server";

/**
 * Safely parses a JSON request body, returning null on SyntaxError or empty
 * bodies so Zod validation returns HTTP 400 instead of an unhandled 500.
 */
export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

/**
 * Returns a JSON response with `Cache-Control: private, no-store` so
 * tenant-scoped API payloads are never cached by shared proxies or browsers.
 */
export function privateJson<T>(data: T, init?: ResponseInit): NextResponse<T> {
  const headers = new Headers(init?.headers);
  headers.set("Cache-Control", "private, no-store");
  return NextResponse.json(data, { ...init, headers });
}
