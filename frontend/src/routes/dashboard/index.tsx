import { useEffect, useMemo } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { getPopularStats, type ReaderActivity } from '@/services/stats';
import { useAdminDashboard } from '@/services/dashboard/dashboard';
import { ActivityGlobe, type GlobeHop, type GlobeMark } from '@/components/dashboard/ActivityGlobe';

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

function ActivityPage() {
  const { setPageTitle } = useAdminDashboard();
  const { data, error } = useQuery({
    queryKey: ['popular-stats'],
    queryFn: () => getPopularStats(8),
    refetchInterval: 8_000,
  });

  useEffect(() => {
    setPageTitle('Activity');
  }, [setPageTitle]);

  const marks = useMemo<GlobeMark[]>(() => {
    return (data?.places ?? []).map((place) => ({
      latitude: place.latitude,
      longitude: place.longitude,
      place: place.place,
      live: place.live,
    }));
  }, [data?.places]);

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

  const activity = data?.activity ?? [];

  return (
    <section className="relative h-full min-h-0 overflow-hidden bg-[#070b10]">
      <ActivityGlobe marks={marks} hops={hops} />
      <div className="pointer-events-none absolute left-5 top-4 z-10">
        <p className="font-wordmark text-7xl leading-none text-[#f4f7fb]">
          {data ? data.active : '–'}
        </p>
        <p className="mt-1 text-sm text-[#d5deea]">active now</p>
        <p className="mt-3 text-sm text-[#8ea0b5]">
          {data ? `${data.opened_today} opened today` : 'Loading activity'}
        </p>
        {error ? <p className="mt-2 text-sm text-red-300">Activity did not load.</p> : null}
      </div>
      <ol className="absolute inset-x-0 bottom-0 z-10 flex gap-px overflow-x-auto bg-[#070b10]/75">
        {activity.map((event, index) => (
          <li
            key={`${event.seen_at}-${event.path}-${index}`}
            className={`min-w-44 shrink-0 px-4 py-3 ${event.live ? 'bg-white/10' : ''}`}
          >
            <p className="tabular-nums text-xs text-[#8ea0b5]">{clock(event.seen_at)}</p>
            <p className="text-sm text-[#f4f7fb]">{event.place ?? 'No time zone'}</p>
            <p className="truncate font-wordmark text-lg leading-tight text-[#f4f7fb]">{opened(event)}</p>
          </li>
        ))}
        {data && activity.length === 0 ? (
          <li className="px-4 py-3 text-sm text-[#8ea0b5]">Nothing has opened yet.</li>
        ) : null}
      </ol>
    </section>
  );
}
