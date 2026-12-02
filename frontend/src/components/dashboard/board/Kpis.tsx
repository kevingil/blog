import type { DashboardSummary } from "@/services/stats";

type Kpi = {
  label: string;
  value: number;
  detail: string;
};

function compared(value: number, before: number) {
  const delta = value - before;
  if (delta === 0) return "same as yesterday";
  const sign = delta > 0 ? "+" : "";
  return `${sign}${delta} vs yesterday`;
}

export function Kpis({ summary }: { summary: DashboardSummary }) {
  const items: Kpi[] = [
    { label: "Active", value: summary.active, detail: "last 15 minutes" },
    { label: "Opens today", value: summary.opens_today, detail: compared(summary.opens_today, summary.opens_yesterday) },
    { label: "Readers today", value: summary.readers_today, detail: compared(summary.readers_today, summary.readers_yesterday) },
    { label: "New readers", value: summary.new_today, detail: compared(summary.new_today, summary.new_yesterday) },
    { label: "Returning", value: summary.returning_today, detail: "opened today, first seen earlier" },
    {
      label: "Article views",
      value: summary.views_today,
      detail: `${compared(summary.views_today, summary.views_yesterday)}. ${summary.views_site} on site, ${summary.views_analytics} from analytics`,
    },
  ];

  return (
    <dl className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
      {items.map((item) => (
        <div key={item.label} className="min-w-0 border border-border bg-card px-3 py-2">
          <dt className="truncate text-xs text-muted-foreground">{item.label}</dt>
          <dd className="font-wordmark text-3xl leading-none tabular-nums">{item.value.toLocaleString()}</dd>
          <p className="mt-1 line-clamp-2 text-xs leading-snug text-muted-foreground">{item.detail}</p>
        </div>
      ))}
    </dl>
  );
}
