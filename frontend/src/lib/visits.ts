import { VITE_API_BASE_URL } from "@/services/constants";
import { isUuid, visitorId } from "./sealed-id";

let lastRecordedPath: string | undefined;

export function articleKey(pagePath: string): string | undefined {
  const path = pagePath.split(/[?#]/, 1)[0] ?? pagePath;
  const parts = path.split("/").filter(Boolean);
  if (parts[0] !== "blog" || parts.length !== 2 || parts[1] === "new") return undefined;
  return parts[1];
}

export function shouldRecord(pagePath: string): boolean {
  if (pagePath.startsWith("/dashboard") || pagePath.startsWith("/login")) return false;
  const key = articleKey(pagePath);
  return !key || isUuid(key);
}

export function recordVisit(pagePath: string): void {
  if (!shouldRecord(pagePath) || pagePath === lastRecordedPath) return;
  lastRecordedPath = pagePath;
  void send(pagePath);
}

function timeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

async function send(pagePath: string): Promise<void> {
  try {
    await fetch(`${VITE_API_BASE_URL}/echo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        visitor_id: await visitorId(),
        path: pagePath,
        zone: timeZone(),
      }),
      keepalive: true,
    });
  } catch {
    // A missed count is preferable to a broken navigation.
  }
}
