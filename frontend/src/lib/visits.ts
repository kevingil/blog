import { VITE_API_BASE_URL } from "@/services/constants";

const VISITOR_KEY = "blog-visitor-id";

let lastRecordedPath: string | undefined;

export function visitorId(): string {
  try {
    const existing = localStorage.getItem(VISITOR_KEY);
    if (existing) return existing;
    const created = crypto.randomUUID();
    localStorage.setItem(VISITOR_KEY, created);
    return created;
  } catch {
    return crypto.randomUUID();
  }
}

export function recordVisit(pagePath: string): void {
  if (pagePath === lastRecordedPath) return;
  if (pagePath.startsWith("/dashboard") || pagePath.startsWith("/login")) return;
  lastRecordedPath = pagePath;
  const body = JSON.stringify({ visitor_id: visitorId(), path: pagePath });
  void fetch(`${VITE_API_BASE_URL}/visits`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => undefined);
}
