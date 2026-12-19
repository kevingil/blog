import { useEffect, useMemo, useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { Bookmark, ExternalLink, Plus, RefreshCw, Search, Star, Trash2 } from 'lucide-react';
import { useAdminDashboard } from '@/services/dashboard/dashboard';
import { useToast } from '@/hooks/use-toast';
import {
  createRead,
  deleteRead,
  listDashboardReads,
  syncGoodreads,
  updateRead,
  updateReadsSettings,
  type BookItem,
} from '@/services/reads';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { BookCover, BookStars } from '@/components/reads/BookCover';
import { cn } from '@/lib/utils';

export const Route = createFileRoute('/dashboard/reads')({
  component: DashboardReadsPage,
});

type DashboardTab = 'all' | 'featured' | 'favorites' | 'reviewed';

function hasAnyReview(book: BookItem): boolean {
  return Boolean(book.review?.trim() || book.goodreads_review?.trim());
}

function compactGoodreadsUrl(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
}

function formatRelativeSync(iso?: string | null): string {
  if (!iso) return 'not synced yet';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return 'recently synced';
  const diffSec = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (diffSec < 60) return 'synced just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `synced ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `synced ${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `synced ${diffDays}d ago`;
  return `synced ${new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
}

function bookStatusLabel(book: BookItem): { text: string; highlight: boolean } {
  const parts: string[] = [];
  if (book.is_bookmarked) parts.push('Featured');
  if (book.shelf === 'currently-reading') parts.push('Reading');
  if (book.is_favorite) parts.push('Favorite');
  if (hasAnyReview(book) && parts.length < 2) parts.push('Review');
  if (parts.length === 0) return { text: 'On shelf', highlight: false };
  return { text: parts.slice(0, 2).join(' · '), highlight: book.is_bookmarked };
}

function DashboardReadsPage() {
  const { setPageTitle } = useAdminDashboard();
  const { toast } = useToast();

  useEffect(() => {
    setPageTitle('Reads');
  }, [setPageTitle]);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['dashboard-reads'],
    queryFn: () => listDashboardReads({ perPage: 200 }),
  });

  const [goodreadsUrl, setGoodreadsUrl] = useState('');
  const [urlInitialized, setUrlInitialized] = useState(false);
  const [editingLink, setEditingLink] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [savingUrl, setSavingUrl] = useState(false);
  const [activeTab, setActiveTab] = useState<DashboardTab>('all');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<BookItem | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (data && !urlInitialized) {
      setGoodreadsUrl(data.goodreads_profile_url || '');
      setUrlInitialized(true);
    }
  }, [data, urlInitialized]);

  const books = data?.books ?? [];
  const savedProfileUrl = data?.goodreads_profile_url?.trim() || '';
  const isEmptyOnboarding = !isLoading && !savedProfileUrl && books.length === 0;

  const counts = useMemo(
    () => ({
      all: books.length,
      featured: books.filter((b) => b.is_bookmarked).length,
      favorites: books.filter((b) => b.is_favorite).length,
      reviewed: books.filter(hasAnyReview).length,
    }),
    [books],
  );

  // Featured (bookmarked) books always sort to the top, followed by favorites,
  // currently-reading, and explicit sort_order.
  const visibleBooks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = books.filter((b) => {
      if (activeTab === 'featured' && !b.is_bookmarked) return false;
      if (activeTab === 'favorites' && !b.is_favorite) return false;
      if (activeTab === 'reviewed' && !hasAnyReview(b)) return false;
      if (!q) return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.author.toLowerCase().includes(q) ||
        b.shelf.toLowerCase().includes(q)
      );
    });

    return [...filtered].sort((a, b) => {
      if (a.is_bookmarked !== b.is_bookmarked) return a.is_bookmarked ? -1 : 1;
      if (a.is_favorite !== b.is_favorite) return a.is_favorite ? -1 : 1;
      const aReading = a.shelf === 'currently-reading' ? 0 : 1;
      const bReading = b.shelf === 'currently-reading' ? 0 : 1;
      if (aReading !== bReading) return aReading - bReading;
      if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
      return a.title.localeCompare(b.title);
    });
  }, [books, activeTab, search]);

  async function handleConnectOrSync(profileUrlOverride?: string) {
    const targetUrl = (profileUrlOverride ?? goodreadsUrl).trim();
    if (!targetUrl) return;
    setSyncing(true);
    try {
      await updateReadsSettings(targetUrl);
      const result = await syncGoodreads(targetUrl);
      setEditingLink(false);
      await refetch();
      toast({
        title: 'Goodreads synced',
        description: `Synced ${result.synced} books (${result.created} new, ${result.updated} updated).`,
      });
    } catch (err) {
      toast({
        title: 'Goodreads sync failed',
        description:
          err instanceof Error
            ? err.message
            : 'Make sure your Goodreads profile shelves are public.',
        variant: 'destructive',
      });
    } finally {
      setSyncing(false);
    }
  }

  async function handleSaveLinkOnly() {
    setSavingUrl(true);
    try {
      await updateReadsSettings(goodreadsUrl.trim());
      setEditingLink(false);
      await refetch();
      toast({ title: 'Goodreads link saved' });
    } catch (err) {
      toast({
        title: 'Could not save Goodreads link',
        description: err instanceof Error ? err.message : 'Please check the URL.',
        variant: 'destructive',
      });
    } finally {
      setSavingUrl(false);
    }
  }

  async function handleToggleFlag(
    e: React.MouseEvent,
    book: BookItem,
    field: 'is_favorite' | 'is_bookmarked',
  ) {
    e.stopPropagation();
    try {
      await updateRead(book.id, { [field]: !book[field] });
      await refetch();
    } catch (err) {
      toast({
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Could not update book.',
        variant: 'destructive',
      });
    }
  }

  async function handleDelete(book: BookItem) {
    if (!window.confirm(`Remove "${book.title}" from your Reads library?`)) return;
    try {
      await deleteRead(book.id);
      setEditing(null);
      await refetch();
      toast({ title: 'Book removed' });
    } catch (err) {
      toast({
        title: 'Delete failed',
        description: err instanceof Error ? err.message : 'Could not delete book.',
        variant: 'destructive',
      });
    }
  }

  const tabs: { id: DashboardTab; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: counts.all },
    { id: 'featured', label: 'Featured', count: counts.featured },
    { id: 'favorites', label: 'Favorites', count: counts.favorites },
    { id: 'reviewed', label: 'With review', count: counts.reviewed },
  ];

  return (
    <section className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 p-5 md:p-8">
      {/* Editorial Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-wordmark text-3xl font-normal tracking-tight text-foreground">
            Reads
          </h1>
          <p className="text-sm text-muted-foreground">
            {isEmptyOnboarding
              ? 'The books you read, shown on your homepage.'
              : `${counts.all} ${counts.all === 1 ? 'book' : 'books'} on your shelf. ${counts.featured} shown on your homepage.`}
          </p>
        </div>

        {!isEmptyOnboarding && (
          <Button onClick={() => setCreating(true)}>
            <Plus className="mr-1.5 h-4 w-4" />
            Add book
          </Button>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-5">
          <div className="h-14 animate-pulse rounded-xl bg-muted/40" />
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-28 animate-pulse rounded-xl bg-muted/40" />
            ))}
          </div>
        </div>
      ) : isEmptyOnboarding ? (
        /* Focused First-Run Goodreads Onboarding */
        <div className="mx-auto flex w-full max-w-xl flex-col items-center pt-4 sm:pt-8">
          <div className="w-full rounded-2xl border border-border/70 bg-card/80 p-6 shadow-sm sm:p-8">
            <h2 className="font-wordmark text-2xl font-normal tracking-tight text-foreground">
              Bring your bookshelf over
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              Paste your public Goodreads profile link. Your shelves and ratings come in, and stay up to date whenever you sync.
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleConnectOrSync();
              }}
              className="mt-5 flex flex-col gap-2.5 sm:flex-row"
            >
              <Input
                value={goodreadsUrl}
                onChange={(e) => setGoodreadsUrl(e.target.value)}
                placeholder="goodreads.com/user/show/..."
                className="h-10 flex-1"
              />
              <Button
                type="submit"
                disabled={syncing || !goodreadsUrl.trim()}
                className="h-10 shrink-0 px-5"
              >
                {syncing && <RefreshCw className="mr-2 h-4 w-4 animate-spin" />}
                {syncing ? 'Connecting...' : 'Connect Goodreads'}
              </Button>
            </form>

            <ul className="mt-5 space-y-2 text-xs leading-relaxed text-muted-foreground">
              <li className="flex items-start gap-2.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                <span>Only your public shelves are read. Nothing is ever posted to Goodreads.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                <span>Your own reviews and homepage bookmarks are always kept when a sync runs.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                <span>Bookmark any book afterwards to feature it at the top and on your homepage.</span>
              </li>
            </ul>

            <div className="mt-6 border-t border-border/60 pt-4 text-xs text-muted-foreground">
              No Goodreads account?{' '}
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="font-medium text-primary transition-colors hover:underline"
              >
                Add a book by hand
              </button>
            </div>
          </div>

          {/* Subtle ghost shelf slots underneath */}
          <div aria-hidden className="mt-8 grid w-full max-w-md grid-cols-5 gap-3 opacity-35">
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="aspect-[2/3] rounded-lg border border-dashed border-border/70 bg-card/30"
              />
            ))}
          </div>
        </div>
      ) : (
        <>
          {/* Slim Goodreads Connection Strip */}
          <div className="rounded-xl border border-border/70 bg-card/70 px-4 py-3">
            {savedProfileUrl && !editingLink ? (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                  <span className="inline-flex items-center gap-2 font-medium text-foreground">
                    <span className="h-2 w-2 rounded-full bg-emerald-400" />
                    Goodreads connected
                  </span>
                  <a
                    href={savedProfileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 truncate text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <span className="truncate">{compactGoodreadsUrl(savedProfileUrl)}</span>
                    <ExternalLink className="h-3 w-3 shrink-0 opacity-70" />
                  </a>
                  <span className="text-muted-foreground/60" aria-hidden>
                    ·
                  </span>
                  <span className="text-muted-foreground">
                    {formatRelativeSync(data?.goodreads_last_synced_at)}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void handleConnectOrSync(savedProfileUrl)}
                    disabled={syncing}
                  >
                    <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', syncing && 'animate-spin')} />
                    {syncing ? 'Syncing...' : 'Sync now'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setGoodreadsUrl(savedProfileUrl);
                      setEditingLink(true);
                    }}
                  >
                    Change link
                  </Button>
                </div>
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleConnectOrSync();
                }}
                className="flex flex-col gap-2.5 sm:flex-row sm:items-center"
              >
                <Input
                  value={goodreadsUrl}
                  onChange={(e) => setGoodreadsUrl(e.target.value)}
                  placeholder="https://www.goodreads.com/user/show/123456-your-name"
                  className="h-9 flex-1 text-xs"
                />
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleSaveLinkOnly()}
                    disabled={savingUrl || syncing}
                  >
                    {savingUrl ? 'Saving...' : 'Save link'}
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={syncing || !goodreadsUrl.trim()}
                  >
                    <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', syncing && 'animate-spin')} />
                    {syncing ? 'Syncing...' : 'Sync now'}
                  </Button>
                  {savedProfileUrl && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setGoodreadsUrl(savedProfileUrl);
                        setEditingLink(false);
                      }}
                    >
                      Cancel
                    </Button>
                  )}
                </div>
              </form>
            )}
          </div>

          {/* Top Filter Tabs + Search (Featured books sort to the top) */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              {tabs.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors',
                      active
                        ? 'bg-foreground text-background'
                        : 'border border-border/70 bg-card/50 text-muted-foreground hover:border-foreground/30 hover:text-foreground',
                    )}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={cn(
                        'tabular-nums text-[11px]',
                        active ? 'opacity-75' : 'opacity-60',
                      )}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="relative w-full sm:w-60">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search books"
                className="h-9 pl-8 text-xs"
              />
            </div>
          </div>

          {/* 4-Column Book Grid (Featured bookmarked cards sorted first) */}
          {visibleBooks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border/70 py-14 text-center text-sm text-muted-foreground">
              No books match this filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
              {visibleBooks.map((book) => {
                const status = bookStatusLabel(book);
                return (
                  <div
                    key={book.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setEditing(book)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setEditing(book);
                      }
                    }}
                    className={cn(
                      'group relative flex cursor-pointer items-start gap-3.5 rounded-xl border bg-card/75 p-3.5 text-left transition-all duration-200 hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      book.is_bookmarked
                        ? 'border-primary/30 hover:border-primary/50'
                        : 'border-border/70 hover:border-foreground/20',
                    )}
                  >
                    <div className="w-[54px] shrink-0">
                      <BookCover
                        title={book.title}
                        author={book.author}
                        coverUrl={book.cover_url}
                        compact
                      />
                    </div>

                    <div className="flex min-w-0 flex-1 flex-col self-stretch">
                      <div className="flex items-start justify-between gap-1.5">
                        <p className="line-clamp-2 text-[13px] font-medium leading-snug text-foreground">
                          {book.title}
                        </p>
                        <button
                          type="button"
                          onClick={(e) => void handleToggleFlag(e, book, 'is_bookmarked')}
                          aria-label={
                            book.is_bookmarked
                              ? `Remove ${book.title} from homepage featured`
                              : `Feature ${book.title} on homepage`
                          }
                          title={
                            book.is_bookmarked
                              ? 'Featured on homepage (click to unfeature)'
                              : 'Bookmark to feature on homepage'
                          }
                          className={cn(
                            '-mr-1 -mt-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors',
                            book.is_bookmarked
                              ? 'text-primary hover:bg-primary/15'
                              : 'text-muted-foreground/45 hover:bg-accent hover:text-foreground',
                          )}
                        >
                          <Bookmark
                            className={cn('h-3.5 w-3.5', book.is_bookmarked && 'fill-current')}
                          />
                        </button>
                      </div>

                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                        {book.author || 'Unknown author'}
                      </p>

                      {book.rating && book.rating >= 1 ? (
                        <BookStars rating={book.rating} className="mt-1 text-[10px]" />
                      ) : null}

                      <div className="mt-auto flex items-center justify-between gap-2 pt-2">
                        <span
                          className={cn(
                            'truncate text-[11px]',
                            status.highlight ? 'font-medium text-primary/90' : 'text-muted-foreground/75',
                          )}
                        >
                          {status.text}
                        </span>

                        <button
                          type="button"
                          onClick={(e) => void handleToggleFlag(e, book, 'is_favorite')}
                          aria-label={
                            book.is_favorite
                              ? `Unmark ${book.title} as favorite`
                              : `Mark ${book.title} as favorite`
                          }
                          title={book.is_favorite ? 'Favorite' : 'Mark as favorite'}
                          className={cn(
                            '-mr-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors',
                            book.is_favorite
                              ? 'text-amber-400 hover:bg-amber-400/15'
                              : 'text-muted-foreground/35 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100',
                          )}
                        >
                          <Star
                            className={cn('h-3.5 w-3.5', book.is_favorite && 'fill-current')}
                          />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      <BookEditorDialog
        open={creating || editing !== null}
        book={editing}
        onDelete={editing ? () => void handleDelete(editing) : undefined}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
        onSaved={async () => {
          setCreating(false);
          setEditing(null);
          await refetch();
        }}
      />
    </section>
  );
}

function BookEditorDialog({
  open,
  book,
  onDelete,
  onClose,
  onSaved,
}: {
  open: boolean;
  book: BookItem | null;
  onDelete?: () => void;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [coverUrl, setCoverUrl] = useState('');
  const [goodreadsUrl, setGoodreadsUrl] = useState('');
  const [shelf, setShelf] = useState('read');
  const [rating, setRating] = useState('');
  const [review, setReview] = useState('');
  const [isFavorite, setIsFavorite] = useState(false);
  const [isBookmarked, setIsBookmarked] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (book) {
      setTitle(book.title);
      setAuthor(book.author);
      setCoverUrl(book.cover_url);
      setGoodreadsUrl(book.goodreads_url);
      setShelf(book.shelf || 'read');
      setRating(book.rating ? String(book.rating) : '');
      setReview(book.review || book.goodreads_review || '');
      setIsFavorite(book.is_favorite);
      setIsBookmarked(book.is_bookmarked);
    } else {
      setTitle('');
      setAuthor('');
      setCoverUrl('');
      setGoodreadsUrl('');
      setShelf('read');
      setRating('');
      setReview('');
      setIsFavorite(false);
      setIsBookmarked(true);
    }
  }, [open, book]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const parsedRating = rating ? Number(rating) : null;
      if (book) {
        await updateRead(book.id, {
          title,
          author,
          cover_url: coverUrl,
          goodreads_url: goodreadsUrl,
          shelf,
          rating: parsedRating,
          clear_rating: parsedRating === null,
          review,
          is_favorite: isFavorite,
          is_bookmarked: isBookmarked,
        });
        toast({ title: 'Book updated' });
      } else {
        await createRead({
          title,
          author,
          cover_url: coverUrl,
          goodreads_url: goodreadsUrl,
          shelf,
          rating: parsedRating,
          review,
          is_favorite: isFavorite,
          is_bookmarked: isBookmarked,
        });
        toast({ title: 'Book added' });
      }
      await onSaved();
    } catch (err) {
      toast({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Could not save book.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{book ? 'Edit Book & Review' : 'Add Book'}</DialogTitle>
          <DialogDescription>
            Write your review in Markdown and choose whether to bookmark this book on your homepage.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="book-title">Title</Label>
              <Input id="book-title" required value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="book-author">Author</Label>
              <Input id="book-author" value={author} onChange={(e) => setAuthor(e.target.value)} />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="book-shelf">Shelf</Label>
              <select
                id="book-shelf"
                value={shelf}
                onChange={(e) => setShelf(e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
              >
                <option value="currently-reading">Currently Reading</option>
                <option value="read">Read</option>
                <option value="to-read">To Read</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="book-rating">Rating (1–5)</Label>
              <select
                id="book-rating"
                value={rating}
                onChange={(e) => setRating(e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
              >
                <option value="">Unrated</option>
                <option value="5">★★★★★ (5)</option>
                <option value="4">★★★★ (4)</option>
                <option value="3">★★★ (3)</option>
                <option value="2">★★ (2)</option>
                <option value="1">★ (1)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="book-cover">Cover Image URL (optional)</Label>
              <Input
                id="book-cover"
                value={coverUrl}
                onChange={(e) => setCoverUrl(e.target.value)}
                placeholder="https://..."
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="book-goodreads">Goodreads URL (optional)</Label>
              <Input
                id="book-goodreads"
                value={goodreadsUrl}
                onChange={(e) => setGoodreadsUrl(e.target.value)}
                placeholder="https://www.goodreads.com/book/show/..."
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-6 pt-1">
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={isBookmarked}
                onChange={(e) => setIsBookmarked(e.target.checked)}
                className="h-4 w-4 rounded border-border"
              />
              Feature on homepage
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={isFavorite}
                onChange={(e) => setIsFavorite(e.target.checked)}
                className="h-4 w-4 rounded border-border"
              />
              Mark as favorite
            </label>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="book-review">Written Review (Markdown)</Label>
            <Textarea
              id="book-review"
              rows={5}
              value={review}
              onChange={(e) => setReview(e.target.value)}
              placeholder="Your notes, takeaways, or favorite quotes..."
            />
          </div>

          <DialogFooter className="flex items-center justify-between gap-2 sm:justify-between">
            <div>
              {book && onDelete && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onDelete}
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                  Delete
                </Button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Saving...' : book ? 'Save Changes' : 'Add Book'}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
