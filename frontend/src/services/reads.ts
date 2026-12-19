import { Reads } from '@/client';
import { generatedData } from '@/services/generatedClient';

export type BookShelfStatus = 'currently-reading' | 'read' | 'to-read';

export type BookItem = {
  id: string;
  goodreads_book_id?: string | null;
  title: string;
  author: string;
  isbn?: string | null;
  cover_url: string;
  goodreads_url: string;
  shelf: string;
  rating?: number | null;
  read_at?: string | null;
  goodreads_review: string;
  review: string;
  is_favorite: boolean;
  is_bookmarked: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type BookListResponse = {
  books: BookItem[];
  total: number;
  page: number;
  per_page: number;
  total_pages: number;
  goodreads_profile_url: string;
  goodreads_last_synced_at?: string | null;
};

export type GoodreadsSyncResponse = {
  synced: number;
  created: number;
  updated: number;
  goodreads_profile_url: string;
  goodreads_last_synced_at?: string | null;
};

export type ReadsSettingsResponse = {
  goodreads_profile_url: string;
  goodreads_last_synced_at?: string | null;
};

export async function listPublicReads(params?: {
  shelf?: string;
  favorite?: boolean;
  bookmarked?: boolean;
  page?: number;
  perPage?: number;
}): Promise<BookListResponse> {
  return generatedData<BookListResponse>(
    Reads.listPublicReads({
      query: {
        shelf: params?.shelf,
        favorite: params?.favorite,
        bookmarked: params?.bookmarked,
        page: params?.page,
        perPage: params?.perPage,
      },
    }),
  );
}

export async function listDashboardReads(params?: {
  shelf?: string;
  favorite?: boolean;
  bookmarked?: boolean;
  page?: number;
  perPage?: number;
}): Promise<BookListResponse> {
  return generatedData<BookListResponse>(
    Reads.listDashboardReads({
      query: {
        shelf: params?.shelf,
        favorite: params?.favorite,
        bookmarked: params?.bookmarked,
        page: params?.page,
        perPage: params?.perPage,
      },
    }),
  );
}

export async function createRead(payload: {
  title: string;
  author?: string;
  isbn?: string | null;
  cover_url?: string;
  goodreads_url?: string;
  shelf?: string;
  rating?: number | null;
  read_at?: string | null;
  review?: string;
  is_favorite?: boolean;
  is_bookmarked?: boolean;
  sort_order?: number;
}): Promise<BookItem> {
  return generatedData<BookItem>(
    Reads.createRead({
      body: payload,
    }),
  );
}

export async function updateRead(
  id: string,
  payload: {
    title?: string;
    author?: string;
    isbn?: string | null;
    cover_url?: string;
    goodreads_url?: string;
    shelf?: string;
    rating?: number | null;
    clear_rating?: boolean;
    read_at?: string | null;
    review?: string;
    is_favorite?: boolean;
    is_bookmarked?: boolean;
    sort_order?: number;
  },
): Promise<BookItem> {
  return generatedData<BookItem>(
    Reads.updateRead({
      path: { id },
      body: payload,
    }),
  );
}

export async function deleteRead(id: string): Promise<{ deleted: boolean }> {
  return generatedData<{ deleted: boolean }>(
    Reads.deleteRead({
      path: { id },
    }),
  );
}

export async function updateReadsSettings(goodreads_profile_url: string): Promise<ReadsSettingsResponse> {
  return generatedData<ReadsSettingsResponse>(
    Reads.updateReadsSettings({
      body: { goodreads_profile_url },
    }),
  );
}

export async function syncGoodreads(goodreads_profile_url?: string): Promise<GoodreadsSyncResponse> {
  return generatedData<GoodreadsSyncResponse>(
    Reads.syncGoodreads({
      body: goodreads_profile_url ? { goodreads_profile_url } : {},
    }),
  );
}
