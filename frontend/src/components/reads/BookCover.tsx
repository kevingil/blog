import { useState } from 'react';
import { cn } from '@/lib/utils';

const COVER_THEMES = [
  {
    glow: 'radial-gradient(circle at 85% 15%, rgba(148,163,184,0.22), transparent 58%)',
    accent: 'bg-slate-400/70 dark:bg-slate-300/60',
  },
  {
    glow: 'radial-gradient(circle at 85% 15%, rgba(251,191,36,0.18), transparent 58%)',
    accent: 'bg-amber-500/70 dark:bg-amber-300/65',
  },
  {
    glow: 'radial-gradient(circle at 85% 15%, rgba(56,189,248,0.18), transparent 58%)',
    accent: 'bg-sky-500/70 dark:bg-sky-300/65',
  },
  {
    glow: 'radial-gradient(circle at 85% 15%, rgba(167,139,250,0.19), transparent 58%)',
    accent: 'bg-violet-500/70 dark:bg-violet-300/65',
  },
  {
    glow: 'radial-gradient(circle at 85% 15%, rgba(52,211,153,0.17), transparent 58%)',
    accent: 'bg-emerald-500/70 dark:bg-emerald-300/65',
  },
  {
    glow: 'radial-gradient(circle at 85% 15%, rgba(251,113,133,0.17), transparent 58%)',
    accent: 'bg-rose-500/70 dark:bg-rose-300/65',
  },
] as const;

function themeIndex(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % COVER_THEMES.length;
}

function monogram(title: string): string {
  const words = title
    .replace(/^(the|a|an)\s+/i, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'BK';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0] ?? ''}${words[1][0] ?? ''}`.toUpperCase();
}

export interface BookCoverProps {
  title: string;
  author?: string;
  coverUrl?: string;
  className?: string;
  sizes?: string;
  /** Compact monogram-only fallback for small list thumbnails (e.g. 48px dashboard rows). */
  compact?: boolean;
}

/**
 * Minimalist modern 2:3 book cover: full-bleed artwork with hairline framing
 * when a cover image is set, or a clean Swiss-inspired architectural typographic
 * cover with a soft ambient tint when no cover image is available.
 */
export function BookCover({ title, author, coverUrl, className, compact = false }: BookCoverProps) {
  const [failed, setFailed] = useState(false);
  const showImage = Boolean(coverUrl?.trim()) && !failed;
  const theme = COVER_THEMES[themeIndex(`${title}:${author ?? ''}`)];

  return (
    <div
      className={cn(
        'relative aspect-[2/3] w-full overflow-hidden rounded-lg bg-zinc-100/90 shadow-[0_10px_28px_-14px_rgba(0,0,0,0.45)] ring-1 ring-inset ring-black/10 transition-shadow duration-300 group-hover:shadow-[0_18px_36px_-14px_rgba(0,0,0,0.65)] dark:bg-zinc-950/85 dark:ring-white/[0.11]',
        compact && 'rounded-md',
        className,
      )}
    >
      {showImage ? (
        <>
          <img
            src={coverUrl}
            alt={title}
            loading="lazy"
            onError={() => setFailed(true)}
            className="h-full w-full object-cover object-center transition-transform duration-500 ease-out group-hover:scale-[1.03]"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-black/10 dark:ring-white/10"
          />
        </>
      ) : compact ? (
        <div className="relative flex h-full w-full flex-col items-center justify-between bg-gradient-to-b from-white via-zinc-50 to-zinc-100/95 p-2 text-zinc-900 dark:from-zinc-900/95 dark:via-[#111216] dark:to-[#0a0b0e] dark:text-zinc-100">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{ background: theme.glow }}
          />
          <span className={cn('relative h-1.5 w-1.5 self-start rounded-full', theme.accent)} />
          <span className="relative font-mono text-[11px] font-medium tracking-[0.14em] text-zinc-700 dark:text-zinc-200">
            {monogram(title)}
          </span>
          <span className="h-1" />
        </div>
      ) : (
        <div className="relative flex h-full w-full flex-col justify-between bg-gradient-to-b from-white via-zinc-50 to-zinc-100/95 p-3.5 text-zinc-900 dark:from-zinc-900/95 dark:via-[#111216] dark:to-[#0a0b0e] dark:text-zinc-100 sm:p-4">
          {/* Subtle atmospheric corner wash */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{ background: theme.glow }}
          />
          {/* Whisper architectural top highlight */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-black/10 to-transparent dark:via-white/20"
          />

          {/* Minimalist top index mark */}
          <div className="relative flex items-center justify-between">
            <span className={cn('h-1.5 w-1.5 rounded-full', theme.accent)} />
            <span className="font-mono text-[9px] font-medium tracking-[0.18em] text-zinc-400 dark:text-zinc-500">
              {monogram(title)}
            </span>
          </div>

          {/* Clean modern sans typography */}
          <div className="relative my-auto py-2">
            <p className="line-clamp-4 text-[13px] font-medium leading-[1.28] tracking-[-0.02em] text-zinc-900 dark:text-zinc-100 sm:text-[14px]">
              {title}
            </p>
          </div>

          {/* Understated author line */}
          <div className="relative">
            {author && (
              <p className="truncate text-[10px] font-normal tracking-[0.04em] text-zinc-500 dark:text-zinc-400">
                {author}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Ultra-subtle glass sheen on hover */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-500 group-hover:opacity-100"
        style={{
          background:
            'linear-gradient(135deg, rgba(255,255,255,0.12) 0%, transparent 45%, rgba(255,255,255,0.03) 100%)',
        }}
      />
    </div>
  );
}

export function BookStars({ rating, className }: { rating?: number | null; className?: string }) {
  if (!rating || rating < 1) return null;
  const clamped = Math.min(5, Math.max(1, Math.round(rating)));
  return (
    <span
      className={cn(
        'inline-flex items-center gap-0.5 text-[11px] tracking-tight text-amber-500/90 dark:text-amber-300/90',
        className,
      )}
      aria-label={`${clamped} out of 5 stars`}
    >
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className={i < clamped ? 'opacity-100' : 'opacity-20'}>
          ★
        </span>
      ))}
    </span>
  );
}
