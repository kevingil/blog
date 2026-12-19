import { HeroSection } from "@/components/home/hero";
import { useQuery } from '@tanstack/react-query';
import { getArticles } from '@/services/blog';
import { listPublicReads } from '@/services/reads';
import { ArticleRow, ArticleRowsSkeleton, articleMeta, glassCardClass } from '@/components/blog/ArticleRow';
import { BookShelf } from '@/components/reads/BookShelf';
import { Link } from '@tanstack/react-router';
import { createFileRoute } from '@tanstack/react-router';
import { cn } from "@/lib/utils";
import GithubIcon from "@/components/icons/github-icon";
import LinkedInIcon from "@/components/icons/linkedin-icon";
import { useEffect, useState, type ReactNode } from 'react';

/** Scroll distance over which the home articles glass fades fully in. */
const ARTICLES_GLASS_FADE_PX = 120;

export const Route = createFileRoute('/_publicLayout/')({
  component: HomePage,
});

function HomePage() {
  return (
    <div className="relative">
      <div className="relative z-10">
        <HeroSection />
        <ArticlesSection />
        <ReadsSection />
        <ConnectSection />
      </div>
    </div>
  );
}

function SectionHeader({ label, seeAllHref, seeAllLabel = "See all" }: { label: string; seeAllHref?: string; seeAllLabel?: string }) {
  return (
    <div className="flex items-center gap-4 mb-6 px-2">
      <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground whitespace-nowrap">{label}</h2>
      <div className="flex-1 h-px bg-gradient-to-r from-border to-transparent" />
      {seeAllHref && (
        <Link to={seeAllHref} className="group flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap">
          {seeAllLabel}
          <svg className="w-3 h-3 transition-transform group-hover:translate-x-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 8l4 4m0 0l-4 4m4-4H3" />
          </svg>
        </Link>
      )}
    </div>
  );
}

function useScrollGlassProgress() {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const onScroll = () => {
      setProgress(Math.min(1, Math.max(0, window.scrollY / ARTICLES_GLASS_FADE_PX)));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return progress;
}

function ArticlesGlass({ children }: { children: ReactNode }) {
  const progress = useScrollGlassProgress();
  const atTop = progress === 0;
  const fullyOn = progress >= 1;

  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-lg border",
        fullyOn ? glassCardClass : "border-transparent",
      )}
      style={
        fullyOn
          ? undefined
          : {
              backgroundColor: atTop
                ? "transparent"
                : `color-mix(in oklab, var(--color-card) ${Math.round(60 * progress)}%, transparent)`,
              borderColor: atTop
                ? "transparent"
                : `color-mix(in oklab, var(--color-border) ${Math.round(60 * progress)}%, transparent)`,
              backdropFilter: atTop ? "none" : `blur(${12 * progress}px)`,
              WebkitBackdropFilter: atTop ? "none" : `blur(${12 * progress}px)`,
              boxShadow: atTop
                ? "none"
                : `0 10px 15px -3px rgb(0 0 0 / ${0.1 * progress}), 0 4px 6px -4px rgb(0 0 0 / ${0.1 * progress})`,
              transition:
                "background-color 0.35s cubic-bezier(0.4, 0, 0.2, 1), border-color 0.35s cubic-bezier(0.4, 0, 0.2, 1), backdrop-filter 0.35s cubic-bezier(0.4, 0, 0.2, 1), box-shadow 0.35s cubic-bezier(0.4, 0, 0.2, 1)",
            }
      }
    >
      {children}
    </div>
  );
}

function ArticlesSection() {
  const { data, isLoading } = useQuery({
    queryKey: ['home-articles'],
    queryFn: () => getArticles(1, null, 'published', 7),
  });

  const articles = data?.articles ?? [];

  return (
    <section className="mx-auto w-full max-w-3xl px-2 sm:px-0">
      <SectionHeader label="Articles" seeAllHref="/blog" />

      <ArticlesGlass>
        {isLoading ? (
          <ArticleRowsSkeleton />
        ) : articles.length === 0 ? (
          <div className="text-center py-16 text-muted-foreground text-sm">No articles yet.</div>
        ) : (
          <div className="border-t border-border/50">
            {articles.map((article) => (
              <ArticleRow key={article.article.id} data={articleMeta(article)} />
            ))}
          </div>
        )}
      </ArticlesGlass>
    </section>
  );
}

function ReadsSection() {
  const { data } = useQuery({
    queryKey: ['home-reads'],
    queryFn: () => listPublicReads({ perPage: 48 }),
    staleTime: 30_000,
  });

  const allBooks = data?.books ?? [];
  const bookmarked = allBooks.filter((b) => b.is_bookmarked);
  // Prefer explicitly bookmarked picks; fall back to favorites/recent reads if none bookmarked yet.
  const shelfBooks = bookmarked.length > 0 ? bookmarked : allBooks;

  if (shelfBooks.length === 0) return null;

  return (
    <section className="mx-auto mt-24 w-full max-w-3xl px-2 sm:px-0">
      <SectionHeader label="Reads" seeAllHref="/reads" seeAllLabel="All reads" />
      <BookShelf
        books={shelfBooks}
        goodreadsProfileUrl={data?.goodreads_profile_url || undefined}
      />
    </section>
  );
}

function ConnectSection() {
  return (
    <section className="mx-auto mt-24 mb-24 w-full max-w-3xl px-2 sm:mb-32 sm:px-0">
      <SectionHeader label="Connect" />
      <div className="flex gap-3 flex-wrap">
        <a
          href="https://github.com/kevingil"
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            "group inline-flex items-center gap-2.5 px-5 py-3 rounded-xl",
            "bg-card/90 dark:bg-card/80 backdrop-blur-md border border-border",
            "hover:border-primary/30 hover:shadow-[0_0_15px_-5px_rgba(249,115,22,0.12)] hover:scale-[1.02]",
            "transition-all duration-300"
          )}
        >
          <GithubIcon className="w-5 h-5 fill-foreground/60 group-hover:fill-primary transition-colors" />
          <span className="text-sm font-medium text-foreground/70 group-hover:text-primary transition-colors">Github</span>
        </a>
        <a
          href="https://linkedin.com/in/kevingil"
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            "group inline-flex items-center gap-2.5 px-5 py-3 rounded-xl",
            "bg-card/90 dark:bg-card/80 backdrop-blur-md border border-border",
            "hover:border-primary/30 hover:shadow-[0_0_15px_-5px_rgba(249,115,22,0.12)] hover:scale-[1.02]",
            "transition-all duration-300"
          )}
        >
          <LinkedInIcon className="w-5 h-5 fill-foreground/60 group-hover:fill-primary transition-colors" />
          <span className="text-sm font-medium text-foreground/70 group-hover:text-primary transition-colors">LinkedIn</span>
        </a>
      </div>
    </section>
  );
}

