import { Suspense } from 'react';
import ArticlesList, { ArticlesSkeleton } from '@/components/blog/ArticleList';
import { glassCardClass } from '@/components/blog/ArticleRow';
import { createFileRoute } from '@tanstack/react-router';
import { cn } from '@/lib/utils';

export const Route = createFileRoute('/_publicLayout/blog/')({
  component: ArticlesPage,
});

export default function ArticlesPage() {
  return (
    <div className="py-8">
      <div className={cn("mx-auto max-w-4xl p-5 sm:p-8", glassCardClass)}>
        <h1 className="mb-6 text-3xl font-bold">Blog</h1>
        <Suspense fallback={<ArticlesSkeleton />}>
          <ArticlesList pagination={true} />
        </Suspense>
      </div>
    </div>
  );
}
