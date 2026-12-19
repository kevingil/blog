import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Archive,
  ArchiveRestore,
  Copy,
  File,
  FolderOpen,
  Image as ImageIcon,
  MoreVertical,
  Pencil,
  Trash2,
} from "lucide-react";
import type { FileData, FolderData } from "@/services/storage";
import { VITE_PUBLIC_S3_URL_PREFIX } from "@/services/constants";
import { BlurhashImage } from "@/components/media/BlurhashImage";
import { previewSrc } from "@/lib/media";
import { useToast } from "@/hooks/use-toast";
import { formatMarkdownLink } from "./file-detail-view";
import { cn } from "@/lib/utils";

interface FileGridProps {
  mode: "browse" | "search";
  folders: FolderData[];
  files: FileData[];
  selectedKeys: Set<string>;
  matchReasonByKey?: Map<string, string>;
  expansionCard?: {
    label: string;
    onClick: () => void;
  } | null;
  onToggleSelect: (key: string, shiftKey: boolean) => void;
  onOpenDetail: (file: FileData) => void;
  onArchiveToggle: (file: FileData, archived: boolean) => void;
  onDeleteRequest: (file: FileData) => void;
  onFolderClick: (path: string) => void;
  onRenameFolder?: (oldPath: string, newName: string) => void;
  isLoading?: boolean;
}

