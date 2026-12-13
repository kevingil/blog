import { VITE_API_BASE_URL } from "@/services/constants";
import { currentSession } from "@/services/auth/session";
import { isUuid, visitorId } from "./sealed-id";

const STAFF_KEY = "staff_browser";

let lastRecordedPath: string | undefined;
let staffMarked = false;

/** True once this browser has carried a signed-in session. */
export function isStaffBrowser(): boolean {
  try {
    return currentSession() !== null || localStorage.getItem(STAFF_KEY) === "1";
  } catch {
    return false;
  }
}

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
  const session = currentSession();
  if (session) {
    // Signed-in visits are never counted. Tell the API once so it drops this
    // browser from every count, past and future.
    if (!staffMarked) {
      staffMarked = true;
      try {
        localStorage.setItem(STAFF_KEY, "1");
      } catch {
        // Private mode can refuse storage; the API still knows.
      }
      void send(pagePath, session.token);
    }
    return;
  }
  if (!shouldRecord(pagePath) || pagePath === lastRecordedPath) return;
  lastRecordedPath = pagePath;
  void send(pagePath);
}

function referrerHost(): string {
  try {
    if (!document.referrer) return "";
    const host = new URL(document.referrer).host;
    return host === window.location.host ? "" : host;
  } catch {
    return "";
  }
}

function screenClass(): "small" | "medium" | "wide" {
  const width = window.innerWidth;
  if (width < 720) return "small";
  if (width < 1100) return "medium";
  return "wide";
}

function timeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

async function send(pagePath: string, token?: string): Promise<void> {
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    await fetch(`${VITE_API_BASE_URL}/metadata`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        visitor_id: await visitorId(),
        path: pagePath,
        zone: timeZone(),
        referrer: referrerHost(),
        screen: screenClass(),
      }),
      keepalive: true,
    });
  } catch {
    // A missed count is preferable to a broken navigation.
  }
}
