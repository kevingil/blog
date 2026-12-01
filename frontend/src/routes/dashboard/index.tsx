import { useEffect } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { getPopularStats, type ReaderActivity, type ReaderPlace } from '@/services/stats';
import { useAdminDashboard } from '@/services/dashboard/dashboard';
import { ReaderGlobe } from '@/components/dashboard/ReaderGlobe';

export const Route = createFileRoute('/dashboard/')({
  component: DashboardIndex,
});

function clock(value: string) {
  return new Date(value).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function opened(event: ReaderActivity) {
  if (event.title) return event.title;
  if (event.path === '/' || event.path === '') return 'Home';
  if (event.path === '/about') return 'About';
  if (event.path === '/blog' || event.path === '/blog/') return 'The blog';
  return event.path;
}

function DashboardIndex() {
  const { setPageTitle } = useAdminDashboard();
  const { data, isLoading, error } = useQuery({
    queryKey: ['popular-stats'],
    queryFn: () => getPopularStats(8),
    refetchInterval: 8_000,
  });

  useEffect(() => {
    setPageTitle('Activity');
  }, [setPageTitle]);

  const places: ReaderPlace[] = data?.places ?? [];
  const activity = data?.activity ?? [];

  return (
    <section className="flex h-full min-h-0 flex-col px-3 py-3 md:px-5">
      <div className="mb-2 flex flex-wrap gap-x-8 gap-y-1 text-sm">
        <p>
          <span className="font-wordmark text-2xl tabular-nums">{data ? data.active : '–'}</span>
          <span className="ml-2 text-muted-foreground">active</span>
        </p>
        <p>
          <span className="font-wordmark text-2xl tabular-nums">{data ? data.opened_today : '–'}</span>
          <span className="ml-2 text-muted-foreground">opened today</span>
        </p>
        <p>
          <span className="font-wordmark text-2xl tabular-nums">{data ? data.visitors : '–'}</span>
          <span className="ml-2 text-muted-foreground">readers</span>
        </p>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
        <div className="min-h-[280px] min-w-0 flex-1">
          {isLoading ? <div className="h-full min-h-[280px]" /> : <ReaderGlobe places={places} />}
        </div>
        <aside className="flex min-h-0 w-full shrink-0 flex-col lg:w-80">
          {error ? (
            <p className="text-sm text-destructive">Activity did not load.</p>
          ) : (
            <ol className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
              {activity.map((event, index) => (
                <li key={`${event.seen_at}-${event.path}-${index}`} className="grid grid-cols-[4.5rem_1fr] gap-x-3 text-sm">
                  <time className="tabular-nums text-muted-foreground" dateTime={event.seen_at}>
                    {clock(event.seen_at)}
                  </time>
                  <div className="min-w-0">
                    <p className={event.live ? 'text-foreground' : 'text-muted-foreground'}>
                      {event.place ?? 'No time zone'}
                    </p>
                    <p className="truncate font-wordmark text-base leading-snug">{opened(event)}</p>
                  </div>
                </li>
              ))}
              {data && activity.length === 0 ? (
                <li className="text-sm text-muted-foreground">Nothing has opened yet.</li>
              ) : null}
            </ol>
          )}
        </aside>
      </div>
    </section>
  );
}
