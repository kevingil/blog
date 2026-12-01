import { useEffect } from 'react';
import { Link, createFileRoute } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { getPopularStats } from '@/services/stats';
import { useAdminDashboard } from '@/services/dashboard/dashboard';

export const Route = createFileRoute('/dashboard/')({
  component: DashboardIndex,
});

function DashboardIndex() {
  const { setPageTitle } = useAdminDashboard();
  const { data, isLoading, error } = useQuery({
    queryKey: ['popular-stats'],
    queryFn: () => getPopularStats(12),
  });

  useEffect(() => {
    setPageTitle("Most viewed");
  }, [setPageTitle]);

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-auto p-4 md:p-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <p className="max-w-xl text-sm text-muted-foreground">
          Counts from visits on this site, plus any Google Analytics days synced into the same records.
        </p>
        {data ? (
          <dl className="flex gap-4 text-sm">
            <div>
              <dt className="text-xs text-muted-foreground">Visitors</dt>
              <dd className="font-medium tabular-nums">{data.visitors.toLocaleString()}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Views</dt>
              <dd className="font-medium tabular-nums">{data.views.toLocaleString()}</dd>
            </div>
          </dl>
        ) : null}
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading views…</p>
      ) : error ? (
        <p className="text-sm text-destructive">Could not load view stats.</p>
      ) : (
        <ol className="divide-y divide-border overflow-hidden rounded-md border border-border bg-card">
          {(data?.articles ?? []).map((article, index) => (
            <li key={article.id} className="flex items-center gap-3 px-3 py-2">
              <span className="w-6 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                {index + 1}
              </span>
              <Link
                to="/dashboard/blog/edit/$blogSlug"
                params={{ blogSlug: article.slug }}
                className="min-w-0 flex-1 truncate text-sm font-medium hover:underline"
              >
                {article.title || article.slug}
              </Link>
              <span className="hidden text-xs text-muted-foreground sm:inline">
                {article.first_party.toLocaleString()} site
                {article.google_analytics > 0
                  ? ` · ${article.google_analytics.toLocaleString()} analytics`
                  : ""}
              </span>
              <span className="w-16 shrink-0 text-right text-sm tabular-nums">
                {article.views.toLocaleString()}
              </span>
            </li>
          ))}
          {data && data.articles.length === 0 ? (
            <li className="px-3 py-6 text-sm text-muted-foreground">
              No articles yet.
            </li>
          ) : null}
        </ol>
      )}
    </section>
  );
}
