import { Link } from "@tanstack/react-router";

import type { DashboardSummary } from "@/services/stats";
import { cn } from "@/lib/utils";

type Kpi = {
  label: string;
  value: number;
  detail: string;
  visitors?: boolean;
};

export function compared(value: number, before: number) {
  const delta = value - before;
  if (delta === 0) return "same as yesterday";
  const sign = delta > 0 ? "+" : "";
  return `${sign}${delta} vs yesterday`;
}

export function Kpis({ summary, className }: { summary: DashboardSummary; className?: string }) {
  const items: Kpi[] = [
    { label: "Active", value: summary.active, detail: "last 15 minutes" },
    { label: "Opens today", value: summary.opens_today, detail: compared(summary.opens_today, summary.opens_yesterday) },
    {
      label: "Readers today",
      value: summary.readers_today,
      detail: compared(summary.readers_today, summary.readers_yesterday),
      visitors: true,
    },
    { label: "New readers", value: summary.new_today, detail: compared(summary.new_today, summary.new_yesterday) },
    { label: "Returning", value: summary.returning_today, detail: "opened today, first seen earlier" },
    {
      label: "Article views",
      value: summary.views_today,
      detail: `${compared(summary.views_today, summary.views_yesterday)}. ${summary.views_site} on site, ${summary.views_analytics} from analytics`,
    },
  ];

  return (
    <dl className={cn("grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6", className)}>
      {items.map((item) => (
        <div
          key={item.label}
          className={cn(
            "relative min-w-0 border border-border bg-card px-3 py-2",
            item.visitors && "cursor-pointer hover:bg-muted/40",
          )}
        >
          {item.visitors ? (
            <Link
              to="/dashboard/visitors"
              search={{ sort: "visits", order: "desc", page: 1 }}
              aria-label={`${item.label}, ${item.value.toLocaleString()}. Open the visitor list.`}
              className="absolute inset-0 z-10 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            />
          ) : null}
          <dt className={cn("truncate text-xs text-muted-foreground", item.visitors && "underline decoration-dotted underline-offset-2")}>
            {item.label}
          </dt>
          <dd className="font-wordmark text-3xl leading-none tabular-nums">{item.value.toLocaleString()}</dd>
          <p className="mt-1 line-clamp-2 text-xs leading-snug text-muted-foreground">{item.detail}</p>
        </div>
      ))}
    </dl>
  );
}
