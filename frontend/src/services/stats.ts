import { VITE_API_BASE_URL } from "./constants";
import { currentSession } from "./auth/session";

export interface PopularArticle {
  id: string;
  slug: string;
  title: string;
  views: number;
  first_party: number;
  google_analytics: number;
}

export interface ReaderPlace {
  latitude: number;
  longitude: number;
  place: string;
  visitors: number;
  last_seen: string;
  live: boolean;
}

export interface ReaderActivity {
  seen_at: string;
  path: string;
  latitude: number | null;
  longitude: number | null;
  place: string | null;
  title: string | null;
  live: boolean;
}

export interface PopularStats {
  visitors: number;
  views: number;
  active: number;
  opened_today: number;
  articles: PopularArticle[];
  places: ReaderPlace[];
  activity: ReaderActivity[];
}

export interface ArticleViewCount {
  article_id: string;
  views: number;
}

async function authed<T>(path: string): Promise<T> {
  const token = currentSession()?.token;
  const response = await fetch(`${VITE_API_BASE_URL}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) {
    throw new Error(`Request failed (${response.status})`);
  }
  const payload = (await response.json()) as { data: T };
  return payload.data;
}

export function getPopularStats(limit = 12): Promise<PopularStats> {
  return authed<PopularStats>(`/stats/popular?limit=${limit}`);
}

export function getArticleViewCounts(): Promise<ArticleViewCount[]> {
  return authed<ArticleViewCount[]>("/stats/views");
}
