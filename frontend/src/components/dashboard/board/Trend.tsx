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
}: {
  title: string;
  points: CountPoint[];
  stamp: "hour" | "day";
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
    <figure className="min-w-0 border border-border bg-card px-3 py-2">
      <figcaption className="mb-2 flex items-baseline justify-between gap-3 text-sm">
        <span>{title}</span>
        <span className="text-xs text-muted-foreground">opens and readers</span>
      </figcaption>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-24 w-full" role="img" aria-label={title}>
        <path d={`${openPath} L${width} ${height} L0 ${height} Z`} className="fill-foreground/10" />
        <path d={openPath} className="fill-none stroke-foreground/70" strokeWidth="1.5" />
        <path d={readerPath} className="fill-none stroke-foreground" strokeWidth="1.5" />
      </svg>
      <div className="flex justify-between text-xs tabular-nums text-muted-foreground">
        <span>{label(first?.at)}</span>
        <span>{label(last?.at)}</span>
      </div>
    </figure>
  );
}
