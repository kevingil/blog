import { Suspense, useEffect, useRef, useState } from 'react';
import { redirect, useParams } from '@tanstack/react-router';
import { format } from 'date-fns';
import { marked, Token } from 'marked';
import DOMPurify from 'dompurify';
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { getArticleData, getRecommendedArticles } from '@/services/blog';
import hljs from 'highlight.js';
import { createFileRoute } from '@tanstack/react-router';
import { ArticleData, RecommendedArticle, isPublished, getDisplayTitle, getDisplayContent, getDisplayImage, externalArticleUrl } from '@/services/types';
import { BlurhashImage } from '@/components/media/BlurhashImage';
import { optimizeBodyImages, originalSrc, webSrc } from '@/lib/media';
import { useRouter } from "@tanstack/react-router"
import { cn } from "@/lib/utils"
import { ArticleSources, type ArticleCitation } from "@/components/blog/ArticleSources";
import { VITE_API_BASE_URL } from "@/services/constants";
import { recordVisit } from "@/lib/visits";
import { ArticleRow, ArticleRowsSkeleton, formatArticleDate } from "@/components/blog/ArticleRow";

export const Route = createFileRoute('/_publicLayout/blog/$blogSlug')({
  component: Page,
});

function ArticleSkeleton() {
  return (
    <div className="max-w-6xl mx-auto">
      <Skeleton className="h-12 w-3/4 mb-4" />
      <div className="flex items-center mb-6">
        <Skeleton className="h-10 w-10 rounded-full mr-4" />
        <div>
          <Skeleton className="h-4 w-32 mb-2" />
          <Skeleton className="h-3 w-24" />
        </div>
      </div>
      <Skeleton className="h-64 w-full mb-6" />
      <Skeleton className="h-4 w-full mb-2" />
      <Skeleton className="h-4 w-5/6 mb-2" />
      <Skeleton className="h-4 w-4/6 mb-6" />
      <div className="flex flex-wrap gap-2 mb-8">
        <Skeleton className="h-6 w-16" />
        <Skeleton className="h-6 w-20" />
        <Skeleton className="h-6 w-24" />
      </div>
    </div>
  );
}

function RecommendedArticlesSkeleton() {
  return <ArticleRowsSkeleton count={3} />;
}

export default function Page() {
  const { blogSlug } = useParams({ from: '/_publicLayout/blog/$blogSlug' });
  const router = useRouter();
  const [articleData, setArticleData] = useState<ArticleData | null>(null);
  const searchParams = new URLSearchParams(window.location.search);
  const previewDraft = searchParams.get('previewDraft');
  const [isRecommendedAnimated, setIsRecommendedAnimated] = useState(false);

  const articleRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    console.log("previewDraft", previewDraft);
    const loadData = async () => {
      const data = await getArticleData(blogSlug);
      setArticleData(data);
      if (!data) {
        redirect({ to: '/not-found' });
      }
      // If article is not published and not in preview mode, redirect to not-found
      if (!isPublished(data?.article) && (previewDraft !== 'true')) {
        console.log("Article not published and previewDraft not true, notFound");
        redirect({ to: '/not-found' });
      }
    };
    loadData();
  }, [blogSlug]);

  useEffect(() => {
    const id = articleData?.article.id;
    if (!id || id === blogSlug) return;
    const next = `/blog/${id}${window.location.search}${window.location.hash}`;
    router.history.replace(next);
    recordVisit(`/blog/${id}`);
  }, [articleData, blogSlug, router]);

  const externalUrl = externalArticleUrl(articleData?.article);

  useEffect(() => {
    if (externalUrl) {
      window.location.replace(externalUrl);
    }
  }, [externalUrl]);

  useEffect(() => {
    // Trigger recommended articles animation after main article loads
    const timer = setTimeout(() => {
      setIsRecommendedAnimated(true);
    }, 500); // Delay after main article animation
    return () => clearTimeout(timer);
  }, [articleData]);

  if (externalUrl) {
    return (
      <div className="container mx-auto py-16">
        <meta httpEquiv="refresh" content={`0;url=${externalUrl}`} />
        <article className="max-w-xl mx-auto bg-card/60 text-card-foreground border border-border/60 p-8 shadow-lg">
          <p className="text-sm text-muted-foreground mb-2">Opening the original article</p>
          <h1 className="text-2xl font-semibold mb-4">
            {getDisplayTitle(articleData!.article)}
          </h1>
          <a href={externalUrl} className="text-primary underline underline-offset-4">
            Continue to the article
          </a>
        </article>
      </div>
    );
  }

  return (
    <div className="container mx-auto py-8" ref={articleRef}>
      <Suspense fallback={<ArticleSkeleton />}>
        <ArticleContent slug={blogSlug} articleData={articleData} />
      </Suspense>

      <section className={cn(
        "mt-8 max-w-4xl mx-auto bg-card/60 text-card-foreground border border-border/60 p-5 sm:p-8 shadow-lg backdrop-blur-md",
        isRecommendedAnimated ? "card-animated" : "card-hidden"
      )}>
        <h2 className="mb-4 text-xs font-semibold uppercase tracking-widest text-muted-foreground">Other Articles</h2>
        <Suspense fallback={<RecommendedArticlesSkeleton />}>
          <RecommendedArticles slug={blogSlug} articleData={articleData} />
        </Suspense>
      </section>
    </div>
  );
}

