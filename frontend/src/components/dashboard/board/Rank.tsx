export type RankRow = {
  key: string;
  title: string;
  meta?: string;
  primary: string;
  secondary?: string;
};

export function Rank({
  title,
  rows,
  empty,
}: {
  title: string;
  rows: RankRow[];
  empty: string;
}) {
  return (
    <section className="min-w-0 border border-border bg-card">
      <h2 className="border-b border-border px-3 py-2 text-sm">{title}</h2>
      {rows.length === 0 ? (
        <p className="px-3 py-3 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ol>
          {rows.map((row, index) => (
            <li key={row.key} className="grid grid-cols-[1.5rem_1fr_auto] items-baseline gap-2 px-3 py-1.5 text-sm">
              <span className="tabular-nums text-xs text-muted-foreground">{index + 1}</span>
              <span className="min-w-0">
                <span className="block truncate">{row.title}</span>
                {row.meta ? <span className="block truncate text-xs text-muted-foreground">{row.meta}</span> : null}
              </span>
              <span className="text-right tabular-nums">
                <span className="block">{row.primary}</span>
                {row.secondary ? <span className="block text-xs text-muted-foreground">{row.secondary}</span> : null}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
