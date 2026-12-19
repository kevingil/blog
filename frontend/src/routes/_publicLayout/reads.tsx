import { useMemo, useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, ExternalLink, Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import { glassCardClass } from '@/components/blog/ArticleRow';
import { listPublicReads, type BookItem } from '@/services/reads';
import { BookCover, BookStars } from '@/components/reads/BookCover';
import { effectiveBookReview } from '@/components/reads/BookShelf';
import { Markdown } from '@/components/ui/markdown';

export const Route = createFileRoute('/_publicLayout/reads')({
  component: ReadsPage,
});

type FilterTab = 'all' | 'favorites' | 'currently-reading' | 'read';

function formatReadDate(value?: string | null): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

function ReadsPage() {
  const [filter, setFilter] = useState<FilterTab>('all');

  const { data, isLoading } = useQuery({
    queryKey: ['public-reads'],
    queryFn: () => listPublicReads({ perPage: 200 }),
    staleTime: 10_000,
  });

  const books = data?.books ?? [];
  const goodreadsUrl = data?.goodreads_profile_url?.trim() || '';

  const currentlyReading = useMemo(
    () => books.filter((b) => b.shelf === 'currently-reading'),
    [books],
  );

  const filtered = useMemo(() => {
    switch (filter) {
      case 'favorites':
        return books.filter((b) => b.is_favorite);
      case 'currently-reading':
        return books.filter((b) => b.shelf === 'currently-reading');
      case 'read':
        return books.filter((b) => b.shelf === 'read');
      default:
        return books;
    }
  }, [books, filter]);

  const counts = useMemo(
    () => ({
      all: books.length,
      favorites: books.filter((b) => b.is_favorite).length,
      'currently-reading': currentlyReading.length,
      read: books.filter((b) => b.shelf === 'read').length,
    }),
    [books, currentlyReading.length],
  );

  const tabs: { id: FilterTab; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'favorites', label: 'Favorites' },
    { id: 'currently-reading', label: 'Reading' },
    { id: 'read', label: 'Finished' },
  ];

  return (
    <div className="py-8">
      <div className={cn('mx-auto max-w-4xl p-5 sm:p-8', glassCardClass)}>
        {/* Header */}
        <div className="flex flex-col gap-3 border-b border-border/50 pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Reads</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Books I&apos;ve been reading, revisiting, and writing notes on.
            </p>
          </div>
          {goodreadsUrl && (
            <a
              href={goodreadsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-fit items-center gap-1.5 rounded-lg border border-border/70 bg-background/40 px-3 py-1.5 text-xs font-medium text-foreground/80 transition-colors hover:border-foreground/30 hover:text-foreground"
            >
              Goodreads Profile
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>

        {/* Filter tabs */}
        <div className="mt-5 flex flex-wrap items-center gap-2">
          {tabs.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors',
                  active
                    ? 'bg-foreground text-background'
                    : 'border border-border/60 text-muted-foreground hover:border-foreground/30 hover:text-foreground',
                )}
              >
                {tab.label}
                <span className={cn('tabular-nums text-[10px]', active ? 'opacity-75' : 'opacity-60')}>
                  {counts[tab.id]}
                </span>
              </button>
            );
          })}
        </div>

        {/* List */}
        {isLoading ? (
          <div className="mt-8 space-y-6">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex animate-pulse gap-5 border-b border-border/40 pb-6">
                <div className="aspect-[2/3] w-20 shrink-0 rounded bg-muted/50 sm:w-24" />
                <div className="flex-1 space-y-2.5 pt-1">
                  <div className="h-5 w-1/2 rounded bg-muted/60" />
                  <div className="h-3.5 w-1/4 rounded bg-muted/40" />
                  <div className="h-14 w-full rounded bg-muted/30" />
                </div>
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-16 text-center text-sm text-muted-foreground">
            <BookOpen className="mx-auto mb-3 h-7 w-7 opacity-40" />
            <p>No books on this shelf yet.</p>
          </div>
        ) : (
          <div className="mt-6 divide-y divide-border/50">
            {filtered.map((book) => (
              <ReadReviewRow key={book.id} book={book} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ReadReviewRow({ book }: { book: BookItem }) {
  const reviewText = effectiveBookReview(book);
  const isReading = book.shelf === 'currently-reading';

  return (
    <article className="group flex flex-col gap-5 py-7 first:pt-2 last:pb-0 sm:flex-row sm:items-start">
      <div className="w-24 shrink-0 sm:w-28">
        <BookCover
          title={book.title}
          author={book.author}
          coverUrl={book.cover_url}
        />
      </div>

      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-[11px] uppercase tracking-wider text-muted-foreground">
          {isReading ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-500 dark:text-emerald-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Currently reading
            </span>
          ) : book.read_at ? (
            <span>Read {formatReadDate(book.read_at)}</span>
          ) : (
            <span>{book.shelf === 'to-read' ? 'Up next' : 'Read'}</span>
          )}
          {book.is_favorite && (
            <>
              <span aria-hidden>·</span>
              <span className="inline-flex items-center gap-1 font-medium text-amber-500 dark:text-amber-300">
                <Star className="h-3 w-3 fill-current" />
                Favorite
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="font-wordmark text-xl font-medium tracking-tight text-foreground">
              {book.title}
            </h2>
            {book.author && (
              <p className="text-sm text-muted-foreground">{book.author}</p>
            )}
          </div>
          <BookStars rating={book.rating} className="text-sm" />
        </div>

        {reviewText ? (
          <div className="pt-1">
            <Markdown className="prose prose-sm dark:prose-invert max-w-none text-foreground/85 leading-relaxed">
              {reviewText}
            </Markdown>
          </div>
        ) : null}

        {book.goodreads_url && (
          <div className="pt-1">
            <a
              href={book.goodreads_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              View on Goodreads
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        )}
      </div>
    </article>
  );
}
