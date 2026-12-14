import { HeroSection } from "@/components/home/hero";
import { useQuery } from '@tanstack/react-query';
import { getArticles } from '@/services/blog';
import { type ArticleListItem, getDisplayTitle, getDisplayContent, getDisplayImage, externalArticleUrl } from '@/services/types';
import { BlurhashImage } from '@/components/media/BlurhashImage';
import { ArticleHref } from '@/components/blog/ArticleHref';
import { ExternalDomain } from '@/components/blog/ExternalDomain';
import { Link } from '@tanstack/react-router';
import { createFileRoute } from '@tanstack/react-router';
import { format } from 'date-fns';
import { cn } from "@/lib/utils";
import GithubIcon from "@/components/icons/github-icon";
import LinkedInIcon from "@/components/icons/linkedin-icon";

export const Route = createFileRoute('/_publicLayout/')({
  component: HomePage,
});

function HomePage() {
  return (
    <div className="relative">
      <div className="relative z-10">
        <HeroSection />
        <ArticlesSection />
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

function articleMeta(article: ArticleListItem) {
  const title = getDisplayTitle(article.article);
  const content = getDisplayContent(article.article);
  const image = getDisplayImage(article.article);
  const date = article.article.published_at ? new Date(article.article.published_at) : null;
  const dateStr = date && !isNaN(date.getTime()) ? format(date, 'MMM d, yyyy') : '';
  const plain = content?.replace(/<[^>]*>/g, '').replace(/\*\*/g, '').replace(/#*/g, '').replace(/\n/g, ' ').substring(0, 180) || '';
  return {
    title,
    image,
    dateStr,
    plain,
    slug: article.article.slug as string,
    id: article.article.id,
    author: article.author?.name,
    externalUrl: externalArticleUrl(article.article),
    tags: (article.tags ?? []).map((tag) => tag.name).filter((name) => name.length > 0),
  };
}

function Cover({ image }: { image: ReturnType<typeof articleMeta>["image"] }) {
  if (image?.url) {
    return (
      <BlurhashImage
        src={image.url}
        blurhash={image.blurhash}
        className="h-full w-full"
        imgClassName="h-full w-full object-cover object-center opacity-80 grayscale-[30%] transition duration-300 group-hover:opacity-100 group-hover:grayscale-0"
      />
    );
  }
  return <div className="h-full w-full bg-muted/30" />;
}

function ArticlesSection() {
  const { data, isLoading } = useQuery({
    queryKey: ['home-articles'],
    queryFn: () => getArticles(1, null, 'published', 7),
  });

  const articles = data?.articles ?? [];

  return (
    <section className="mx-auto w-full max-w-4xl px-2 sm:px-0">
      <SectionHeader label="Articles" seeAllHref="/blog" />

      {isLoading ? (
        <ArticlesSkeleton />
      ) : articles.length === 0 ? (
        <div className="text-center py-16 text-muted-foreground text-sm">No articles yet.</div>
      ) : (
        <div className="border-t border-border/50">
          {articles.map((article) => (
            <ArticleRow key={article.article.id} article={article} />
          ))}
        </div>
      )}
    </section>
  );
}

function ArticleTags({ tags }: { tags: string[] }) {
  if (tags.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {tags.slice(0, 3).map((tag) => (
        <span key={tag} className="text-[10px] uppercase tracking-wide text-muted-foreground/70">
          {tag}
        </span>
      ))}
    </div>
  );
}

function ArticleRow({ article }: { article: ArticleListItem }) {
  const { title, image, dateStr, plain, slug, id, externalUrl, tags } = articleMeta(article);
  return (
    <ArticleHref
      slug={slug}
      id={id}
      externalUrl={externalUrl}
      className="group flex items-center gap-4 border-b border-border/50 px-2 py-3 transition-colors hover:bg-foreground/[0.03]"
    >
      <div className="relative h-10 w-14 shrink-0 overflow-hidden rounded-sm bg-muted/30">
        <Cover image={image} />
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-sm font-medium text-foreground/85 transition-colors group-hover:text-foreground">
          {title}
        </h3>
        {plain && <p className="truncate text-xs text-muted-foreground/80">{plain}</p>}
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground/70 sm:hidden">
          {dateStr && <span>{dateStr}</span>}
          {externalUrl && <ExternalDomain url={externalUrl} className="max-w-[10rem] text-muted-foreground/70" iconClassName="size-2.5" />}
          <ArticleTags tags={tags} />
        </div>
      </div>
      <div className="hidden w-40 shrink-0 flex-col items-end gap-1 text-right sm:flex">
        <span className="text-[11px] tabular-nums text-muted-foreground/70">{dateStr}</span>
        {externalUrl ? (
          <ExternalDomain url={externalUrl} className="max-w-[10rem] text-[11px] text-muted-foreground/70" iconClassName="size-2.5" />
        ) : (
          <ArticleTags tags={tags} />
        )}
      </div>
    </ArticleHref>
  );
}

function ConnectSection() {
  return (
    <section className="mx-auto mt-16 mb-8 w-full max-w-4xl px-2 sm:px-0">
      <SectionHeader label="Connect" />
      <div className="flex gap-3 flex-wrap">
        <a
          href="https://github.com/kevingil"
          target="_blank"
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

function ArticlesSkeleton() {
  return (
    <div className="border-t border-border/50">
      {Array.from({ length: 7 }).map((_, index) => (
        <div key={index} className="flex animate-pulse items-center gap-4 border-b border-border/50 px-2 py-3">
          <div className="h-10 w-14 shrink-0 rounded-sm bg-muted/40" />
          <div className="flex-1 space-y-1.5">
            <div className="h-3.5 w-2/3 rounded bg-muted/50" />
            <div className="h-3 w-full rounded bg-muted/30" />
          </div>
        </div>
      ))}
    </div>
  );
}
