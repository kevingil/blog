import { Button } from "@/components/ui/button";
import { Copy, Sparkles, Trash2, X, CheckSquare, Loader2 } from "lucide-react";
import type { FileData } from "@/services/storage";

interface SelectionActionBarProps {
  selectedFiles: FileData[];
  totalVisibleCount: number;
  unusedVisibleCount: number;
  isDeleting: boolean;
  isIndexing: boolean;
  onSelectAllVisible: () => void;
  onSelectUnusedVisible: () => void;
  onClearSelection: () => void;
  onCopyUrls: () => void;
  onIndexSelected: () => void;
  onDeleteSelected: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value >= 10 || i === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`;
}

export function SelectionActionBar({
  selectedFiles,
  totalVisibleCount,
  unusedVisibleCount,
  isDeleting,
  isIndexing,
  onSelectAllVisible,
  onSelectUnusedVisible,
  onClearSelection,
  onCopyUrls,
  onIndexSelected,
  onDeleteSelected,
}: SelectionActionBarProps) {
  if (selectedFiles.length === 0) return null;

  const totalBytes = selectedFiles.reduce((sum, file) => sum + (file.size_raw || 0), 0);
  const selectedImages = selectedFiles.filter((file) => file.is_image).length;

  return (
    <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 max-w-[94vw]">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-background/95 backdrop-blur-md shadow-xl px-3.5 py-2.5">
        <div className="flex items-center gap-2 pr-2 border-r">
          <span className="text-xs font-semibold tabular-nums">
            {selectedFiles.length} selected
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            ({formatBytes(totalBytes)})
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {selectedFiles.length < totalVisibleCount ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={onSelectAllVisible}
            >
              <CheckSquare className="h-3.5 w-3.5 mr-1" />
              All ({totalVisibleCount})
            </Button>
          ) : null}

          {unusedVisibleCount > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={onSelectUnusedVisible}
            >
              Unused ({unusedVisibleCount})
            </Button>
          ) : null}

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-xs"
            onClick={onCopyUrls}
          >
            <Copy className="h-3.5 w-3.5 mr-1" />
            Copy URLs
          </Button>

          {selectedImages > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={onIndexSelected}
              disabled={isIndexing}
            >
              {isIndexing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 mr-1 text-violet-500" />
              )}
              AI Index
            </Button>
          ) : null}

          <Button
            type="button"
            variant="destructive"
            size="sm"
            className="h-7 px-2.5 text-xs"
            onClick={onDeleteSelected}
            disabled={isDeleting}
          >
            {isDeleting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
            ) : (
              <Trash2 className="h-3.5 w-3.5 mr-1" />
            )}
            Delete
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={onClearSelection}
            aria-label="Clear selection"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}
