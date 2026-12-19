import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { ExternalLink, Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import { BookCover, BookStars } from './BookCover';
import { Markdown } from '@/components/ui/markdown';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { BookItem } from '@/services/reads';

function shelfLabel(shelf: string): string {
  switch (shelf) {
    case 'currently-reading':
      return 'Reading now';
    case 'to-read':
      return 'Up next';
    default:
      return 'Read';
  }
}

function formatReadDate(value?: string | null): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

export function effectiveBookReview(book: BookItem): string {
  return book.review?.trim() || book.goodreads_review?.trim() || '';
}

export interface BookShelfProps {
  books: BookItem[];
  goodreadsProfileUrl?: string;
}

/**
 * Minimalist responsive book grid for the homepage: displays every curated
 * read cleanly with zero horizontal clipping, understated frosted cover badges,
 * and an inline frosted reading-notes dialog on selection.
 */
export function BookShelf({ books, goodreadsProfileUrl }: BookShelfProps) {
  const [selected, setSelected] = useState<BookItem | null>(null);

  if (books.length === 0) return null;

  return (
    <div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 sm:gap-x-5 sm:gap-y-8 md:grid-cols-4">
        {books.map((book) => {
          const isReading = book.shelf === 'currently-reading';

          return (
            <button
              key={book.id}
              type="button"
              onClick={() => setSelected(book)}
              className="group flex flex-col text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-4 focus-visible:ring-offset-background rounded-lg"
            >
              <div className="relative w-full transition-transform duration-300 ease-out group-hover:-translate-y-1.5 group-focus-visible:-translate-y-1.5">
                <BookCover
                  title={book.title}
                  author={book.author}
                  coverUrl={book.cover_url}
                />

                {/* Minimal frosted corner status / favorite indicator */}
                {isReading && (
                  <span className="pointer-events-none absolute left-2 top-2 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/55 px-2 py-0.5 text-[9px] font-medium uppercase tracking-[0.1em] text-emerald-300 backdrop-blur-md">
                    <span className="relative flex h-1.5 w-1.5">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    </span>
                    Reading
                  </span>
                )}

                {!isReading && book.is_favorite && (
                  <span
                    aria-label="Favorite"
                    className="pointer-events-none absolute right-2 top-2 inline-flex h-6 w-6 items-center justify-center rounded-full border border-white/15 bg-black/50 text-amber-300 backdrop-blur-md"
                  >
                    <Star className="h-3 w-3 fill-current" />
                  </span>
                )}
              </div>

              {/* Clean minimalist caption */}
              <div className="mt-2.5 w-full space-y-0.5 px-0.5">
                <p className="line-clamp-1 text-[13px] font-medium leading-snug tracking-tight text-foreground/90 transition-colors group-hover:text-foreground">
                  {book.title}
                </p>
                <div className="flex items-center justify-between gap-2">
                  {book.author ? (
                    <p className="truncate text-[11px] text-muted-foreground/75">
                      {book.author}
                    </p>
                  ) : (
                    <span />
                  )}
                  {book.rating && book.rating >= 1 && (
                    <span
                      aria-label={`${book.rating} out of 5 stars`}
                      className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground/70"
                    >
                      {book.rating}/5
                    </span>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Subtle footer note under grid */}
      {goodreadsProfileUrl && (
        <div className="mt-6 flex justify-end px-1">
          <a
            href={goodreadsProfileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] text-muted-foreground/75 transition-colors hover:text-foreground"
          >
            Synced with Goodreads
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}

      {/* Quick frosted-glass reading notes dialog */}
      <Dialog open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="max-w-lg border-border/70 bg-card/95 backdrop-blur-xl">
          {selected && (
            <>
              <DialogHeader>
                <div className="flex items-start gap-4 text-left">
                  <div className="w-24 shrink-0">
                    <BookCover
                      title={selected.title}
                      author={selected.author}
                      coverUrl={selected.cover_url}
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1.5 pt-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] uppercase tracking-wider text-muted-foreground">
                      <span>{shelfLabel(selected.shelf)}</span>
                      {selected.read_at && (
                        <>
                          <span aria-hidden>·</span>
                          <span>{formatReadDate(selected.read_at)}</span>
                        </>
                      )}
                      {selected.is_favorite && (
                        <>
                          <span aria-hidden>·</span>
                          <span className="inline-flex items-center gap-1 text-amber-500 dark:text-amber-300">
                            <Star className="h-3 w-3 fill-current" />
                            Favorite
                          </span>
                        </>
                      )}
                    </div>
                    <DialogTitle className="text-lg font-semibold leading-snug tracking-tight">
                      {selected.title}
                    </DialogTitle>
                    {selected.author && (
                      <DialogDescription className="text-sm text-muted-foreground">
                        {selected.author}
                      </DialogDescription>
                    )}
                    <BookStars rating={selected.rating} className="pt-0.5 text-sm" />
                  </div>
                </div>
              </DialogHeader>

              <div className="mt-2 max-h-[42vh] overflow-y-auto border-t border-border/50 pt-4">
                {effectiveBookReview(selected) ? (
                  <Markdown className="prose prose-sm dark:prose-invert max-w-none text-foreground/85">
                    {effectiveBookReview(selected)}
                  </Markdown>
                ) : (
                  <p className="text-sm italic text-muted-foreground">
                    No written review yet.
                  </p>
                )}
              </div>

              <div className="mt-2 flex items-center justify-between border-t border-border/50 pt-3 text-xs">
                <Link
                  to="/reads"
                  onClick={() => setSelected(null)}
                  className="font-medium text-foreground/80 transition-colors hover:text-foreground"
                >
                  Browse all reads →
                </Link>
                {selected.goodreads_url && (
                  <a
                    href={selected.goodreads_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(
                      'inline-flex items-center gap-1 text-muted-foreground transition-colors hover:text-foreground',
                    )}
                  >
                    Goodreads
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
