import { cn } from "@/lib/utils";
import type { CountPoint } from "@/services/stats";

function pathFor(values: number[], width: number, height: number) {
  const max = Math.max(...values, 1);
  return values
    .map((value, index) => {
      const x = values.length === 1 ? 0 : (index / (values.length - 1)) * width;
      const y = height - (value / max) * (height - 4) - 2;
      return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
}

export function Trend({
  title,
  points,
  stamp,
  bare = false,
  className,
}: {
  title: string;
  points: CountPoint[];
  stamp: "hour" | "day";
  /** Drops the card frame so the chart can sit on the map. */
  bare?: boolean;
  className?: string;
}) {
  const width = 320;
  const height = 88;
  const opens = points.map((point) => point.opens);
  const readers = points.map((point) => point.readers);
  const openPath = pathFor(opens, width, height);
  const readerPath = pathFor(readers, width, height);
  const first = points[0];
  const last = points[points.length - 1];
  const label = (value?: string) => {
    if (!value) return "";
    const date = new Date(value);
    return stamp === "hour"
      ? date.toLocaleTimeString(undefined, { hour: "numeric" })
      : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  };

  return (
    <figure className={cn("flex min-h-0 min-w-0 flex-col", !bare && "border border-border bg-card px-3 py-2", className)}>
      <figcaption className={cn("flex items-baseline justify-between gap-3", bare ? "mb-1 text-xs text-muted-foreground" : "mb-2 text-sm")}>
        <span>{title}</span>
        <span className="text-xs text-muted-foreground">opens and readers</span>
      </figcaption>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className={cn("w-full flex-1", bare ? "h-14" : "h-0 min-h-24")}
        role="img"
        aria-label={title}
      >
        <path d={`${openPath} L${width} ${height} L0 ${height} Z`} className="fill-foreground/10" />
        <path d={openPath} className="fill-none stroke-foreground/50" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        <path d={readerPath} className="fill-none stroke-foreground" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="flex justify-between text-xs tabular-nums text-muted-foreground">
        <span>{label(first?.at)}</span>
        <span>{label(last?.at)}</span>
      </div>
    </figure>
  );
}
