import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  File,
  Loader2,
  Save,
  Sparkles,
  Tag,
  Trash2,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import type { FileData } from "@/services/storage";
import { VITE_PUBLIC_S3_URL_PREFIX } from "@/services/constants";
import { previewSrc, webSrc } from "@/lib/media";
import { GenerateBlurhash } from "@/components/media/GenerateBlurhash";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

type RenditionView = "web" | "preview" | "original";

interface FileDetailDialogProps {
  file: FileData | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentIndex: number;
  totalCount: number;
  onNavigate?: (delta: -1 | 1) => void;
  onDeleteRequest: (file: FileData) => void;
  onIndexFile: (file: FileData) => Promise<void>;
  onSaveMetadata: (
    file: FileData,
    update: { ai_caption: string; ai_description: string; ai_tags: string[] }
  ) => Promise<void>;
  onTagClick?: (tag: string) => void;
  isIndexing?: boolean;
  isSavingMetadata?: boolean;
}

export function formatMarkdownLink(file: FileData): string {
  const alt =
    file.ai_caption?.trim() ||
    file.key.split("/").pop()?.replace(/\.[^.]+$/, "") ||
    file.key;
  const targetUrl = file.web_url || file.url;
  return file.is_image ? `![${alt}](${targetUrl})` : `[${alt}](${file.url})`;
}

