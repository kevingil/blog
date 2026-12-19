import { Stats } from "@/client";

import { VITE_API_BASE_URL } from "./constants";
import { currentSession } from "./auth/session";
import { generatedData } from "./generatedClient";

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

export interface CountPoint {
  at: string;
  opens: number;
  readers: number;
}

export interface PageRank {
  label: string;
  path: string;
  opens: number;
  readers: number;
}

export interface ArticleRank {
  id: string;
  slug: string;
  title: string;
  views: number;
  views_today: number;
  first_party: number;
  google_analytics: number;
}

export interface PlaceRank {
  place: string;
  latitude: number;
  longitude: number;
  opens: number;
  readers: number;
  live: boolean;
}

export interface NamedCount {
  name: string;
  opens: number;
}

export interface DashboardSummary {
  active: number;
  opens_today: number;
  opens_yesterday: number;
  readers_today: number;
  readers_yesterday: number;
  new_today: number;
  new_yesterday: number;
  returning_today: number;
  views_today: number;
  views_yesterday: number;
  views_site: number;
  views_analytics: number;
  readers: number;
}

export interface DashboardStats {
  summary: DashboardSummary;
  hours: CountPoint[];
  days: CountPoint[];
  pages: PageRank[];
  articles: ArticleRank[];
  places: PlaceRank[];
  sources: NamedCount[];
  screens: NamedCount[];
  activity: ReaderActivity[];
}

export function getDashboard(): Promise<DashboardStats> {
  return authed<DashboardStats>("/stats/dashboard");
}

export function getPopularStats(limit = 12): Promise<PopularStats> {
  return authed<PopularStats>(`/stats/popular?limit=${limit}`);
}

export function getArticleViewCounts(): Promise<ArticleViewCount[]> {
  return authed<ArticleViewCount[]>("/stats/views");
}

export type VisitorSort = "visits" | "days" | "first_seen" | "last_seen";
export type VisitorOrder = "asc" | "desc";

export interface VisitorSummary {
  id: string;
  first_seen: string;
  last_seen: string;
  last_path: string | null;
  latitude: number | null;
  longitude: number | null;
  place: string | null;
  visits: number;
  days: number;
}

export interface VisitorList {
  visitors: VisitorSummary[];
  total: number;
  page: number;
  limit: number;
}

export interface VisitorEvent {
  id: number;
  seen_at: string;
  path: string;
  latitude: number | null;
  longitude: number | null;
  place: string | null;
  title: string | null;
  referrer: string | null;
  screen: string | null;
  article_id: string | null;
  article_slug: string | null;
}

export interface VisitorProfile {
  visitor: VisitorSummary;
  events: VisitorEvent[];
}

export function listVisitors(params: {
  page: number;
  limit: number;
  sort: VisitorSort;
  order: VisitorOrder;
  q?: string;
  date?: string;
}): Promise<VisitorList> {
  return generatedData<VisitorList>(
    Stats.listVisitors({
      query: {
        page: params.page,
        limit: params.limit,
        sort: params.sort,
        order: params.order,
        ...(params.q ? { q: params.q } : {}),
        ...(params.date ? { date: params.date } : {}),
      },
    }),
  );
}

export function getVisitor(visitorId: string): Promise<VisitorProfile> {
  return generatedData<VisitorProfile>(
    Stats.getVisitor({
      path: { visitor_id: visitorId },
    }),
  );
}