function formatShortDate(d: Date | string): string {
  const date = typeof d === "string" ? new Date(d) : d;
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  if (diff < 86_400_000) return "Today";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function FolderTile({
  folder,
  onFolderClick,
  onRenameFolder,
}: {
  folder: FolderData;
  onFolderClick: (path: string) => void;
  onRenameFolder?: (oldPath: string, newName: string) => void;
}) {
  const [renameOpen, setRenameOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState(folder.name);

  const submitRename = () => {
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== folder.name && onRenameFolder) {
      onRenameFolder(folder.path, trimmed);
    }
    setRenameOpen(false);
  };

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button
            type="button"
            className="flex flex-col items-start justify-center px-3.5 py-3 rounded-xl border bg-card hover:bg-accent/50 transition-colors text-left w-full"
            onClick={() => onFolderClick(folder.path)}
          >
            <span className="text-sm font-medium text-foreground truncate w-full">
              {folder.name}
            </span>
            <span className="text-xs text-muted-foreground mt-0.5">
              {folder.fileCount} item{folder.fileCount === 1 ? "" : "s"}
            </span>
          </button>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem onClick={() => onFolderClick(folder.path)}>
            <FolderOpen className="mr-2 h-4 w-4" />
            Open
          </ContextMenuItem>
          {onRenameFolder ? (
            <ContextMenuItem
              onClick={() => {
                setNameDraft(folder.name);
                setRenameOpen(true);
              }}
            >
              <Pencil className="mr-2 h-4 w-4" />
              Rename
            </ContextMenuItem>
          ) : null}
        </ContextMenuContent>
      </ContextMenu>

      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename folder</DialogTitle>
          </DialogHeader>
          <div className="py-3">
            <Input
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitRename();
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submitRename}>Rename</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function FileTile({
  file,
  mode,
  selected,
  selectionActive,
  matchReason,
  onToggleSelect,
  onOpenDetail,
  onArchiveToggle,
  onDeleteRequest,
}: {
  file: FileData;
  mode: "browse" | "search";
  selected: boolean;
  selectionActive: boolean;
  matchReason?: string;
  onToggleSelect: (shiftKey: boolean) => void;
  onOpenDetail: () => void;
  onArchiveToggle: (archived: boolean) => void;
  onDeleteRequest: () => void;
}) {
  const fileName = file.key.split("/").pop() || file.key;
  const isArchived = Boolean(file.archived_at);
  const { toast } = useToast();

  const handleCopy = (text: string, label: string) => {
    navigator.clipboard
      .writeText(text)
      .then(() =>
        toast({ title: "Copied", description: `${label} copied to clipboard` })
      )
      .catch(() =>
        toast({ title: "Failed to copy", variant: "destructive" })
      );
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className="group relative flex flex-col">
          {/* Hover / active multi-select checkbox */}
          <div
            className={cn(
              "absolute top-2 left-2 z-20 transition-opacity",
              selected || selectionActive
                ? "opacity-100"
                : "opacity-0 group-hover:opacity-100"
            )}
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelect(e.shiftKey);
            }}
          >
            <div className="rounded-md bg-background/90 backdrop-blur-xs p-0.5 shadow-xs border">
              <Checkbox
                checked={selected}
                aria-label={`Select ${fileName}`}
                className="block"
              />
            </div>
          </div>

          {/* Overflow menu (top-right on hover) */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="absolute top-2 right-2 z-20 h-7 w-7 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity bg-background/85 hover:bg-background shadow-xs"
                onClick={(e) => e.stopPropagation()}
                aria-label={`Actions for ${fileName}`}
              >
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => handleCopy(file.url, "Link")}>
                <Copy className="mr-2 h-4 w-4" />
                Copy link
              </DropdownMenuItem>
              {file.is_image ? (
                <DropdownMenuItem
                  onClick={() =>
                    handleCopy(formatMarkdownLink(file), "Markdown")
                  }
                >
                  <ImageIcon className="mr-2 h-4 w-4" />
                  Copy Markdown
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onClick={() => onArchiveToggle(!isArchived)}>
                {isArchived ? (
                  <>
                    <ArchiveRestore className="mr-2 h-4 w-4" />
                    Restore
                  </>
                ) : (
                  <>
                    <Archive className="mr-2 h-4 w-4" />
                    Archive
                  </>
                )}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={onDeleteRequest}
                className="text-destructive focus:text-destructive"
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <button
            type="button"
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) {
                e.preventDefault();
                onToggleSelect(e.shiftKey);
              } else {
                onOpenDetail();
              }
            }}
            className="flex flex-col w-full text-left"
          >
            {/* Clean borderless rounded thumbnail */}
            <div
              className={cn(
                "relative w-full overflow-hidden rounded-xl bg-muted/40 transition-all",
                mode === "search" ? "aspect-[16/10]" : "aspect-[4/3]",
                selected
                  ? "ring-2 ring-[#2F5BEA] ring-offset-2 ring-offset-background"
                  : "group-hover:brightness-[0.97]"
              )}
            >
              {file.is_image ? (
                <BlurhashImage
                  src={previewSrc(
                    file,
                    `${VITE_PUBLIC_S3_URL_PREFIX}/${file.key}`
                  )}
                  alt={file.alt_text || fileName}
                  blurhash={file.blurhash}
                  className="h-full w-full"
                  imgClassName="h-full w-full object-cover"
                />
              ) : (
                <div className="h-full w-full flex flex-col items-center justify-center gap-1.5 text-muted-foreground">
                  <File className="h-9 w-9" />
                  <span className="text-[10px] font-mono uppercase">
                    {fileName.split(".").pop()}
                  </span>
                </div>
              )}
            </div>

            {/* Clean two-line caption below thumbnail */}
            <div className="pt-2 px-0.5 space-y-0.5">
              <p
                className="text-sm font-medium text-foreground truncate"
                title={file.key}
              >
                {fileName}
              </p>
              {mode === "search" ? (
                <p className="text-xs text-muted-foreground truncate">
                  {matchReason || `${file.size} · ${formatShortDate(file.last_modified)}`}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground tabular-nums">
                  {file.size} · {formatShortDate(file.last_modified)}
                </p>
              )}
            </div>
          </button>
        </div>
      </ContextMenuTrigger>

      <ContextMenuContent>
        <ContextMenuItem onClick={() => handleCopy(file.url, "Link")}>
          <Copy className="mr-2 h-4 w-4" />
          Copy link
        </ContextMenuItem>
        {file.is_image ? (
          <ContextMenuItem
            onClick={() => handleCopy(formatMarkdownLink(file), "Markdown")}
          >
            <ImageIcon className="mr-2 h-4 w-4" />
            Copy Markdown
          </ContextMenuItem>
        ) : null}
        <ContextMenuItem onClick={() => onArchiveToggle(!isArchived)}>
          {isArchived ? (
            <>
              <ArchiveRestore className="mr-2 h-4 w-4" />
              Restore
            </>
          ) : (
            <>
              <Archive className="mr-2 h-4 w-4" />
              Archive
            </>
          )}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={onDeleteRequest} variant="destructive">
          <Trash2 className="mr-2 h-4 w-4" />
          Delete
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function FileGrid({
  mode,
  folders,
  files,
  selectedKeys,
  matchReasonByKey,
  expansionCard,
  onToggleSelect,
  onOpenDetail,
  onArchiveToggle,
  onDeleteRequest,
  onFolderClick,
  onRenameFolder,
  isLoading = false,
}: FileGridProps) {
  if (isLoading && files.length === 0 && folders.length === 0) {
    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-5 py-2">
        {Array.from({ length: 8 }).map((_, idx) => (
          <div key={idx} className="space-y-2">
            <div className="rounded-xl bg-muted/40 animate-pulse aspect-[4/3]" />
            <div className="h-3.5 w-2/3 rounded bg-muted/40 animate-pulse" />
          </div>
        ))}
      </div>
    );
  }

  const selectionActive = selectedKeys.size > 0;

  return (
    <div className="space-y-6">
      {/* Horizontal Folder Strip (Browse mode) */}
      {mode === "browse" && folders.length > 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
          {folders.map((folder) => (
            <FolderTile
              key={folder.path}
              folder={folder}
              onFolderClick={onFolderClick}
              onRenameFolder={onRenameFolder}
            />
          ))}
        </div>
      ) : null}

      {/* Files Grid (4-col on Browse, 3-col wider cards on Search) */}
      {files.length > 0 || expansionCard ? (
        <div
          className={cn(
            "grid gap-x-5 gap-y-6",
            mode === "search"
              ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
              : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4"
          )}
        >
          {files.map((file) => (
            <FileTile
              key={file.key}
              file={file}
              mode={mode}
              selected={selectedKeys.has(file.key)}
              selectionActive={selectionActive}
              matchReason={matchReasonByKey?.get(file.key)}
              onToggleSelect={(shiftKey) => onToggleSelect(file.key, shiftKey)}
              onOpenDetail={() => onOpenDetail(file)}
              onArchiveToggle={(archived) => onArchiveToggle(file, archived)}
              onDeleteRequest={() => onDeleteRequest(file)}
            />
          ))}

          {/* Dashed Expansion Card in Search mode (e.g. "Include files already in use (3 more)") */}
          {mode === "search" && expansionCard ? (
            <button
              type="button"
              onClick={expansionCard.onClick}
              className="aspect-[16/10] rounded-xl border border-dashed border-border hover:border-foreground/40 hover:bg-accent/30 transition-colors flex items-center justify-center p-6 text-center text-sm text-muted-foreground hover:text-foreground"
            >
              {expansionCard.label}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