export function FileDetailDialog({
  file,
  open,
  onOpenChange,
  currentIndex,
  totalCount,
  onNavigate,
  onDeleteRequest,
  onIndexFile,
  onSaveMetadata,
  onTagClick,
  isIndexing = false,
  isSavingMetadata = false,
}: FileDetailDialogProps) {
  const { toast } = useToast();
  const [rendition, setRendition] = useState<RenditionView>("web");
  const [captionDraft, setCaptionDraft] = useState("");
  const [descriptionDraft, setDescriptionDraft] = useState("");
  const [tagsDraft, setTagsDraft] = useState("");
  const [isEditingAi, setIsEditingAi] = useState(false);

  useEffect(() => {
    if (!file) return;
    setRendition("web");
    setCaptionDraft(file.ai_caption ?? "");
    setDescriptionDraft(file.ai_description ?? "");
    setTagsDraft(file.ai_tags.join(", "));
    setIsEditingAi(false);
  }, [file]);

  useEffect(() => {
    if (!open || !onNavigate) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        onNavigate(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        onNavigate(1);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onNavigate]);

  if (!file) return null;

  const fileName = file.key.split("/").pop() || file.key;
  const fallbackUrl = `${VITE_PUBLIC_S3_URL_PREFIX}/${file.key}`;
  const previewUrl =
    rendition === "original"
      ? file.url || fallbackUrl
      : rendition === "preview"
        ? previewSrc(file, fallbackUrl)
        : webSrc(file, fallbackUrl);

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

  const handleSave = async () => {
    const parsedTags = tagsDraft
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    await onSaveMetadata(file, {
      ai_caption: captionDraft,
      ai_description: descriptionDraft,
      ai_tags: parsedTags,
    });
    setIsEditingAi(false);
  };

  const orientation =
    file.width && file.height
      ? file.width > file.height
        ? "Landscape"
        : file.height > file.width
          ? "Portrait"
          : "Square"
      : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[94vw] h-[90vh] max-w-[94vw] sm:max-w-[94vw] flex flex-col p-0 gap-0 overflow-hidden !top-[5vh] !left-[3vw] !translate-x-0 !translate-y-0">
        <div className="flex flex-1 min-h-0 flex-col md:flex-row">
          {/* Left: Interactive Preview Stage */}
          <div className="relative flex-1 min-w-0 flex flex-col bg-muted/25">
            <div className="flex items-center justify-between px-4 py-2.5 border-b bg-background/70 backdrop-blur-sm">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-sm font-medium truncate">{fileName}</span>
                {totalCount > 1 ? (
                  <Badge variant="secondary" className="text-[11px] shrink-0">
                    {currentIndex + 1} / {totalCount}
                  </Badge>
                ) : null}
              </div>
              {file.is_image ? (
                <div className="flex items-center gap-1 rounded-md border bg-background p-0.5 shrink-0">
                  {(["preview", "web", "original"] as RenditionView[]).map(
                    (mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setRendition(mode)}
                        className={cn(
                          "px-2 py-0.5 text-xs rounded capitalize transition-colors",
                          rendition === mode
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {mode}
                      </button>
                    )
                  )}
                </div>
              ) : null}
            </div>

            <div className="relative flex-1 min-h-0 flex items-center justify-center p-6">
              {totalCount > 1 && onNavigate ? (
                <>
                  <Button
                    type="button"
                    size="icon"
                    variant="secondary"
                    className="absolute left-3 top-1/2 -translate-y-1/2 z-10 h-9 w-9 rounded-full shadow-md opacity-85 hover:opacity-100"
                    onClick={() => onNavigate(-1)}
                    aria-label="Previous file"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="secondary"
                    className="absolute right-3 top-1/2 -translate-y-1/2 z-10 h-9 w-9 rounded-full shadow-md opacity-85 hover:opacity-100"
                    onClick={() => onNavigate(1)}
                    aria-label="Next file"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </Button>
                </>
              ) : null}

              {file.is_image ? (
                <img
                  src={previewUrl}
                  alt={file.ai_caption || fileName}
                  className="max-h-full max-w-full w-auto object-contain rounded shadow-sm"
                />
              ) : (
                <div className="flex flex-col items-center gap-3 text-muted-foreground">
                  <File className="w-20 h-20" />
                  <span className="text-sm font-mono">{file.content_type}</span>
                </div>
              )}
            </div>
          </div>

          {/* Right: Metadata & AI Inspector */}
          <div className="w-full md:w-[24rem] md:min-w-[24rem] border-t md:border-t-0 md:border-l flex flex-col min-h-0 bg-background">
            <ScrollArea className="flex-1">
              <div className="p-4 space-y-5">
                <DialogHeader>
                  <DialogTitle className="text-base font-semibold flex items-center justify-between gap-2 pr-6">
                    <span>Inspector</span>
                    {file.reference_count > 0 ? (
                      <Badge
                        variant="outline"
                        className="border-amber-500/50 text-amber-600 dark:text-amber-400 text-[11px] font-medium"
                      >
                        <AlertTriangle className="h-3 w-3 mr-1" />
                        In use ({file.reference_count})
                      </Badge>
                    ) : (
                      <Badge
                        variant="outline"
                        className="border-emerald-500/40 text-emerald-600 dark:text-emerald-400 text-[11px] font-medium"
                      >
                        <CheckCircle2 className="h-3 w-3 mr-1" />
                        Unused
                      </Badge>
                    )}
                  </DialogTitle>
                </DialogHeader>

                {/* AI Visual Search Metadata */}
                {file.is_image ? (
                  <div className="rounded-lg border bg-muted/20 p-3 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold">
                        <Sparkles className="h-3.5 w-3.5 text-violet-500" />
                        <span>AI Search Catalog</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          onClick={() => setIsEditingAi((prev) => !prev)}
                        >
                          {isEditingAi ? "Cancel" : "Edit"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          className="h-7 px-2.5 text-xs"
                          onClick={() => void onIndexFile(file)}
                          disabled={isIndexing}
                        >
                          {isIndexing ? (
                            <Loader2 className="h-3 w-3 animate-spin mr-1" />
                          ) : (
                            <Sparkles className="h-3 w-3 mr-1" />
                          )}
                          {file.ai_indexed_at ? "Re-analyze" : "Analyze"}
                        </Button>
                      </div>
                    </div>

                    {isEditingAi ? (
                      <div className="space-y-2.5">
                        <div>
                          <label className="text-[11px] text-muted-foreground">
                            Caption / Alt text
                          </label>
                          <Input
                            value={captionDraft}
                            onChange={(e) => setCaptionDraft(e.target.value)}
                            placeholder="Short alt text caption"
                            className="h-8 text-xs mt-1"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] text-muted-foreground">
                            Visual description
                          </label>
                          <Textarea
                            value={descriptionDraft}
                            onChange={(e) => setDescriptionDraft(e.target.value)}
                            placeholder="Detailed description for semantic search"
                            rows={3}
                            className="text-xs mt-1"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] text-muted-foreground">
                            Tags (comma separated)
                          </label>
                          <Input
                            value={tagsDraft}
                            onChange={(e) => setTagsDraft(e.target.value)}
                            placeholder="sunset, ocean, hero"
                            className="h-8 text-xs mt-1"
                          />
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          className="w-full h-8 text-xs"
                          onClick={() => void handleSave()}
                          disabled={isSavingMetadata}
                        >
                          {isSavingMetadata ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                          ) : (
                            <Save className="h-3.5 w-3.5 mr-1.5" />
                          )}
                          Save & Re-embed
                        </Button>
                      </div>
                    ) : file.ai_caption || file.ai_description || file.ai_tags.length > 0 ? (
                      <div className="space-y-2">
                        {file.ai_caption ? (
                          <p className="text-xs font-medium leading-snug">
                            {file.ai_caption}
                          </p>
                        ) : null}
                        {file.ai_description ? (
                          <p className="text-xs text-muted-foreground leading-relaxed">
                            {file.ai_description}
                          </p>
                        ) : null}
                        {file.ai_tags.length > 0 ? (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {file.ai_tags.map((tag) => (
                              <button
                                key={tag}
                                type="button"
                                onClick={() => {
                                  onTagClick?.(tag);
                                  onOpenChange(false);
                                }}
                                className="inline-flex items-center gap-1 rounded-full bg-background border px-2 py-0.5 text-[11px] hover:border-primary hover:text-primary transition-colors"
                              >
                                <Tag className="h-2.5 w-2.5" />
                                {tag}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Not indexed yet. Click Analyze to generate a visual caption,
                        tags, and pgvector embedding for semantic search.
                      </p>
                    )}
                  </div>
                ) : null}

                {/* Quick Copy & Export */}
                <div className="space-y-2.5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Copy & Share
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs justify-start"
                      onClick={() => handleCopy(file.url, "Original URL")}
                    >
                      <Copy className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                      Original URL
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs justify-start"
                      onClick={() =>
                        handleCopy(formatMarkdownLink(file), "Markdown")
                      }
                    >
                      <Copy className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                      Markdown
                    </Button>
                    {file.web_url ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs justify-start"
                        onClick={() => handleCopy(file.web_url!, "Web URL")}
                      >
                        <Copy className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                        Web URL
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs justify-start"
                      asChild
                    >
                      <a href={file.url} target="_blank" rel="noreferrer" download={fileName}>
                        <Download className="h-3.5 w-3.5 mr-1.5 shrink-0" />
                        Download
                      </a>
                    </Button>
                  </div>
                </div>

                <Separator />

                {/* File Details */}
                <div className="space-y-2.5 text-xs">
                  <p className="font-semibold uppercase tracking-wider text-muted-foreground">
                    Details
                  </p>
                  <div className="grid grid-cols-[90px_1fr] gap-y-2 gap-x-2">
                    <span className="text-muted-foreground">Key</span>
                    <span className="font-mono break-all">{file.key}</span>

                    <span className="text-muted-foreground">Type</span>
                    <span className="font-mono">{file.content_type}</span>

                    <span className="text-muted-foreground">Size</span>
                    <span>{file.size}</span>

                    {file.width && file.height ? (
                      <>
                        <span className="text-muted-foreground">Dimensions</span>
                        <span>
                          {file.width} × {file.height}px
                          {orientation ? ` (${orientation})` : ""}
                        </span>
                      </>
                    ) : null}

                    <span className="text-muted-foreground">Modified</span>
                    <span>
                      {file.last_modified
                        ? new Date(file.last_modified).toLocaleString()
                        : "—"}
                    </span>

                    <span className="text-muted-foreground">Link</span>
                    <a
                      href={file.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline break-all"
                    >
                      Open in tab
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  </div>
                </div>

                {file.is_image ? (
                  <>
                    <Separator />
                    <GenerateBlurhash
                      fileKey={file.key}
                      uploadId={file.id}
                      blurhash={file.blurhash}
                      testId="upload-blurhash"
                    />
                  </>
                ) : null}
              </div>
            </ScrollArea>

            {/* Footer Actions */}
            <div className="p-3.5 border-t flex items-center justify-between gap-2 shrink-0 bg-muted/10">
              <Button
                type="button"
                onClick={() => onDeleteRequest(file)}
                variant="destructive"
                size="sm"
              >
                <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                Delete
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
              >
                Close
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
