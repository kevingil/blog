import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Copy,
  Eye,
  File,
  Folder,
  Image as ImageIcon,
  Link2,
  MoreHorizontal,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { FileData, FolderData } from "@/services/storage";
import { VITE_PUBLIC_S3_URL_PREFIX } from "@/services/constants";
import { BlurhashImage } from "@/components/media/BlurhashImage";
import { previewSrc } from "@/lib/media";
import { useToast } from "@/hooks/use-toast";
import { formatMarkdownLink } from "./file-detail-dialog";
import type { FileMatchMeta } from "./file-grid";

interface FileListTableProps {
  folders: FolderData[];
  files: FileData[];
  selectedKeys: Set<string>;
  matchMetaByKey?: Map<string, FileMatchMeta>;
  isLoading?: boolean;
  onToggleSelect: (key: string, shiftKey: boolean) => void;
  onToggleSelectAll: () => void;
  onInspectFile: (file: FileData) => void;
  onDeleteRequest: (file: FileData) => void;
  onIndexFile: (file: FileData) => void;
  onFolderClick: (path: string) => void;
}

export function FileListTable({
  folders,
  files,
  selectedKeys,
  matchMetaByKey,
  isLoading = false,
  onToggleSelect,
  onToggleSelectAll,
  onInspectFile,
  onDeleteRequest,
  onIndexFile,
  onFolderClick,
}: FileListTableProps) {
  const { toast } = useToast();
  const allSelected =
    files.length > 0 && files.every((file) => selectedKeys.has(file.key));

  const copyText = (text: string, label: string) => {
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
    <div className="rounded-xl border overflow-auto bg-card mb-20">
      <Table noWrapper>
        <TableHeader className="sticky top-0 bg-background z-10 border-b">
          <TableRow>
            <TableHead className="w-10">
              <Checkbox
                checked={allSelected}
                onCheckedChange={onToggleSelectAll}
                aria-label="Select all files"
              />
            </TableHead>
            <TableHead className="w-14">Preview</TableHead>
            <TableHead>Name & AI Summary</TableHead>
            <TableHead className="hidden md:table-cell">Status</TableHead>
            <TableHead className="hidden sm:table-cell">Size</TableHead>
            <TableHead className="hidden lg:table-cell">Modified</TableHead>
            <TableHead className="w-12" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {isLoading ? (
            <TableRow>
              <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                Loading files...
              </TableCell>
            </TableRow>
          ) : folders.length === 0 && files.length === 0 ? (
            <TableRow>
              <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                No matching files or folders.
              </TableCell>
            </TableRow>
          ) : (
            <>
              {folders.map((folder) => (
                <TableRow
                  key={folder.path}
                  className="cursor-pointer hover:bg-accent/40"
                  onClick={() => onFolderClick(folder.path)}
                >
                  <TableCell />
                  <TableCell>
                    <Folder className="h-6 w-6 text-blue-500" />
                  </TableCell>
                  <TableCell className="font-medium">
                    {folder.name}
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      ({folder.fileCount} item{folder.fileCount === 1 ? "" : "s"})
                    </span>
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-muted-foreground text-xs">
                    Folder
                  </TableCell>
                  <TableCell className="hidden sm:table-cell text-muted-foreground text-xs">
                    —
                  </TableCell>
                  <TableCell className="hidden lg:table-cell text-muted-foreground text-xs">
                    {new Date(folder.lastModified).toLocaleDateString()}
                  </TableCell>
                  <TableCell />
                </TableRow>
              ))}

              {files.map((file) => {
                const fileName = file.key.split("/").pop() || file.key;
                const selected = selectedKeys.has(file.key);
                const match = matchMetaByKey?.get(file.key);
                return (
                  <TableRow
                    key={file.key}
                    data-state={selected ? "selected" : undefined}
                    className="group"
                  >
                    <TableCell>
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleSelect(file.key, e.shiftKey);
                        }}
                      >
                        <Checkbox
                          checked={selected}
                          aria-label={`Select ${fileName}`}
                        />
                      </div>
                    </TableCell>
                    <TableCell>
                      <button
                        type="button"
                        onClick={() => onInspectFile(file)}
                        className="block rounded overflow-hidden"
                      >
                        {file.is_image ? (
                          <BlurhashImage
                            src={previewSrc(
                              file,
                              `${VITE_PUBLIC_S3_URL_PREFIX}/${file.key}`
                            )}
                            alt={file.ai_caption || fileName}
                            blurhash={file.blurhash}
                            className="h-10 w-10 rounded"
                            imgClassName="h-10 w-10 rounded object-cover"
                          />
                        ) : (
                          <div className="h-10 w-10 rounded bg-muted flex items-center justify-center">
                            <File className="h-5 w-5 text-muted-foreground" />
                          </div>
                        )}
                      </button>
                    </TableCell>
                    <TableCell className="max-w-[360px]">
                      <button
                        type="button"
                        onClick={() => onInspectFile(file)}
                        className="text-left hover:underline font-medium text-sm block truncate max-w-full"
                      >
                        {fileName}
                      </button>
                      {match?.matchReason || file.ai_caption ? (
                        <p className="text-xs text-muted-foreground truncate">
                          {match?.matchReason || file.ai_caption}
                        </p>
                      ) : null}
                      {file.ai_tags.length > 0 ? (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {file.ai_tags.slice(0, 4).map((tag) => (
                            <Badge
                              key={tag}
                              variant="secondary"
                              className="text-[10px] h-4 px-1.5 font-normal"
                            >
                              {tag}
                            </Badge>
                          ))}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <div className="flex flex-wrap items-center gap-1">
                        {match && match.score > 0 ? (
                          <Badge className="bg-violet-600 text-white border-0 text-[10px]">
                            {Math.round(match.score * 100)}%
                          </Badge>
                        ) : null}
                        {file.ai_indexed_at ? (
                          <Badge variant="outline" className="text-[10px] gap-1">
                            <Sparkles className="h-2.5 w-2.5 text-violet-500" />
                            Indexed
                          </Badge>
                        ) : null}
                        {file.reference_count > 0 ? (
                          <Badge
                            variant="outline"
                            className="text-[10px] border-amber-500/40 text-amber-600 dark:text-amber-400 gap-1"
                          >
                            <Link2 className="h-2.5 w-2.5" />
                            In use ({file.reference_count})
                          </Badge>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">
                            Unused
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell text-xs tabular-nums">
                      <div>{file.size}</div>
                      {file.width && file.height ? (
                        <div className="text-[10px] text-muted-foreground">
                          {file.width}×{file.height}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell text-xs text-muted-foreground">
                      {new Date(file.last_modified).toLocaleDateString(undefined, {
                        year: "numeric",
                        month: "short",
                        day: "numeric",
                      })}
                    </TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" className="h-8 w-8 p-0">
                            <span className="sr-only">Open menu</span>
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => onInspectFile(file)}>
                            <Eye className="mr-2 h-4 w-4" />
                            Inspect
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => copyText(file.url, "URL")}
                          >
                            <Copy className="mr-2 h-4 w-4" />
                            Copy URL
                          </DropdownMenuItem>
                          {file.is_image ? (
                            <>
                              <DropdownMenuItem
                                onClick={() =>
                                  copyText(formatMarkdownLink(file), "Markdown")
                                }
                              >
                                <ImageIcon className="mr-2 h-4 w-4" />
                                Copy Markdown
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => onIndexFile(file)}>
                                <Sparkles className="mr-2 h-4 w-4 text-violet-500" />
                                {file.ai_indexed_at
                                  ? "Re-analyze with AI"
                                  : "Analyze with AI"}
                              </DropdownMenuItem>
                            </>
                          ) : null}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onClick={() => onDeleteRequest(file)}
                            className="text-destructive focus:text-destructive"
                          >
                            <Trash2 className="mr-2 h-4 w-4" />
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                );
              })}
            </>
          )}
        </TableBody>
      </Table>
    </div>
  );
}
