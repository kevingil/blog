import { useEffect, useMemo } from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { getDashboard, listVisitors, type ReaderActivity, type VisitorSummary } from '@/services/stats';
import { cn } from '@/lib/utils';
import { useAdminDashboard } from '@/services/dashboard/dashboard';
import { ActivityGlobe, type GlobeHop, type GlobeMark } from '@/components/dashboard/ActivityGlobe';
import { Kpis, compared } from '@/components/dashboard/board/Kpis';
import { Pulse } from '@/components/dashboard/board/Pulse';
import { Trend } from '@/components/dashboard/board/Trend';
import { Rank } from '@/components/dashboard/board/Rank';

export const Route = createFileRoute('/dashboard/')({
  component: ActivityPage,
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

function pageLabel(label: string, path: string) {
  if (label && !label.startsWith('/')) return label;
  if (path === '/' || path === '') return 'Home';
  if (path === '/about') return 'About';
  if (path === '/blog' || path === '/blog/') return 'The blog';
  return label || path;
}

function count(value: number, one: string, many: string) {
  return `${value.toLocaleString()} ${value === 1 ? one : many}`;
}

function seenToday(value: string, now = new Date()) {
  const seen = new Date(value);
  if (Number.isNaN(seen.getTime())) return false;
  return (
    seen.getUTCFullYear() === now.getUTCFullYear() &&
    seen.getUTCMonth() === now.getUTCMonth() &&
    seen.getUTCDate() === now.getUTCDate()
  );
}

const visitorSearch = { sort: 'last_seen', order: 'desc', page: 1 } as const;

function ActivityPage() {
  const { setPageTitle } = useAdminDashboard();
  const { data, error } = useQuery({
    queryKey: ['dashboard-stats'],
    queryFn: getDashboard,
    refetchInterval: 8_000,
  });
  const { data: visitors } = useQuery({
    queryKey: ['dashboard-visitors-today'],
    queryFn: () => listVisitors({ page: 1, limit: 25, sort: 'last_seen', order: 'desc' }),
    refetchInterval: 8_000,
  });

  useEffect(() => {
    setPageTitle('Activity');
  }, [setPageTitle]);

  const marks = useMemo<GlobeMark[]>(
    () =>
      (data?.places ?? []).map((place) => ({
        latitude: place.latitude,
        longitude: place.longitude,
        place: place.place,
        live: place.live,
      })),
    [data?.places],
  );

  const hops = useMemo<GlobeHop[]>(() => {
    const located = (data?.activity ?? []).filter(
      (event) => event.latitude != null && event.longitude != null,
    );
    const sequence = [...located].reverse();
    const links: GlobeHop[] = [];
    for (let index = 1; index < sequence.length && links.length < 6; index += 1) {
      const previous = sequence[index - 1];
      const next = sequence[index];
      if (previous.place && previous.place === next.place) continue;
      links.push({
        from: { latitude: previous.latitude as number, longitude: previous.longitude as number },
        to: { latitude: next.latitude as number, longitude: next.longitude as number },
      });
    }
    return links;
  }, [data?.activity]);

  const places = (data?.places ?? []).map((row) => ({
    key: row.place,
    title: row.place,
    meta: row.live ? 'active now' : undefined,
    primary: `${row.opens.toLocaleString()} / ${row.readers.toLocaleString()}`,
  }));

  const latest = (data?.activity ?? []).map((event, index) => ({
    key: `${event.seen_at}-${index}`,
    title: opened(event),
    meta: event.place ?? 'No time zone',
    primary: clock(event.seen_at),
    secondary: event.live ? 'active' : undefined,
    live: event.live,
  }));

  const today = (visitors?.visitors ?? []).filter((visitor) => seenToday(visitor.last_seen));

  const summary = data?.summary;

  return (
    <section className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-3 md:p-4">
      {error ? <p className="text-sm text-destructive">Activity did not load.</p> : null}

      {/* Now: the map, with today's pulse on the left and today's visitors on the right. */}
      <div className="relative h-[260px] shrink-0 overflow-hidden border border-border bg-[#070b10] md:h-[340px] lg:h-[420px]">
        {/* The globe centres in the space the side panels leave open. */}
        <div className="absolute inset-y-0 left-0 right-0 lg:left-[20.5rem] 2xl:right-[18.5rem]">
          <ActivityGlobe marks={marks} hops={hops} />
        </div>
        {summary ? (
          <Pulse
            summary={summary}
            hours={data?.hours ?? []}
            className="absolute inset-y-3 left-3 z-10 hidden w-[19rem] lg:flex"
          />
        ) : (
          <p className="absolute left-3 top-3 z-10 text-sm text-muted-foreground">Loading activity</p>
        )}
        <VisitorsToday
          visitors={today}
          className="absolute inset-y-3 right-3 z-10 hidden w-[17rem] 2xl:flex"
        />
      </div>
      {summary ? <Kpis summary={summary} className="lg:hidden" /> : null}
      <div className="lg:hidden">
        <Trend title="Last 24 hours" points={data?.hours ?? []} stamp="hour" />
      </div>

      {/* Over time and where. */}
      <div className="grid gap-3 lg:h-[16rem] lg:grid-cols-3">
        <Trend title="Last 14 days" points={data?.days ?? []} stamp="day" className="lg:col-span-2" />
        <Rank title="Places, 14 days" aside="opens / readers" className="overflow-hidden" empty="No time zones recorded." rows={places.slice(0, 8)} />
      </div>

      {/* What people read and how they got there. */}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Rank
          title="Articles"
          className="md:col-span-2"
          aside={
            summary
              ? `${count(summary.views_today, 'view', 'views')} today, ${compared(summary.views_today, summary.views_yesterday)}`
              : undefined
          }
          empty="No articles yet."
          rows={(data?.articles ?? []).map((row) => ({
            key: row.id,
            title: row.title || row.slug,
            meta: `${count(row.views_today, 'view', 'views')} today`,
            primary: count(row.views, 'view', 'views'),
            secondary: `${row.first_party} site, ${row.google_analytics} analytics`,
          }))}
        />
        <Rank
          title="Pages today"
          empty="No pages opened today."
          rows={(data?.pages ?? []).map((row) => ({
            key: row.path + row.label,
            title: pageLabel(row.label, row.path),
            meta: row.path,
            primary: count(row.opens, 'open', 'opens'),
            secondary: count(row.readers, 'reader', 'readers'),
          }))}
        />
        <LatestOpens rows={latest} className="min-h-0" />
      </div>

      <VisitorsToday visitors={today} className="2xl:hidden" />
    </section>
  );
}

function LatestOpens({
  rows,
  className,
}: {
  rows: Array<{
    key: string;
    title: string;
    meta: string;
    primary: string;
    live: boolean;
  }>;
  className?: string;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col border border-border bg-card', className)}>
      <h2 className="border-b border-border px-3 py-2 text-sm">Latest opens</h2>
      {rows.length === 0 ? (
        <p className="px-3 py-3 text-sm text-muted-foreground">Nothing has opened yet.</p>
      ) : (
        <ol className="min-h-0 flex-1 overflow-auto py-1">
          {rows.map((row) => (
            <li key={row.key} className="grid grid-cols-[0.5rem_1fr_auto] items-baseline gap-2 px-3 py-1.5 text-sm">
              <span
                className={
                  row.live
                    ? 'size-1.5 self-center rounded-full bg-[#f6f1e6]'
                    : 'size-1.5 self-center rounded-full bg-muted-foreground/30'
                }
              />
              <span className="min-w-0">
                <span className="block truncate">{row.title}</span>
                <span className="block truncate text-xs text-muted-foreground">{row.meta}</span>
              </span>
              <span className="tabular-nums text-xs text-muted-foreground">{row.primary}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function VisitorsToday({
  visitors,
  className,
}: {
  visitors: VisitorSummary[];
  className?: string;
}) {
  return (
    <Link
      to="/dashboard/visitors"
      search={visitorSearch}
      className={cn(
        'flex min-w-0 flex-col border border-border/60 bg-[#070b10]/75 backdrop-blur-sm outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      <h2 className="border-b border-border/60 px-3 py-2 text-xs text-muted-foreground underline decoration-dotted underline-offset-2">
        Visitors today
      </h2>
      {visitors.length === 0 ? (
        <p className="px-3 py-3 text-xs text-muted-foreground">No visitors today.</p>
      ) : (
        <ol className="min-h-0 flex-1 overflow-hidden py-1">
          {visitors.slice(0, 9).map((visitor) => (
            <li key={visitor.id} className="grid grid-cols-[1fr_auto] items-baseline gap-2 px-3 py-1 text-xs">
              <span className="min-w-0">
                <span className="block truncate">{visitor.place || visitor.id.slice(0, 8)}</span>
                <span className="block truncate text-muted-foreground">
                  {visitor.last_path ? pageLabel(visitor.last_path, visitor.last_path) : 'No page'}
                </span>
              </span>
              <span className="tabular-nums text-muted-foreground">{clock(visitor.last_seen)}</span>
            </li>
          ))}
        </ol>
      )}
    </Link>
  );
}
