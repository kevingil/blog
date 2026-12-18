import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAdminDashboard } from "@/services/dashboard/dashboard";
import {
  getVisitor,
  listVisitors,
  type VisitorEvent,
  type VisitorOrder,
  type VisitorSort,
  type VisitorSummary,
} from "@/services/stats";

const PAGE_SIZE = 25;

const SORTS: { id: VisitorSort; label: string }[] = [
  { id: "visits", label: "Visits" },
  { id: "days", label: "Days" },
  { id: "first_seen", label: "First seen" },
  { id: "last_seen", label: "Last seen" },
];

type VisitorSearch = {
  sort: VisitorSort;
  order: VisitorOrder;
  page: number;
  q?: string;
  date?: string;
};

function dateIsUtcDay(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function visitorSearch(search: Record<string, unknown>): VisitorSearch {
  const sort = search.sort;
  const order = search.order;
  const page = Number(search.page);
  const q = typeof search.q === "string" ? search.q.trim() : "";
  const date = typeof search.date === "string" ? search.date : "";
  return {
    sort:
      sort === "visits" || sort === "days" || sort === "first_seen" || sort === "last_seen"
        ? sort
        : "visits",
    order: order === "asc" ? "asc" : "desc",
    page: Number.isInteger(page) && page > 0 ? page : 1,
    ...(q ? { q } : {}),
    ...(dateIsUtcDay(date) ? { date } : {}),
  };
}

export const Route = createFileRoute("/dashboard/visitors")({
  validateSearch: visitorSearch,
  component: VisitorsPage,
});

function when(value: string) {
  return new Date(value).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function shortId(id: string) {
  return id.slice(0, 8);
}

function screenName(name: string) {
  if (name === "small") return "Small screen";
  if (name === "medium") return "Medium screen";
  if (name === "wide") return "Wide screen";
  return name;
}

function count(value: number, one: string, many: string) {
  return `${value.toLocaleString()} ${value === 1 ? one : many}`;
}

function VisitorsPage() {
  const { setPageTitle } = useAdminDashboard();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [queryDraft, setQueryDraft] = useState(search.q ?? "");

  useEffect(() => {
    setPageTitle("Visitors");
  }, [setPageTitle]);

  useEffect(() => {
    setQueryDraft(search.q ?? "");
  }, [search.q]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      const next = queryDraft.trim();
      if (next === (search.q ?? "")) return;
      void navigate({
        search: {
          ...search,
          page: 1,
          ...(next ? { q: next } : { q: undefined }),
        },
      });
    }, 250);
    return () => window.clearTimeout(handle);
  }, [navigate, queryDraft, search]);

  const { data, error, isLoading } = useQuery({
    queryKey: ["visitors", search.sort, search.order, search.page, search.q ?? "", search.date ?? ""],
    queryFn: () =>
      listVisitors({
        page: search.page,
        limit: PAGE_SIZE,
        sort: search.sort,
        order: search.order,
        q: search.q,
        date: search.date,
      }),
  });

  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / (data?.limit || PAGE_SIZE)));

  function sortBy(column: VisitorSort) {
    const order: VisitorOrder =
      search.sort === column && search.order === "desc" ? "asc" : "desc";
    void navigate({ search: { ...search, sort: column, order, page: 1 } });
  }

  function setPage(page: number) {
    void navigate({ search: { ...search, page } });
  }

  function showRecent() {
    void navigate({ search: { ...search, sort: "last_seen", order: "desc", page: 1 } });
  }

  function showMostViews() {
    void navigate({ search: { ...search, sort: "visits", order: "desc", page: 1 } });
  }

  function setDate(date: string) {
    void navigate({
      search: {
        ...search,
        page: 1,
        ...(date ? { date } : { date: undefined }),
      },
    });
  }

  const recent = search.sort === "last_seen" && search.order === "desc";
  const mostViews = search.sort === "visits" && search.order === "desc";
  const filtered = Boolean(search.q || search.date);

  return (
    <section className="flex h-full min-h-0 flex-col gap-3 overflow-auto p-3 md:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <Link to="/dashboard" className="text-xs text-muted-foreground hover:text-foreground">
            Activity
          </Link>
          <h2 className="text-sm">Visitors</h2>
          <p className="text-xs text-muted-foreground">
            {isLoading ? "Loading visitors" : count(total, "reader", "readers")}. Days are distinct UTC dates with an open.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={queryDraft}
            onChange={(event) => setQueryDraft(event.target.value)}
            placeholder="Search place, path, or id"
            aria-label="Search visitors"
            className="h-8 w-56 rounded-none border-border bg-card px-2 text-xs shadow-none md:text-xs"
          />
          <Input
            type="date"
            value={search.date ?? ""}
            onChange={(event) => setDate(event.target.value)}
            aria-label="Opens on this UTC date"
            className="h-8 w-36 rounded-none border-border bg-card px-2 text-xs shadow-none md:text-xs"
          />
          <Button type="button" size="sm" variant={recent ? "default" : "outline"} onClick={showRecent}>
            Recent
          </Button>
          <Button
            type="button"
            size="sm"
            variant={mostViews ? "default" : "outline"}
            onClick={showMostViews}
          >
            Most views
          </Button>
        </div>
      </div>
      {error ? <p className="text-sm text-destructive">Visitors did not load.</p> : null}
      <div className="min-w-0 border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Visitor</TableHead>
              <TableHead>Place</TableHead>
              {SORTS.map((column) => (
                <TableHead
                  key={column.id}
                  aria-sort={
                    search.sort === column.id
                      ? search.order === "asc"
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                >
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-left hover:text-foreground"
                    onClick={() => sortBy(column.id)}
                  >
                    {column.label}
                    {search.sort === column.id ? (search.order === "asc" ? "↑" : "↓") : null}
                  </button>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {(data?.visitors ?? []).map((visitor) => (
              <TableRow
                key={visitor.id}
                tabIndex={0}
                role="button"
                aria-label={`Open visitor ${visitor.id}`}
                className="cursor-pointer"
                onClick={() => setSelectedId(visitor.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setSelectedId(visitor.id);
                  }
                }}
              >
                <TableCell>
                  <span className="block font-mono text-xs">{shortId(visitor.id)}</span>
                  {visitor.last_path ? (
                    <span className="block max-w-56 truncate text-xs text-muted-foreground">
                      {visitor.last_path}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="text-muted-foreground">{visitor.place ?? "—"}</TableCell>
                <TableCell className="tabular-nums">{visitor.visits.toLocaleString()}</TableCell>
                <TableCell className="tabular-nums">{visitor.days.toLocaleString()}</TableCell>
                <TableCell className="text-muted-foreground">{when(visitor.first_seen)}</TableCell>
                <TableCell className="text-muted-foreground">{when(visitor.last_seen)}</TableCell>
              </TableRow>
            ))}
            {!isLoading && !error && (data?.visitors.length ?? 0) === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-muted-foreground">
                  {filtered ? "No visitors match." : "No visitors yet."}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Page {Math.min(search.page, totalPages)} of {totalPages}
        </p>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={search.page <= 1}
            onClick={() => setPage(search.page - 1)}
          >
            Previous
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={search.page >= totalPages}
            onClick={() => setPage(search.page + 1)}
          >
            Next
          </Button>
        </div>
      </div>
      <VisitorSheet visitorId={selectedId} onOpenChange={(open) => !open && setSelectedId(null)} />
    </section>
  );
}

function VisitorSheet({
  visitorId,
  onOpenChange,
}: {
  visitorId: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { data, error, isLoading } = useQuery({
    queryKey: ["visitor", visitorId],
    queryFn: () => getVisitor(visitorId as string),
    enabled: visitorId != null,
  });

  return (
    <Sheet open={visitorId != null} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-lg">
        <SheetHeader className="pr-10">
          <SheetTitle>Visitor</SheetTitle>
          <SheetDescription className="font-mono text-xs break-all">
            {data?.visitor.id ?? visitorId}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 px-4 pb-6">
          {isLoading ? <p className="text-sm text-muted-foreground">Loading visitor</p> : null}
          {error ? <p className="text-sm text-destructive">This visitor did not load.</p> : null}
          {data ? <VisitorProfileBody visitor={data.visitor} events={data.events} /> : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function VisitorProfileBody({
  visitor,
  events,
}: {
  visitor: VisitorSummary;
  events: VisitorEvent[];
}) {
  const located =
    visitor.latitude != null && visitor.longitude != null
      ? `${visitor.latitude.toFixed(2)}, ${visitor.longitude.toFixed(2)}`
      : null;

  return (
    <>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <Fact label="Visits" value={visitor.visits.toLocaleString()} />
        <Fact label="Days" value={visitor.days.toLocaleString()} />
        <Fact label="First seen" value={when(visitor.first_seen)} />
        <Fact label="Last seen" value={when(visitor.last_seen)} />
        <Fact label="Place" value={visitor.place ?? "—"} />
        <Fact label="Coordinates" value={located ?? "—"} />
      </dl>
      <p className="text-sm">
        <span className="block text-xs text-muted-foreground">Last path</span>
        <span className="break-all">{visitor.last_path ?? "—"}</span>
      </p>
      <div>
        <h3 className="mb-2 text-sm">Opens</h3>
        {events.length < visitor.visits ? (
          <p className="mb-2 text-xs text-muted-foreground">
            Latest {events.length.toLocaleString()} of {visitor.visits.toLocaleString()} opens.
          </p>
        ) : null}
        {events.length === 0 ? (
          <p className="text-sm text-muted-foreground">No opens recorded.</p>
        ) : (
          <ol className="border border-border">
            {events.map((event) => (
              <li key={event.id} className="border-b border-border px-3 py-2 text-sm last:border-b-0">
                <EventTitle event={event} />
                <p className="text-xs text-muted-foreground">{eventMeta(event)}</p>
                <p className="truncate text-xs text-muted-foreground">{event.path}</p>
              </li>
            ))}
          </ol>
        )}
      </div>
    </>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 border border-border px-2 py-1.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate tabular-nums">{value}</dd>
    </div>
  );
}

function EventTitle({ event }: { event: VisitorEvent }) {
  const label = event.title || event.article_slug || event.path;
  if (!event.article_slug) return <span className="block truncate">{label}</span>;
  return (
    <Link
      to="/blog/$blogSlug"
      params={{ blogSlug: event.article_slug }}
      className="block truncate underline-offset-2 hover:underline"
    >
      {label}
    </Link>
  );
}

function eventMeta(event: VisitorEvent) {
  const parts = [when(event.seen_at)];
  if (event.place) parts.push(event.place);
  if (event.referrer) parts.push(event.referrer);
  if (event.screen) parts.push(screenName(event.screen));
  return parts.join(" · ");
}
