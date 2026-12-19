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
  Archive,
  ArchiveRestore,
  Copy,
  File,
  Folder,
  Image as ImageIcon,
  MoreHorizontal,
  Trash2,
} from "lucide-react";
import type { FileData, FolderData } from "@/services/storage";
import { VITE_PUBLIC_S3_URL_PREFIX } from "@/services/constants";
import { BlurhashImage } from "@/components/media/BlurhashImage";
import { previewSrc } from "@/lib/media";
import { useToast } from "@/hooks/use-toast";
import { formatMarkdownLink } from "./file-detail-view";

interface FileListTableProps {
  folders: FolderData[];
  files: FileData[];
  selectedKeys: Set<string>;
  matchReasonByKey?: Map<string, string>;
  isLoading?: boolean;
  onToggleSelect: (key: string, shiftKey: boolean) => void;
  onToggleSelectAll: () => void;
  onOpenDetail: (file: FileData) => void;
  onArchiveToggle: (file: FileData, archived: boolean) => void;
  onDeleteRequest: (file: FileData) => void;
  onFolderClick: (path: string) => void;
}

export function FileListTable({
  folders,
  files,
  selectedKeys,
  matchReasonByKey,
  isLoading = false,
  onToggleSelect,
  onToggleSelectAll,
  onOpenDetail,
  onArchiveToggle,
  onDeleteRequest,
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
    <div className="rounded-xl border overflow-auto bg-card">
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
            <TableHead>Name</TableHead>
            <TableHead className="hidden md:table-cell">Used in</TableHead>
            <TableHead className="hidden sm:table-cell">Size</TableHead>
            <TableHead className="hidden lg:table-cell">Added</TableHead>
            <TableHead className="w-12" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {isLoading && files.length === 0 && folders.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={7}
                className="h-24 text-center text-muted-foreground"
              >
                Loading…
              </TableCell>
            </TableRow>
          ) : folders.length === 0 && files.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={7}
                className="h-24 text-center text-muted-foreground"
              >
                No files found.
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
                    <Folder className="h-5 w-5 text-muted-foreground" />
                  </TableCell>
                  <TableCell className="font-medium">
                    {folder.name}
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      {folder.fileCount} item{folder.fileCount === 1 ? "" : "s"}
                    </span>
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-muted-foreground text-xs">
                    —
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
                const matchReason = matchReasonByKey?.get(file.key);
                const isArchived = Boolean(file.archived_at);
                return (
                  <TableRow
                    key={file.key}
                    data-state={selected ? "selected" : undefined}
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
                        onClick={() => onOpenDetail(file)}
                        className="block rounded-md overflow-hidden"
                      >
                        {file.is_image ? (
                          <BlurhashImage
                            src={previewSrc(
                              file,
                              `${VITE_PUBLIC_S3_URL_PREFIX}/${file.key}`
                            )}
                            alt={file.alt_text || fileName}
                            blurhash={file.blurhash}
                            className="h-10 w-12 rounded-md"
                            imgClassName="h-10 w-12 rounded-md object-cover"
                          />
                        ) : (
                          <div className="h-10 w-12 rounded-md bg-muted flex items-center justify-center">
                            <File className="h-4 w-4 text-muted-foreground" />
                          </div>
                        )}
                      </button>
                    </TableCell>
                    <TableCell className="max-w-[380px]">
                      <button
                        type="button"
                        onClick={() => onOpenDetail(file)}
                        className="text-left hover:underline font-medium text-sm block truncate max-w-full"
                      >
                        {fileName}
                      </button>
                      {matchReason || file.description || file.alt_text ? (
                        <p className="text-xs text-muted-foreground truncate">
                          {matchReason || file.alt_text || file.description}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-xs text-muted-foreground">
                      {file.reference_count > 0
                        ? `${file.reference_count} place${file.reference_count === 1 ? "" : "s"}`
                        : "Unused"}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell text-xs tabular-nums text-muted-foreground">
                      {file.size}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell text-xs text-muted-foreground">
                      {new Date(file.last_modified).toLocaleDateString(undefined, {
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
                          <DropdownMenuItem
                            onClick={() => copyText(file.url, "Link")}
                          >
                            <Copy className="mr-2 h-4 w-4" />
                            Copy link
                          </DropdownMenuItem>
                          {file.is_image ? (
                            <DropdownMenuItem
                              onClick={() =>
                                copyText(formatMarkdownLink(file), "Markdown")
                              }
                            >
                              <ImageIcon className="mr-2 h-4 w-4" />
                              Copy Markdown
                            </DropdownMenuItem>
                          ) : null}
                          <DropdownMenuItem
                            onClick={() => onArchiveToggle(file, !isArchived)}
                          >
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
