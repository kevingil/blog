import { Link } from "@tanstack/react-router";

import type { DashboardSummary } from "@/services/stats";
import { cn } from "@/lib/utils";

type Kpi = {
  label: string;
  value: number;
  detail: string;
  visitors?: boolean;
};

function compared(value: number, before: number) {
  const delta = value - before;
  if (delta === 0) return "same as yesterday";
  const sign = delta > 0 ? "+" : "";
  return `${sign}${delta} vs yesterday`;
}

export function Kpis({
  summary,
  overlay = false,
  className,
}: {
  summary: DashboardSummary;
  /** Sits on top of the map: smaller tiles on a translucent backing. */
  overlay?: boolean;
  className?: string;
}) {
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
      detail: overlay
        ? compared(summary.views_today, summary.views_yesterday)
        : `${compared(summary.views_today, summary.views_yesterday)}. ${summary.views_site} on site, ${summary.views_analytics} from analytics`,
    },
  ];

  return (
    <dl
      className={cn(
        overlay ? "grid grid-cols-3 gap-px border border-border/60 bg-border/60" : "grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6",
        className,
      )}
    >
      {items.map((item) => (
        <div
          key={item.label}
          title={overlay ? item.detail : undefined}
          className={cn(
            "relative min-w-0",
            overlay ? "bg-[#070b10]/80 px-2.5 py-1.5 backdrop-blur-sm" : "border border-border bg-card px-3 py-2",
            item.visitors && (overlay ? "cursor-pointer hover:bg-[#121a24]/90" : "cursor-pointer hover:bg-muted/40"),
          )}
        >
          {item.visitors ? (
            <Link
              to="/dashboard/visitors"
              aria-label={`${item.label}, ${item.value.toLocaleString()}. Open the visitor list.`}
              className="absolute inset-0 z-10 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            />
          ) : null}
          <dt className={cn("truncate text-xs text-muted-foreground", item.visitors && "underline decoration-dotted underline-offset-2")}>
            {item.label}
          </dt>
          <dd className={cn("font-wordmark leading-none tabular-nums", overlay ? "text-2xl" : "text-3xl")}>
            {item.value.toLocaleString()}
          </dd>
          <p
            className={cn(
              "mt-1 text-muted-foreground",
              overlay ? "truncate text-[11px] leading-tight" : "line-clamp-2 text-xs leading-snug",
            )}
          >
            {item.detail}
          </p>
        </div>
      ))}
    </dl>
  );
}
