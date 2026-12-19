import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Sparkles, HardDrive, Images, Trash2, Loader2, CheckCircle2 } from "lucide-react";
import type { StorageStats } from "@/services/storage";
import { cn } from "@/lib/utils";

interface StorageStatsBarProps {
  stats?: StorageStats;
  isLoading?: boolean;
  isIndexing: boolean;
  unusedOnlyActive: boolean;
  onToggleUnusedOnly: () => void;
  onIndexUnindexed: () => void;
}

function formatTotalBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function StorageStatsBar({
  stats,
  isLoading,
  isIndexing,
  unusedOnlyActive,
  onToggleUnusedOnly,
  onIndexUnindexed,
}: StorageStatsBarProps) {
  const totalFiles = stats?.total_files ?? 0;
  const totalImages = stats?.total_images ?? 0;
  const indexedImages = stats?.indexed_images ?? 0;
  const unindexedImages = stats?.unindexed_images ?? 0;
  const unusedFiles = stats?.unused_files ?? 0;
  const totalBytes = stats?.total_bytes ?? 0;
  const indexPct = totalImages > 0 ? Math.round((indexedImages / totalImages) * 100) : 100;

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
      {/* Total Library */}
      <div className="rounded-lg border bg-card/70 px-3.5 py-2.5 flex items-center gap-3">
        <div className="h-8 w-8 rounded-md bg-primary/10 text-primary flex items-center justify-center shrink-0">
          <Images className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <p className="text-[11px] text-muted-foreground leading-none">Library</p>
          <p className="text-sm font-semibold mt-1 truncate">
            {isLoading ? "—" : `${totalFiles} file${totalFiles === 1 ? "" : "s"}`}
            <span className="text-xs font-normal text-muted-foreground ml-1.5">
              ({totalImages} img)
            </span>
          </p>
        </div>
      </div>

      {/* Storage Used */}
      <div className="rounded-lg border bg-card/70 px-3.5 py-2.5 flex items-center gap-3">
        <div className="h-8 w-8 rounded-md bg-blue-500/10 text-blue-500 flex items-center justify-center shrink-0">
          <HardDrive className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <p className="text-[11px] text-muted-foreground leading-none">Storage used</p>
          <p className="text-sm font-semibold mt-1 truncate">
            {isLoading ? "—" : formatTotalBytes(totalBytes)}
          </p>
        </div>
      </div>

      {/* AI Search Index Coverage */}
      <div className="rounded-lg border bg-card/70 px-3.5 py-2.5 flex items-center justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            {unindexedImages === 0 && totalImages > 0 ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 text-violet-500 shrink-0" />
            )}
            <p className="text-[11px] text-muted-foreground leading-none truncate">
              AI Search Index
            </p>
          </div>
          <div className="flex items-center gap-2 mt-1.5">
            <Progress value={indexPct} className="h-1.5 flex-1" />
            <span className="text-xs font-medium tabular-nums shrink-0">
              {indexedImages}/{totalImages}
            </span>
          </div>
        </div>
        {unindexedImages > 0 ? (
          <Button
            size="sm"
            variant="secondary"
            className="h-7 px-2.5 text-xs shrink-0"
            onClick={onIndexUnindexed}
            disabled={isIndexing}
          >
            {isIndexing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 mr-1" />
            )}
            Index {unindexedImages}
          </Button>
        ) : null}
      </div>

      {/* Unused / Safe to Delete */}
      <button
        type="button"
        onClick={onToggleUnusedOnly}
        className={cn(
          "rounded-lg border px-3.5 py-2.5 flex items-center gap-3 text-left transition-colors cursor-pointer",
          unusedOnlyActive
            ? "border-amber-500/60 bg-amber-500/10"
            : "bg-card/70 hover:bg-accent/50"
        )}
      >
        <div
          className={cn(
            "h-8 w-8 rounded-md flex items-center justify-center shrink-0",
            unusedOnlyActive
              ? "bg-amber-500/20 text-amber-600 dark:text-amber-400"
              : "bg-muted text-muted-foreground"
          )}
        >
          <Trash2 className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <p className="text-[11px] text-muted-foreground leading-none">
            {unusedOnlyActive ? "Filtering unused" : "Unused files"}
          </p>
          <p className="text-sm font-semibold mt-1 truncate">
            {isLoading ? "—" : `${unusedFiles} safe to delete`}
          </p>
        </div>
      </button>
    </div>
  );
}
