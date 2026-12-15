import { format } from 'date-fns';
import { type ArticleListItem, type ImageAsset, getDisplayTitle, getDisplayContent, getDisplayImage, externalArticleUrl } from '@/services/types';
import { BlurhashImage } from '@/components/media/BlurhashImage';
import { previewSrc, type ImageRenditions } from '@/lib/media';
import { ArticleHref } from '@/components/blog/ArticleHref';
import { ExternalDomain } from '@/components/blog/ExternalDomain';

export type ArticleRowData = {
  title: string;
  image: ImageRenditions | null | undefined;
  dateStr: string;
  plain: string;
  slug: string;
  id: string;
  externalUrl: string | null | undefined;
  tags: string[];
};

export function formatArticleDate(value: string | null | undefined) {
  const date = value ? new Date(value) : null;
  if (!date || isNaN(date.getTime()) || date.getFullYear() > 2100) return '';
  return format(date, 'MMM d, yyyy');
}

export function cleanTagNames(names: (string | null | undefined)[]) {
  return names.map((name) => (name ?? '').trim()).filter((name) => name.length > 0);
}

export function articleMeta(article: ArticleListItem): ArticleRowData {
  const content = getDisplayContent(article.article);
  const plain = content?.replace(/<[^>]*>/g, '').replace(/\*\*/g, '').replace(/#*/g, '').replace(/\n/g, ' ').substring(0, 180) || '';
  return {
    title: getDisplayTitle(article.article) || '',
    image: getDisplayImage(article.article) as ImageAsset | null,
    dateStr: formatArticleDate(article.article.published_at),
    plain,
    slug: article.article.slug as string,
    id: article.article.id,
    externalUrl: externalArticleUrl(article.article),
    tags: cleanTagNames((article.tags ?? []).map((tag) => tag.name)),
  };
}

function Cover({ image }: { image: ArticleRowData['image'] }) {
  if (image?.url) {
    return (
      <BlurhashImage
        src={previewSrc(image)}
        blurhash={image.blurhash ?? undefined}
        className="h-full w-full"
        imgClassName="h-full w-full object-cover object-center opacity-80 grayscale-[30%] transition duration-300 group-hover:opacity-100 group-hover:grayscale-0"
      />
    );
  }
  return <div className="h-full w-full bg-muted/30" />;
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

export function ArticleRow({ data }: { data: ArticleRowData }) {
  const { title, image, dateStr, plain, slug, id, externalUrl, tags } = data;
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

export function ArticleRowsSkeleton({ count = 7 }: { count?: number }) {
  return (
    <div className="border-t border-border/50">
      {Array.from({ length: count }).map((_, index) => (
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

export const glassCardClass = "bg-card/60 text-card-foreground border border-border/60 shadow-lg backdrop-blur-md";
