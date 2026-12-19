import { Fragment, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import {
  Archive,
  ArchiveRestore,
  Copy,
  Download,
  File,
  Loader2,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type { FileData, FileUsageRef } from "@/services/storage";
import { VITE_PUBLIC_S3_URL_PREFIX } from "@/services/constants";
import { previewSrc, webSrc } from "@/lib/media";
import { BlurhashImage } from "@/components/media/BlurhashImage";
import { useToast } from "@/hooks/use-toast";

interface FileDetailViewProps {
  file: FileData;
  usedIn: FileUsageRef[];
  similar: FileData[];
  isLoadingDetail: boolean;
  isSavingMetadata: boolean;
  isRetryingDescribe: boolean;
  isArchiving: boolean;
  onBackToFiles: () => void;
  onNavigateFolder: (folderPath: string) => void;
  onSelectFile: (file: FileData) => void;
  onSaveMetadata: (
    file: FileData,
    update: { alt_text: string; description: string; tags: string[] }
  ) => Promise<void>;
  onRetryDescribe: (file: FileData) => Promise<void>;
  onArchiveToggle: (file: FileData, archived: boolean) => Promise<void>;
  onDeleteRequest: (file: FileData) => void;
  onTagClick: (tag: string) => void;
}

export function formatMarkdownLink(file: FileData): string {
  const alt =
    file.alt_text?.trim() ||
    file.key.split("/").pop()?.replace(/\.[^.]+$/, "") ||
    file.key;
  const targetUrl = file.web_url || file.url;
  return file.is_image ? `![${alt}](${targetUrl})` : `[${alt}](${file.url})`;
}

function formatAddedDate(date: Date): string {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  if (diffMs < 86_400_000) return "Added today";
  if (diffMs < 172_800_000) return "Added yesterday";
  return `Added ${date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
  })}`;
}

export function FileDetailView({
  file,
  usedIn,
  similar,
  isLoadingDetail,
  isSavingMetadata,
  isRetryingDescribe,
  isArchiving,
  onBackToFiles,
  onNavigateFolder,
  onSelectFile,
  onSaveMetadata,
  onRetryDescribe,
  onArchiveToggle,
  onDeleteRequest,
  onTagClick,
}: FileDetailViewProps) {
  const { toast } = useToast();
  const fileName = file.key.split("/").pop() || file.key;
  const folderSegments = file.key.split("/").slice(0, -1).filter(Boolean);

  const [description, setDescription] = useState(file.description ?? "");
  const [altText, setAltText] = useState(file.alt_text ?? "");
  const [tags, setTags] = useState<string[]>(file.tags ?? []);
  const [addingTag, setAddingTag] = useState(false);
  const [newTagValue, setNewTagValue] = useState("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    setDescription(file.description ?? "");
    setAltText(file.alt_text ?? "");
    setTags(file.tags ?? []);
    setDirty(false);
    setAddingTag(false);
    setNewTagValue("");
  }, [file.key, file.description, file.alt_text, file.tags]);

  const fallbackUrl = `${VITE_PUBLIC_S3_URL_PREFIX}/${file.key}`;
  const previewImageUrl = webSrc(file, fallbackUrl);

  const persistMetadata = async (
    nextCaption: string,
    nextDescription: string,
    nextTags: string[]
  ) => {
    await onSaveMetadata(file, {
      alt_text: nextCaption,
      description: nextDescription,
      tags: nextTags,
    });
    setDirty(false);
  };

  const handleFieldBlur = () => {
    if (!dirty || isSavingMetadata) return;
    void persistMetadata(altText, description, tags);
  };

  const handleRemoveTag = (tagToRemove: string) => {
    const next = tags.filter((t) => t !== tagToRemove);
    setTags(next);
    void persistMetadata(altText, description, next);
  };

  const handleAddTagSubmit = () => {
    const cleaned = newTagValue
      .trim()
      .toLowerCase()
      .replace(/^#/, "")
      .replace(/\s+/g, "-");
    setNewTagValue("");
    setAddingTag(false);
    if (!cleaned || tags.includes(cleaned)) return;
    const next = [...tags, cleaned];
    setTags(next);
    void persistMetadata(altText, description, next);
  };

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

  const isArchived = Boolean(file.archived_at);
  const articles = usedIn.filter((u) => u.kind === "article");
  const pages = usedIn.filter((u) => u.kind === "page");
  const others = usedIn.filter((u) => u.kind !== "article" && u.kind !== "page");

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-auto px-4 md:px-9 py-6">
      <div className="max-w-6xl w-full mx-auto space-y-6 pb-12">
        {/* Top Breadcrumb: Files / folder / filename */}
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-1.5 text-sm"
        >
          <button
            type="button"
            onClick={onBackToFiles}
            className="text-[#2F5BEA] dark:text-blue-400 hover:underline font-medium"
          >
            Files
          </button>
          {folderSegments.map((segment, index) => {
            const path = `${folderSegments.slice(0, index + 1).join("/")}/`;
            return (
              <Fragment key={path}>
                <span className="text-muted-foreground">/</span>
                <button
                  type="button"
                  onClick={() => onNavigateFolder(path)}
                  className="text-muted-foreground hover:text-foreground hover:underline"
                >
                  {segment}
                </button>
              </Fragment>
            );
          })}
          <span className="text-muted-foreground">/</span>
          <span className="font-medium text-foreground truncate">{fileName}</span>
          {isArchived ? (
            <span className="ml-2 rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
              Archived
            </span>
          ) : null}
        </nav>

        {/* Two-column Detail Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.55fr)_minmax(320px,1fr)] gap-7 items-start">
          {/* Left Column: Image preview + Similar files */}
          <div className="space-y-7 min-w-0">
            <div className="rounded-2xl bg-muted/40 border overflow-hidden flex items-center justify-center min-h-[320px] max-h-[560px]">
              {file.is_image ? (
                <img
                  src={previewImageUrl}
                  alt={altText || fileName}
                  className="max-h-[560px] w-full object-contain"
                />
              ) : (
                <div className="flex flex-col items-center gap-3 py-20 text-muted-foreground">
                  <File className="h-16 w-16" />
                  <span className="text-sm font-mono">{file.content_type}</span>
                </div>
              )}
            </div>

            {/* Similar files strip */}
            {similar.length > 0 ? (
              <section className="space-y-3">
                <h2 className="text-sm font-semibold text-foreground">
                  Similar files
                </h2>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                  {similar.slice(0, 4).map((item) => {
                    const itemName = item.key.split("/").pop() || item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => onSelectFile(item)}
                        className="group text-left space-y-1.5"
                      >
                        <div className="aspect-[4/3] rounded-xl overflow-hidden bg-muted/40 border">
                          {item.is_image ? (
                            <BlurhashImage
                              src={previewSrc(
                                item,
                                `${VITE_PUBLIC_S3_URL_PREFIX}/${item.key}`
                              )}
                              alt={item.alt_text || itemName}
                              blurhash={item.blurhash}
                              className="h-full w-full"
                              imgClassName="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                            />
                          ) : (
                            <div className="h-full w-full flex items-center justify-center">
                              <File className="h-8 w-8 text-muted-foreground" />
                            </div>
                          )}
                        </div>
                        <p className="text-xs font-medium text-foreground truncate group-hover:underline">
                          {itemName}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </section>
            ) : null}
          </div>

          {/* Right Column: Ordinary editable Inspector Card */}
          <aside className="rounded-2xl border bg-card p-5 space-y-5 shadow-xs">
            {/* Name */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-muted-foreground">
                  Name
                </label>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-xs text-muted-foreground"
                    onClick={() => handleCopy(file.url, "Link")}
                  >
                    <Copy className="h-3 w-3 mr-1" />
                    Link
                  </Button>
                  {file.is_image ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-xs text-muted-foreground"
                      onClick={() =>
                        handleCopy(formatMarkdownLink(file), "Markdown")
                      }
                    >
                      <Copy className="h-3 w-3 mr-1" />
                      Markdown
                    </Button>
                  ) : null}
                </div>
              </div>
              <Input
                value={fileName}
                readOnly
                className="bg-muted/30 font-medium text-sm"
              />
            </div>

            {/* Description */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="file-detail-description"
                  className="text-xs font-medium text-muted-foreground"
                >
                  Description
                </label>
                {dirty ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-xs text-[#2F5BEA] dark:text-blue-400"
                    onClick={() => void persistMetadata(altText, description, tags)}
                    disabled={isSavingMetadata}
                  >
                    {isSavingMetadata ? (
                      <Loader2 className="h-3 w-3 animate-spin mr-1" />
                    ) : null}
                    Save
                  </Button>
                ) : null}
              </div>
              <Textarea
                id="file-detail-description"
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value);
                  setDirty(true);
                }}
                onBlur={handleFieldBlur}
                placeholder="Add a short description of this file"
                rows={3}
                className="text-sm resize-none"
              />
              {file.enrichment_failed && !description ? (
                <p className="text-xs text-muted-foreground pt-0.5">
                  Couldn&apos;t describe this file.{" "}
                  <button
                    type="button"
                    onClick={() => void onRetryDescribe(file)}
                    disabled={isRetryingDescribe}
                    className="text-[#2F5BEA] dark:text-blue-400 underline hover:opacity-80"
                  >
                    {isRetryingDescribe ? "Retrying…" : "Retry"}
                  </button>
                </p>
              ) : null}
            </div>

            {/* Alt text */}
            <div className="space-y-1.5">
              <label
                htmlFor="file-detail-alt-text"
                className="text-xs font-medium text-muted-foreground"
              >
                Alt text
              </label>
              <Input
                id="file-detail-alt-text"
                value={altText}
                onChange={(e) => {
                  setAltText(e.target.value);
                  setDirty(true);
                }}
                onBlur={handleFieldBlur}
                placeholder="Short accessible alt text"
                className="text-sm"
              />
            </div>

            {/* Tags */}
            <div className="space-y-2">
              <label className="text-xs font-medium text-muted-foreground">
                Tags
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                {tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs text-foreground"
                  >
                    <button
                      type="button"
                      onClick={() => onTagClick(tag)}
                      className="hover:underline"
                    >
                      {tag}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveTag(tag)}
                      className="text-muted-foreground hover:text-foreground"
                      aria-label={`Remove tag ${tag}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}

                {addingTag ? (
                  <Input
                    value={newTagValue}
                    onChange={(e) => setNewTagValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddTagSubmit();
                      } else if (e.key === "Escape") {
                        setAddingTag(false);
                        setNewTagValue("");
                      }
                    }}
                    onBlur={handleAddTagSubmit}
                    placeholder="tag name"
                    autoFocus
                    className="h-7 w-28 text-xs px-2.5 rounded-full"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setAddingTag(true)}
                    className="inline-flex items-center gap-1 rounded-full border border-dashed px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground hover:border-foreground/40 transition-colors"
                  >
                    <Plus className="h-3 w-3" />
                    Tag
                  </button>
                )}
              </div>
            </div>

            {/* Used in */}
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">Used in</p>
              {isLoadingDetail ? (
                <p className="text-xs text-muted-foreground">Checking references…</p>
              ) : usedIn.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Not used in any article or page yet
                </p>
              ) : (
                <div className="space-y-1">
                  {articles.map((ref) => (
                    <div key={`${ref.kind}-${ref.id}`} className="text-sm">
                      <Link
                        to={ref.path}
                        className="text-[#2F5BEA] dark:text-blue-400 underline hover:opacity-80"
                      >
                        {ref.title}
                      </Link>
                    </div>
                  ))}
                  {pages.length > 0 ? (
                    pages.map((ref) => (
                      <div key={`${ref.kind}-${ref.id}`} className="text-sm">
                        <Link
                          to={ref.path}
                          className="text-[#2F5BEA] dark:text-blue-400 underline hover:opacity-80"
                        >
                          {ref.title}
                        </Link>
                      </div>
                    ))
                  ) : articles.length > 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Not used on any page
                    </p>
                  ) : null}
                  {others.map((ref) => (
                    <div key={`${ref.kind}-${ref.id}`} className="text-sm">
                      <Link
                        to={ref.path}
                        className="text-[#2F5BEA] dark:text-blue-400 underline hover:opacity-80"
                      >
                        {ref.title}
                      </Link>
                      <span className="ml-1.5 text-xs text-muted-foreground capitalize">
                        ({ref.kind})
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <Separator />

            {/* Technical metadata */}
            <p className="text-xs text-muted-foreground tabular-nums">
              {file.size}
              {file.width && file.height ? ` · ${file.width} × ${file.height}` : ""}
              {file.last_modified ? ` · ${formatAddedDate(file.last_modified)}` : ""}
            </p>

            {/* Action row: Archive / Download / Delete */}
            <div className="grid grid-cols-3 gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full text-xs"
                onClick={() => void onArchiveToggle(file, !isArchived)}
                disabled={isArchiving}
              >
                {isArchiving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
                ) : isArchived ? (
                  <ArchiveRestore className="h-3.5 w-3.5 mr-1" />
                ) : (
                  <Archive className="h-3.5 w-3.5 mr-1" />
                )}
                {isArchived ? "Restore" : "Archive"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full text-xs"
                asChild
              >
                <a href={file.url} target="_blank" rel="noreferrer" download={fileName}>
                  <Download className="h-3.5 w-3.5 mr-1" />
                  Download
                </a>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full text-xs border-destructive/40 text-destructive hover:bg-destructive/10"
                onClick={() => onDeleteRequest(file)}
              >
                <Trash2 className="h-3.5 w-3.5 mr-1" />
                Delete
              </Button>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
