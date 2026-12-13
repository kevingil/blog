import { useEffect, useMemo } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { getDashboard, type ReaderActivity } from '@/services/stats';
import { useAdminDashboard } from '@/services/dashboard/dashboard';
import { ActivityGlobe, type GlobeHop, type GlobeMark } from '@/components/dashboard/ActivityGlobe';
import { Kpis } from '@/components/dashboard/board/Kpis';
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
    meta: row.live ? 'active' : undefined,
    primary: count(row.opens, 'open', 'opens'),
    secondary: count(row.readers, 'reader', 'readers'),
  }));

  return (
    <section className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-3 md:p-4">
      {error ? <p className="text-sm text-destructive">Activity did not load.</p> : null}
      <div className="relative h-[280px] shrink-0 overflow-hidden border border-border bg-[#070b10] md:h-[360px]">
        <ActivityGlobe marks={marks} hops={hops} />
        {data ? (
          <Kpis
            summary={data.summary}
            overlay
            className="absolute left-3 top-3 z-10 hidden w-[27rem] max-w-[calc(100%-1.5rem)] lg:grid"
          />
        ) : (
          <p className="absolute left-3 top-3 z-10 text-sm text-muted-foreground">Loading activity</p>
        )}
        {places.length > 0 ? (
          <div className="absolute bottom-3 right-3 z-10 hidden w-64 border border-border/60 bg-[#070b10]/80 backdrop-blur-sm xl:block">
            <h2 className="border-b border-border/60 px-2.5 py-1.5 text-xs text-muted-foreground">Places, 14 days</h2>
            <ol className="py-0.5">
              {places.slice(0, 5).map((row) => (
                <li key={row.key} className="flex items-baseline justify-between gap-2 px-2.5 py-1 text-xs">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span
                      className={
                        row.meta ? 'size-1.5 shrink-0 rounded-full bg-[#f6f1e6]' : 'size-1.5 shrink-0 rounded-full bg-muted-foreground/40'
                      }
                    />
                    <span className="truncate">{row.title}</span>
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{row.primary}</span>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
      </div>
      {data ? <Kpis summary={data.summary} className="lg:hidden" /> : null}
      <div className="grid gap-3 lg:grid-cols-2">
        <Trend title="Last 24 hours" points={data?.hours ?? []} stamp="hour" />
        <Trend title="Last 14 days" points={data?.days ?? []} stamp="day" />
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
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
        <Rank
          title="Articles"
          empty="No articles yet."
          rows={(data?.articles ?? []).map((row) => ({
            key: row.id,
            title: row.title || row.slug,
            meta: `${count(row.views_today, 'view', 'views')} today`,
            primary: count(row.views, 'view', 'views'),
            secondary: `${row.first_party} site, ${row.google_analytics} analytics`,
          }))}
        />
        <div className="flex min-w-0 flex-col gap-3">
          <div className="xl:hidden">
            <Rank title="Places, 14 days" empty="No time zones recorded." rows={places} />
          </div>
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
      <Rank
        title="Latest opens"
        empty="Nothing has opened yet."
        rows={(data?.activity ?? []).map((event, index) => ({
          key: `${event.seen_at}-${index}`,
          title: opened(event),
          meta: event.place ?? 'No time zone',
          primary: clock(event.seen_at),
          secondary: event.live ? 'active' : undefined,
        }))}
      />
    </section>
  );
}
