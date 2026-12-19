import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
  Folder,
  File,
  Trash2,
  Copy,
  MoreVertical,
  FolderOpen,
  Image as ImageIcon,
  Sparkles,
  Pencil,
  Eye,
  Link2,
} from "lucide-react";
import type { FileData, FolderData } from "@/services/storage";
import { VITE_PUBLIC_S3_URL_PREFIX } from "@/services/constants";
import { BlurhashImage } from "@/components/media/BlurhashImage";
import { previewSrc } from "@/lib/media";
import { useToast } from "@/hooks/use-toast";
import { formatMarkdownLink } from "./file-detail-dialog";
import { cn } from "@/lib/utils";

export type FileMatchMeta = {
  score: number;
  matchReason: string;
};

interface FileGridProps {
  folders: FolderData[];
  files: FileData[];
  density?: "comfortable" | "compact";
  selectedKeys: Set<string>;
  matchMetaByKey?: Map<string, FileMatchMeta>;
  onToggleSelect: (key: string, shiftKey: boolean) => void;
  onInspectFile: (file: FileData) => void;
  onDeleteRequest: (file: FileData) => void;
  onIndexFile: (file: FileData) => void;
  onFolderClick: (path: string) => void;
  onRenameFolder?: (oldPath: string, newName: string) => void;
  isLoading?: boolean;
}

