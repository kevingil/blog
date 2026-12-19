import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  CheckCircle2,
  Clock,
  Loader2,
  X,
  AlertCircle,
  UploadCloud,
} from "lucide-react";
import type { UploadQueueItem } from "@/lib/upload-queue";

interface UploadQueueTrayProps {
  items: UploadQueueItem[];
  concurrencyLimit: number;
  onDismiss: () => void;
}

export function UploadQueueTray({
  items,
  concurrencyLimit,
  onDismiss,
}: UploadQueueTrayProps) {
  if (items.length === 0) return null;

  const completed = items.filter((item) => item.status === "done").length;
  const failed = items.filter((item) => item.status === "error").length;
  const active = items.filter(
    (item) => item.status === "uploading" || item.status === "queued"
  ).length;
  const progress = Math.round(((completed + failed) / items.length) * 100);

  return (
    <div className="fixed bottom-5 right-5 z-40 w-80 max-w-[90vw] rounded-xl border bg-background/95 backdrop-blur-md shadow-xl overflow-hidden">
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b bg-muted/30">
        <div className="flex items-center gap-2 min-w-0">
          {active > 0 ? (
            <Loader2 className="h-4 w-4 animate-spin text-primary shrink-0" />
          ) : (
            <UploadCloud className="h-4 w-4 text-emerald-500 shrink-0" />
          )}
          <div className="min-w-0">
            <p className="text-xs font-semibold truncate">
              {active > 0
                ? `Uploading ${completed + failed + 1} of ${items.length}`
                : failed > 0
                  ? `Uploaded ${completed}, ${failed} failed`
                  : `Uploaded ${completed} file${completed === 1 ? "" : "s"}`}
            </p>
            <p className="text-[10px] text-muted-foreground">
              Uploading up to {concurrencyLimit} at a time
            </p>
          </div>
        </div>
        {active === 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            onClick={onDismiss}
            aria-label="Dismiss upload tray"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        ) : null}
      </div>

      <Progress value={progress} className="h-1 rounded-none" />

      <div className="max-h-48 overflow-y-auto divide-y">
        {items.map((item) => (
          <div
            key={item.id}
            className="px-3.5 py-2 flex items-center gap-2 text-xs"
          >
            {item.status === "uploading" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary shrink-0" />
            ) : item.status === "done" ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
            ) : item.status === "error" ? (
              <AlertCircle className="h-3.5 w-3.5 text-destructive shrink-0" />
            ) : (
              <Clock className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{item.file.name}</p>
              {item.error ? (
                <p className="text-[10px] text-destructive truncate">
                  {item.error}
                </p>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
