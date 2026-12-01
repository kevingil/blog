import { useEffect } from 'react';
import { Link, createFileRoute } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { getPopularStats, type ReaderPlace } from '@/services/stats';
import { useAdminDashboard } from '@/services/dashboard/dashboard';
import { ReaderGlobe } from '@/components/dashboard/ReaderGlobe';

export const Route = createFileRoute('/dashboard/')({
  component: DashboardIndex,
});

function when(value: string, live: boolean) {
  if (live) return "now";
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60000);
  if (minutes < 60) return `${Math.max(minutes, 1)} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours} hr ago`;
  return `${Math.round(hours / 24)} d ago`;
}

function DashboardIndex() {
  const { setPageTitle } = useAdminDashboard();
  const { data, isLoading, error } = useQuery({
    queryKey: ['popular-stats'],
    queryFn: () => getPopularStats(8),
    refetchInterval: 30_000,
  });

  useEffect(() => {
    setPageTitle("Readers");
  }, [setPageTitle]);

  const places: ReaderPlace[] = data?.places ?? [];

  return (
    <section className="flex h-full min-h-0 flex-col gap-2 p-3 md:p-5 lg:flex-row lg:items-center">
      <div className="min-h-[280px] min-w-0 flex-1 lg:h-full">
        {isLoading ? (
          <div className="h-full min-h-[320px]" />
        ) : (
          <ReaderGlobe places={places} />
        )}
      </div>
      <aside className="flex w-full shrink-0 flex-col justify-end gap-8 lg:w-64 lg:pb-6">
        {error ? (
          <p className="text-sm text-destructive">The reader map did not load.</p>
        ) : !data ? (
          <p className="text-sm text-muted-foreground">Loading readers</p>
        ) : (
          <>
            <div className="font-wordmark text-foreground">
              <p className="text-5xl leading-none">{(data?.visitors ?? 0).toLocaleString()}</p>
              <p className="mt-2 text-lg leading-snug">
                {(data?.visitors ?? 0) === 1 ? "reader" : "readers"}
              </p>
              <p className="mt-4 max-w-[16rem] text-sm leading-relaxed text-muted-foreground">
                Lights sit where a reader’s clock is set.
                {places.some((place) => place.live)
                  ? " A bright light was here in the last 15 minutes."
                  : ""}
              </p>
            </div>
            {places.length > 0 ? (
              <ul className="space-y-2 text-sm">
                {places.slice(0, 6).map((place) => (
                  <li key={`${place.place}-${place.latitude}`} className="flex items-baseline justify-between gap-3">
                    <span>{place.place}</span>
                    <span className="tabular-nums text-muted-foreground">{when(place.last_seen, place.live)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="max-w-[16rem] text-sm leading-relaxed text-muted-foreground">
                No lights yet. A visit to the public site places one.
              </p>
            )}
            <ol className="space-y-3">
              {(data?.articles ?? []).filter((article) => article.views > 0).map((article) => (
                <li key={article.id}>
                  <Link
                    to="/dashboard/blog/edit/$blogSlug"
                    params={{ blogSlug: article.slug }}
                    className="font-wordmark text-base leading-snug hover:underline"
                  >
                    {article.title || article.slug}
                  </Link>
                  <p className="tabular-nums text-sm text-muted-foreground">
                    {article.views.toLocaleString()} {article.views === 1 ? "view" : "views"}
                  </p>
                </li>
              ))}
            </ol>
          </>
        )}
      </aside>
    </section>
  );
}