const formatShortDate = (d: Date | string) => {
  const date = typeof d === "string" ? new Date(d) : d;
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  if (diff < 86400000) return "Today";
  if (diff < 604800000) return `${Math.floor(diff / 86400000)}d ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

function FolderCard({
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
            className="group flex items-center gap-3 p-3 rounded-lg border bg-card hover:bg-accent/50 transition-colors cursor-pointer text-left w-full"
            onClick={() => onFolderClick(folder.path)}
          >
            <Folder className="h-8 w-8 text-blue-500 group-hover:text-blue-400 transition-colors shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium truncate">{folder.name}</p>
              <p className="text-[11px] text-muted-foreground">
                {folder.fileCount} item{folder.fileCount === 1 ? "" : "s"}
              </p>
            </div>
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

function FileCard({
  file,
  compact,
  selected,
  selectionActive,
  matchMeta,
  onToggleSelect,
  onInspect,
  onDeleteRequest,
  onIndexFile,
}: {
  file: FileData;
  compact: boolean;
  selected: boolean;
  selectionActive: boolean;
  matchMeta?: FileMatchMeta;
  onToggleSelect: (shiftKey: boolean) => void;
  onInspect: () => void;
  onDeleteRequest: () => void;
  onIndexFile: () => void;
}) {
  const fileName = file.key.split("/").pop() || file.key;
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
        <div
          className={cn(
            "group relative flex flex-col rounded-xl border bg-card overflow-hidden transition-all cursor-pointer",
            selected
              ? "ring-2 ring-primary border-primary shadow-sm"
              : "hover:border-foreground/25 hover:shadow-sm"
          )}
        >
          {/* Multi-select checkbox (top-left) */}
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
            <div className="rounded bg-background/90 backdrop-blur-xs p-0.5 shadow-xs border">
              <Checkbox
                checked={selected}
                aria-label={`Select ${fileName}`}
                className="block"
              />
            </div>
          </div>

          {/* Match score / AI badge (bottom-left of thumbnail) */}
          <button
            type="button"
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) {
                e.preventDefault();
                onToggleSelect(e.shiftKey);
              } else {
                onInspect();
              }
            }}
            className="flex flex-col w-full text-left"
          >
            <div
              className={cn(
                "relative flex items-center justify-center overflow-hidden bg-muted/35",
                compact ? "aspect-square" : "aspect-[4/3]"
              )}
            >
              {file.is_image ? (
                <BlurhashImage
                  src={previewSrc(
                    file,
                    `${VITE_PUBLIC_S3_URL_PREFIX}/${file.key}`
                  )}
                  alt={file.ai_caption || fileName}
                  blurhash={file.blurhash}
                  className="h-full w-full"
                  imgClassName="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                />
              ) : (
                <div className="flex flex-col items-center gap-1.5 text-muted-foreground">
                  <File className="h-10 w-10" />
                  <span className="text-[10px] font-mono uppercase">
                    {fileName.split(".").pop()}
                  </span>
                </div>
              )}

              {/* Overlay status pills on thumbnail bottom */}
              <div className="absolute bottom-1.5 left-1.5 right-1.5 flex items-center justify-between gap-1 pointer-events-none">
                <div className="flex items-center gap-1 min-w-0">
                  {matchMeta && matchMeta.score > 0 && matchMeta.score < 1.001 ? (
                    <Badge className="bg-violet-600/90 text-white border-0 text-[10px] h-5 px-1.5 shadow-xs">
                      {Math.round(matchMeta.score * 100)}%
                    </Badge>
                  ) : file.ai_indexed_at ? (
                    <span
                      className="inline-flex items-center justify-center h-5 w-5 rounded-full bg-background/85 backdrop-blur-xs text-violet-500 shadow-xs"
                      title="AI indexed"
                    >
                      <Sparkles className="h-3 w-3" />
                    </span>
                  ) : null}
                </div>

                {file.reference_count > 0 ? (
                  <Badge
                    variant="secondary"
                    className="bg-background/85 backdrop-blur-xs text-[10px] h-5 px-1.5 gap-0.5 shadow-xs"
                  >
                    <Link2 className="h-2.5 w-2.5" />
                    In use
                  </Badge>
                ) : null}
              </div>
            </div>

            {/* Metadata Footer */}
            <div className={cn("flex flex-col gap-0.5", compact ? "px-2 py-1.5" : "px-2.5 py-2")}>
              <span className="text-xs font-medium truncate" title={file.key}>
                {fileName}
              </span>
              {!compact && (matchMeta?.matchReason || file.ai_caption) ? (
                <p className="text-[11px] text-muted-foreground line-clamp-1">
                  {matchMeta?.matchReason || file.ai_caption}
                </p>
              ) : null}
              <div className="flex items-center justify-between gap-1 text-[10px] text-muted-foreground pt-0.5">
                <span className="tabular-nums">
                  {file.size}
                  {!compact && file.width && file.height
                    ? ` · ${file.width}×${file.height}`
                    : ""}
                </span>
                {file.last_modified ? (
                  <span className="shrink-0">{formatShortDate(file.last_modified)}</span>
                ) : null}
              </div>
            </div>
          </button>

          {/* Kebab menu (top-right) */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="absolute top-1.5 right-1.5 z-20 h-7 w-7 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity bg-background/85 hover:bg-background shadow-xs"
                onClick={(e) => e.stopPropagation()}
                aria-label={`Actions for ${fileName}`}
              >
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={onInspect}>
                <Eye className="mr-2 h-4 w-4" />
                Inspect
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleCopy(file.url, "URL")}>
                <Copy className="mr-2 h-4 w-4" />
                Copy URL
              </DropdownMenuItem>
              {file.is_image ? (
                <>
                  <DropdownMenuItem
                    onClick={() =>
                      handleCopy(formatMarkdownLink(file), "Markdown")
                    }
                  >
                    <ImageIcon className="mr-2 h-4 w-4" />
                    Copy Markdown
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={onIndexFile}>
                    <Sparkles className="mr-2 h-4 w-4 text-violet-500" />
                    {file.ai_indexed_at ? "Re-analyze with AI" : "Analyze with AI"}
                  </DropdownMenuItem>
                </>
              ) : null}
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
        </div>
      </ContextMenuTrigger>

      <ContextMenuContent>
        <ContextMenuItem onClick={onInspect}>
          <Eye className="mr-2 h-4 w-4" />
          Inspect
        </ContextMenuItem>
        <ContextMenuItem onClick={() => handleCopy(file.url, "URL")}>
          <Copy className="mr-2 h-4 w-4" />
          Copy URL
        </ContextMenuItem>
        {file.is_image ? (
          <>
            <ContextMenuItem
              onClick={() => handleCopy(formatMarkdownLink(file), "Markdown")}
            >
              <ImageIcon className="mr-2 h-4 w-4" />
              Copy Markdown
            </ContextMenuItem>
            <ContextMenuItem onClick={onIndexFile}>
              <Sparkles className="mr-2 h-4 w-4 text-violet-500" />
              {file.ai_indexed_at ? "Re-analyze with AI" : "Analyze with AI"}
            </ContextMenuItem>
          </>
        ) : null}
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
  folders,
  files,
  density = "comfortable",
  selectedKeys,
  matchMetaByKey,
  onToggleSelect,
  onInspectFile,
  onDeleteRequest,
  onIndexFile,
  onFolderClick,
  onRenameFolder,
  isLoading = false,
}: FileGridProps) {
  if (isLoading) {
    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 py-2">
        {Array.from({ length: 10 }).map((_, idx) => (
          <div
            key={idx}
            className="rounded-xl border bg-muted/30 animate-pulse aspect-[4/3]"
          />
        ))}
      </div>
    );
  }

  if (folders.length === 0 && files.length === 0) {
    return null;
  }

  const compact = density === "compact";
  const selectionActive = selectedKeys.size > 0;

  return (
    <div className="space-y-6 pb-20">
      {folders.length > 0 ? (
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2.5">
            Folders ({folders.length})
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5">
            {folders.map((folder) => (
              <FolderCard
                key={folder.path}
                folder={folder}
                onFolderClick={onFolderClick}
                onRenameFolder={onRenameFolder}
              />
            ))}
          </div>
        </div>
      ) : null}

      {files.length > 0 ? (
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2.5">
            Files ({files.length})
          </h3>
          <div
            className={cn(
              "grid gap-3",
              compact
                ? "grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-7 xl:grid-cols-8"
                : "grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"
            )}
          >
            {files.map((file) => (
              <FileCard
                key={file.key}
                file={file}
                compact={compact}
                selected={selectedKeys.has(file.key)}
                selectionActive={selectionActive}
                matchMeta={matchMetaByKey?.get(file.key)}
                onToggleSelect={(shiftKey) => onToggleSelect(file.key, shiftKey)}
                onInspect={() => onInspectFile(file)}
                onDeleteRequest={() => onDeleteRequest(file)}
                onIndexFile={() => onIndexFile(file)}
              />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
