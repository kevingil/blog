import { useEffect, useMemo } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { getDashboard, type ReaderActivity } from '@/services/stats';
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

function screenName(name: string) {
  if (name === 'small') return 'Small screen';
  if (name === 'medium') return 'Medium screen';
  if (name === 'wide') return 'Wide screen';
  return name;
}

function ActivityPage() {
  const { setPageTitle } = useAdminDashboard();
  const { data, error } = useQuery({
    queryKey: ['dashboard-stats'],
    queryFn: getDashboard,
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

  const summary = data?.summary;

  return (
    <section className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-3 md:p-4">
      {error ? <p className="text-sm text-destructive">Activity did not load.</p> : null}

      {/* Now: the map, with today's pulse on the left and the live feed on the right. */}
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
        {latest.length > 0 ? (
          <div className="absolute inset-y-3 right-3 z-10 hidden w-[17rem] flex-col border border-border/60 bg-[#070b10]/75 backdrop-blur-sm 2xl:flex">
            <h2 className="border-b border-border/60 px-3 py-2 text-xs text-muted-foreground">Latest opens</h2>
            <ol className="min-h-0 flex-1 overflow-hidden py-1">
              {latest.slice(0, 9).map((row) => (
                <li key={row.key} className="grid grid-cols-[0.5rem_1fr_auto] items-baseline gap-2 px-3 py-1 text-xs">
                  <span
                    className={
                      row.live
                        ? 'size-1.5 self-center rounded-full bg-[#f6f1e6]'
                        : 'size-1.5 self-center rounded-full bg-muted-foreground/30'
                    }
                  />
                  <span className="min-w-0">
                    <span className="block truncate">{row.title}</span>
                    <span className="block truncate text-muted-foreground">{row.meta}</span>
                  </span>
                  <span className="tabular-nums text-muted-foreground">{row.primary}</span>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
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
        <div className="flex min-w-0 flex-col gap-3">
          <Rank
            title="Sources today"
            empty="No opens today."
            rows={(data?.sources ?? []).map((row) => ({
              key: row.name,
              title: row.name,
              primary: `${row.opens}`,
            }))}
          />
          <Rank
            title="Screens today"
            empty="No screen sizes yet."
            rows={(data?.screens ?? []).map((row) => ({
              key: row.name,
              title: screenName(row.name),
              primary: `${row.opens}`,
            }))}
          />
        </div>
      </div>

      <Rank title="Latest opens" className="2xl:hidden" empty="Nothing has opened yet." rows={latest} />
    </section>
  );
}