function ArticleContent({ slug, articleData }: { slug: string, articleData: ArticleData | null }) {
  const article = articleData?.article;
  const [isAnimated, setIsAnimated] = useState(false);
  const searchParams = new URLSearchParams(window.location.search);
  const isPreview = searchParams.get('previewDraft') === 'true';

  useEffect(() => {
    // Trigger animation with a delay
    const timer = setTimeout(() => {
      setIsAnimated(true);
    }, 100);
    return () => clearTimeout(timer);
  }, []);

  marked.use({
    renderer: {
      code(this: any, token: Token & {lang?: string, text: string}) {
        const lang = token.lang && hljs.getLanguage(token.lang) ? token.lang : 'plaintext';
        const highlighted = hljs.highlight(token.text, { language: lang }).value;
        console.log("highlighted", highlighted);
        return `<pre><code class="hljs language-${lang}">${highlighted}</code></pre>`;
      }
    }
  });

  // Use draft content for preview mode, otherwise prefer published content
  const displayTitle = article ? (isPreview ? article.draft_title : getDisplayTitle(article)) : '';
  const displayContent = article ? (isPreview ? article.draft_content : getDisplayContent(article)) : '';
  const bodyImages = article?.body_images;
  const [sources, setSources] = useState<ArticleCitation[]>([]);

  useEffect(() => {
    const articleId = article?.id;
    if (!articleId) {
      setSources([]);
      return;
    }
    let cancelled = false;
    fetch(`${VITE_API_BASE_URL}/blog/articles/${articleId}/sources`)
      .then((response) => (response.ok ? response.json() : null))
      .then((payload) => {
        if (cancelled) return;
        const list = payload?.data?.sources;
        if (!Array.isArray(list)) {
          setSources([]);
          return;
        }
        setSources(list.map((source: { id?: string; title?: string; url?: string }) => ({
          id: String(source.id || source.url || source.title),
          title: source.title || '',
          url: source.url || '',
        })));
      })
      .catch(() => {
        if (!cancelled) setSources([]);
      });
    return () => {
      cancelled = true;
    };
  }, [article?.id]);
  const displayImage = article
    ? (isPreview ? getDisplayImage(article, false) : getDisplayImage(article))
    : null;

  return (
    <article className={cn(
      "max-w-4xl mx-auto bg-card/60 text-card-foreground border border-border/60 p-8 shadow-lg backdrop-blur-md",
      isAnimated ? "card-animated" : "card-hidden"
    )}>
      {isPreview && (
        <div className="mb-4 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg">
          <p className="text-sm text-amber-800 dark:text-amber-200 font-medium">
            Draft Preview - This content is not yet published
          </p>
        </div>
      )}
      <h1 className="text-4xl font-bold mb-4">{displayTitle}</h1>
      {displayImage?.url && (
        <a
          href={originalSrc(displayImage)}
          target="_blank"
          rel="noopener"
          title="Open full image"
          className="mb-6 block"
        >
          <BlurhashImage
            src={webSrc(displayImage)}
            alt={displayTitle}
            blurhash={displayImage.blurhash}
            className="aspect-video"
            imgClassName="h-full w-full object-cover"
          />
        </a>
      )}
      <div className="flex items-center mb-6">
        <div>
          <p className="font-semibold">{articleData?.author?.name}</p>
          <p className="text-sm text-muted-foreground">
            {(() => {
              const date = article?.published_at ? new Date(article.published_at) : null;
              if (!date || isNaN(date.getTime())) return isPreview ? 'Draft' : 'Unknown';
              const year = date.getFullYear();
              if (year > 2100) return 'Unknown';
              return format(date, 'MMMM d, yyyy');
            })()}
          </p>
        </div>
      </div>
      {/* Drafts include text the copilot pulled from the web, and this page runs
          with the author's token in storage, so markup must not carry scripts. */}
      <div className="blog-post prose max-w-none mb-8" dangerouslySetInnerHTML={{ __html: optimizeBodyImages(DOMPurify.sanitize(marked.parse(displayContent || '', { async: false })), bodyImages) }}
      />
      <ArticleSources sources={sources} />
      <div className="flex flex-wrap gap-2 mb-8">
        {articleData?.tags?.filter((tag) => tag.tag_name?.trim()).map((tag) => (
          <Badge key={tag.tag_id} variant="secondary" className='text-primary border-solid border-1 border-indigo-500'>{tag.tag_name!.trim().toUpperCase()}</Badge>
        ))}
      </div>
    </article>
  );
}

function RecommendedArticles({ slug, articleData }: { slug: string, articleData: ArticleData | null }) {
  const [recommendedArticles, setRecommendedArticles] = useState<RecommendedArticle[] | null>(null);
  const content = articleData?.article;
  

  useEffect(() => {
    const loadData = async () => {
      if (!content) {
        return;
      }
      const data = await getRecommendedArticles(content?.id);
      setRecommendedArticles(data);
    };
    loadData();
  }, [slug, content]);
  
  if (!recommendedArticles) return <RecommendedArticlesSkeleton />;
  if (recommendedArticles.length === 0) {
    return <p className="text-sm text-muted-foreground">No other articles yet.</p>;
  }

  return (
    <div className="border-t border-border/50">
      {recommendedArticles.map((article: RecommendedArticle) => {
        const imageUrl = article.image?.url || article.image_url;
        return (
          <ArticleRow
            key={article.id}
            data={{
              title: article.title,
              image: imageUrl ? { ...article.image, url: imageUrl } : null,
              dateStr: formatArticleDate(article.published_at),
              plain: '',
              slug: article.slug,
              id: article.id,
              externalUrl: externalArticleUrl(article),
              tags: [],
            }}
          />
        );
      })}
    </div>
  );
}
