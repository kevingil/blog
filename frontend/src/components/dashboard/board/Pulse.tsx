import { Link } from "@tanstack/react-router";

import type { CountPoint, DashboardSummary } from "@/services/stats";
import { cn } from "@/lib/utils";
import { compared } from "./Kpis";
import { Trend } from "./Trend";

/** Today at a glance, laid over the left edge of the map. */
export function Pulse({
  summary,
  hours,
  className,
}: {
  summary: DashboardSummary;
  hours: CountPoint[];
  className?: string;
}) {
  const cells = [
    { label: "Opens today", value: summary.opens_today, detail: compared(summary.opens_today, summary.opens_yesterday) },
    {
      label: "Readers today",
      value: summary.readers_today,
      detail: compared(summary.readers_today, summary.readers_yesterday),
      visitors: true,
    },
    { label: "New readers", value: summary.new_today, detail: compared(summary.new_today, summary.new_yesterday) },
    { label: "Returning", value: summary.returning_today, detail: "first seen earlier" },
  ];

  return (
    <div className={cn("flex flex-col border border-border/60 bg-[#070b10]/75 backdrop-blur-sm", className)}>
      <div className="px-3 pb-2 pt-2.5">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className={cn("size-1.5 rounded-full", summary.active > 0 ? "bg-[#f6f1e6]" : "bg-muted-foreground/40")} />
          Active now
        </p>
        <p className="font-wordmark text-5xl leading-none tabular-nums">{summary.active.toLocaleString()}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {summary.active === 1 ? "reader" : "readers"} in the last 15 minutes
        </p>
      </div>
      <dl className="grid grid-cols-2 border-t border-border/60">
        {cells.map((cell, index) => (
          <div
            key={cell.label}
            className={cn(
              "relative min-w-0 px-3 py-2",
              index % 2 === 1 && "border-l border-border/60",
              index > 1 && "border-t border-border/60",
              cell.visitors && "hover:bg-white/5",
            )}
          >
            {cell.visitors ? (
              <Link
                to="/dashboard/visitors"
                search={{ sort: "visits", order: "desc", page: 1 }}
                aria-label={`${cell.label}, ${cell.value.toLocaleString()}. Open the visitor list.`}
                className="absolute inset-0 z-10 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              />
            ) : null}
            <dt className={cn("truncate text-xs text-muted-foreground", cell.visitors && "underline decoration-dotted underline-offset-2")}>
              {cell.label}
            </dt>
            <dd className="font-wordmark text-2xl leading-none tabular-nums">{cell.value.toLocaleString()}</dd>
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{cell.detail}</p>
          </div>
        ))}
      </dl>
      <Trend bare title="Last 24 hours" points={hours} stamp="hour" className="mt-auto border-t border-border/60 px-3 py-2" />
    </div>
  );
}
