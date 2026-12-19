import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { isApiError } from "@/services/authenticatedFetch";
import { useAdminDashboard } from "@/services/dashboard/dashboard";
import { useToast } from "@/hooks/use-toast";
import {
  useStorageArchiveMutation,
  useStorageBatchDeleteMutation,
  useStorageCreateFolderMutation,
  useStorageDeleteMutation,
  useStorageFileDetail,
  useStorageFiles,
  useStorageRenameFolderMutation,
  useStorageRetryDescribeMutation,
  useStorageSearch,
  useStorageStats,
  useStorageUpdateMetadataMutation,
  useStorageUploadMutation,
} from "@/hooks/use-storage-files";
import {
  parseSearchQuery,
  type FileData,
  type SearchFilesInput,
  type SearchSort,
} from "@/services/storage";
import {
  DEFAULT_UPLOAD_CONCURRENCY,
  runWithConcurrencyLimit,
  type UploadQueueItem,
} from "@/lib/upload-queue";
import {
  EMPTY_FILTERS,
  filtersToChips,
  hasAnyFilter,
  looksLikeSentence,
  type ActiveFileFilters,
  type DateRangeValue,
  type MediaTypeValue,
  type OrientationValue,
} from "@/lib/search-query";
import { FileGrid } from "@/components/uploads/file-grid";
import { FileListTable } from "@/components/uploads/file-list-table";
import { FileDetailView } from "@/components/uploads/file-detail-view";
import { SelectionActionBar } from "@/components/uploads/selection-action-bar";
import { UploadQueueTray } from "@/components/uploads/upload-queue-tray";
import { FolderPlus, Plus, Search, Upload, X } from "lucide-react";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/dashboard/uploads")({
  component: UploadsPage,
});

type ViewMode = "grid" | "list";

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

function UploadsPage() {
  const [currentPath, setCurrentPath] = useState("");
  const [rawQuery, setRawQuery] = useState("");
  const [fastQuery, setFastQuery] = useState("");
  const [parsedFreeText, setParsedFreeText] = useState<string | null>(null);
  const [parsedFromSentence, setParsedFromSentence] = useState(false);
  const [filters, setFilters] = useState<ActiveFileFilters>(EMPTY_FILTERS);
  const [sortBy, setSortBy] = useState<SearchSort>("newest");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");

  const [detailTarget, setDetailTarget] = useState<FileData | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const lastSelectedIndexRef = useRef<number | null>(null);
  const [deleteTargets, setDeleteTargets] = useState<FileData[]>([]);
  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [addFilterOpen, setAddFilterOpen] = useState(false);
  const dragCounterRef = useRef(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const lastParsedQueryRef = useRef<string>("");

  const { setPageTitle } = useAdminDashboard();
  const { toast } = useToast();

  useEffect(() => {
    setPageTitle("Files");
  }, [setPageTitle]);

  // Focus search input when pressing '/'
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || detailTarget) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [detailTarget]);

  // Fast lexical debounce (~80ms for <150ms first paint)
  useEffect(() => {
    const timer = setTimeout(() => {
      setFastQuery(rawQuery);
    }, 80);
    return () => clearTimeout(timer);
  }, [rawQuery]);

  // Sentence query parser: ONLY runs when the query looks like a sentence.
  // Removing or editing a chip updates filters directly and NEVER re-calls this.
  useEffect(() => {
    const trimmed = rawQuery.trim();
    if (!trimmed) {
      lastParsedQueryRef.current = "";
      setParsedFreeText(null);
      setParsedFromSentence(false);
      return;
    }
    if (!looksLikeSentence(trimmed)) {
      setParsedFreeText(null);
      setParsedFromSentence(false);
      return;
    }
    if (lastParsedQueryRef.current === trimmed) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      lastParsedQueryRef.current = trimmed;
      parseSearchQuery(trimmed)
        .then((result) => {
          if (cancelled) return;
          const nextFilters: ActiveFileFilters = {
            used: result.filters.used ?? null,
            orientation: result.filters.orientation ?? null,
            folder: result.filters.folder ?? null,
            mediaType:
              result.filters.media_type && result.filters.media_type !== "all"
                ? result.filters.media_type
                : null,
            dateRange: result.filters.date_range ?? null,
            archived: result.filters.archived ?? null,
            tag: null,
          };
          const parsedAny = hasAnyFilter(nextFilters);
          setFilters(nextFilters);
          setParsedFreeText(result.free_text);
          setParsedFromSentence(parsedAny);
        })
        .catch(() => {
          if (cancelled) return;
          // Graceful degradation: fall back to raw query text with no error shown.
          setParsedFreeText(null);
          setParsedFromSentence(false);
        });
    }, 240);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [rawQuery]);

  const activeFolderPrefix = filters.folder
    ? `${filters.folder.replace(/\/+$/, "")}/`
    : currentPath || null;

  const effectiveSearchText = useMemo(() => {
    if (parsedFreeText !== null) return parsedFreeText.trim();
    return fastQuery.trim();
  }, [parsedFreeText, fastQuery]);

  const isSearchMode =
    rawQuery.trim().length > 0 || hasAnyFilter(filters);

  // Browse listing & quiet stats
  const { data: rootData } = useStorageFiles("");
  const { data: listData, isLoading: isListingFiles } = useStorageFiles(currentPath);
  const { data: statsData } = useStorageStats(currentPath || null);

  // Root Browse shows recent active files across folders right below the folder strip
  const rootRecentInput: SearchFilesInput | null = useMemo(() => {
    if (isSearchMode || currentPath !== "") return null;
    return {
      query: "",
      mode: "keyword",
      archived: false,
      sort: sortBy === "relevance" ? "newest" : sortBy,
      limit: 48,
    };
  }, [isSearchMode, currentPath, sortBy]);
  const { data: rootRecentData, isLoading: isLoadingRootRecent } =
    useStorageSearch(
      rootRecentInput,
      !isSearchMode && currentPath === "",
      "browse-root"
    );
  const isListing = isListingFiles || (!isSearchMode && currentPath === "" && isLoadingRootRecent);

  // Shared structured search payload
  const baseSearchInput: SearchFilesInput | null = useMemo(() => {
    if (!isSearchMode) return null;
    return {
      query: effectiveSearchText,
      prefix: activeFolderPrefix,
      media_type: filters.mediaType ?? "all",
      used: filters.used,
      archived: filters.archived === true ? true : false,
      date_range: filters.dateRange,
      orientation: filters.orientation,
      tags: filters.tag ? [filters.tag] : [],
      sort: effectiveSearchText ? "relevance" : sortBy,
      limit: 80,
    };
  }, [
    isSearchMode,
    effectiveSearchText,
    activeFolderPrefix,
    filters,
    sortBy,
  ]);

  // 1. Instant lexical search (<150ms)
  const lexicalInput = useMemo(
    () =>
      baseSearchInput
        ? { ...baseSearchInput, mode: "keyword" as const }
        : null,
    [baseSearchInput]
  );
  const { data: lexicalData } = useStorageSearch(
    lexicalInput,
    isSearchMode,
    "lexical"
  );

  // 2. Semantic + hybrid merge in parallel (only when there is free text)
  const semanticInput = useMemo(
    () =>
      baseSearchInput && effectiveSearchText.length > 0
        ? { ...baseSearchInput, mode: "hybrid" as const }
        : null,
    [baseSearchInput, effectiveSearchText]
  );
  const { data: semanticData } = useStorageSearch(
    semanticInput,
    Boolean(isSearchMode && effectiveSearchText.length > 0),
    "semantic"
  );

  // Quiet count of in-use matches when filtering Unused (powers dashed expansion card)
  const usedExpansionInput = useMemo(
    () =>
      baseSearchInput && filters.used === false
        ? { ...baseSearchInput, mode: "hybrid" as const, used: true }
        : null,
    [baseSearchInput, filters.used]
  );
  const { data: usedExpansionData } = useStorageSearch(
    usedExpansionInput,
    Boolean(isSearchMode && filters.used === false),
    "count"
  );

  // Detail view data (Used in + Similar files)
  const { data: detailData, isLoading: isLoadingDetail } = useStorageFileDetail(
    detailTarget ? { id: detailTarget.id, key: detailTarget.key } : null
  );

  const uploadMutation = useStorageUploadMutation();
  const deleteMutation = useStorageDeleteMutation();
  const batchDeleteMutation = useStorageBatchDeleteMutation();
  const archiveMutation = useStorageArchiveMutation();
  const retryDescribeMutation = useStorageRetryDescribeMutation();
  const updateMetadataMutation = useStorageUpdateMetadataMutation();
  const createFolderMutation = useStorageCreateFolderMutation();
  const renameFolderMutation = useStorageRenameFolderMutation();

  // Merge lexical + semantic results smoothly without flicker
  const { visibleFiles, matchReasonByKey } = useMemo(() => {
    const reasons = new Map<string, string>();
    if (!isSearchMode) {
      const files =
        currentPath === ""
          ? (rootRecentData?.hits ?? []).map((hit) => hit.file)
          : [...(listData?.files ?? [])];
      files.sort((a, b) => {
        switch (sortBy) {
          case "oldest":
            return a.last_modified.getTime() - b.last_modified.getTime();
          case "largest":
            return b.size_raw - a.size_raw;
          case "smallest":
            return a.size_raw - b.size_raw;
          case "name":
            return a.key.localeCompare(b.key);
          case "newest":
          case "relevance":
          default:
            return b.last_modified.getTime() - a.last_modified.getTime();
        }
      });
      return { visibleFiles: files, matchReasonByKey: reasons };
    }

    const primaryHits =
      effectiveSearchText && semanticData?.hits
        ? semanticData.hits
        : lexicalData?.hits ?? [];
    const secondaryHits =
      effectiveSearchText && semanticData?.hits ? lexicalData?.hits ?? [] : [];

    const seen = new Set<string>();
    const merged: FileData[] = [];

    for (const hit of primaryHits) {
      if (seen.has(hit.file.key)) continue;
      seen.add(hit.file.key);
      merged.push(hit.file);
      if (hit.match_reason) reasons.set(hit.file.key, hit.match_reason);
    }
    for (const hit of secondaryHits) {
      if (seen.has(hit.file.key)) continue;
      seen.add(hit.file.key);
      merged.push(hit.file);
      if (hit.match_reason) reasons.set(hit.file.key, hit.match_reason);
    }

    return { visibleFiles: merged, matchReasonByKey: reasons };
  }, [
    isSearchMode,
    currentPath,
    rootRecentData?.hits,
    listData?.files,
    sortBy,
    effectiveSearchText,
    semanticData?.hits,
    lexicalData?.hits,
  ]);

  const browseFolders = useMemo(
    () => (isSearchMode ? [] : listData?.folders ?? []),
    [isSearchMode, listData?.folders]
  );

  const allFolderNames = useMemo(() => {
    const names = (rootData?.folders ?? [])
      .filter((f) => !f.isHidden)
      .map((f) => f.name);
    return Array.from(new Set(names));
  }, [rootData?.folders]);

  const visibleByKey = useMemo(() => {
    const map = new Map<string, FileData>();
    for (const file of visibleFiles) map.set(file.key, file);
    return map;
  }, [visibleFiles]);

  const selectedFiles = useMemo(
    () =>
      Array.from(selectedKeys)
        .map((key) => visibleByKey.get(key))
        .filter((f): f is FileData => Boolean(f)),
    [selectedKeys, visibleByKey]
  );

  const activeChips = useMemo(() => filtersToChips(filters), [filters]);

  // Removing a chip updates structured filters directly — NEVER re-calls the LLM parser.
  const handleRemoveChip = useCallback((id: keyof ActiveFileFilters) => {
    setFilters((prev) => ({ ...prev, [id]: null }));
  }, []);

  const handleClearSearch = useCallback(() => {
    setRawQuery("");
    setFastQuery("");
    setParsedFreeText(null);
    setParsedFromSentence(false);
    setFilters(EMPTY_FILTERS);
    lastParsedQueryRef.current = "";
  }, []);

  // ── Bounded-concurrency upload queue (max 2 at once) ──

  const uploadFiles = useCallback(
    async (fileList: File[]) => {
      if (fileList.length === 0) return;

      const batchId = Date.now();
      const queueItems: UploadQueueItem[] = fileList.map((file, idx) => ({
        id: `${batchId}-${idx}-${file.name}`,
        file,
        key: `${currentPath}${file.name}`,
        status: "queued",
      }));

      setUploadQueue((prev) => [...queueItems, ...prev].slice(0, 30));

      const updateItem = (
        id: string,
        patch: Partial<Pick<UploadQueueItem, "status" | "error">>
      ) => {
        setUploadQueue((prev) =>
          prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
        );
      };

      const results = await runWithConcurrencyLimit(
        queueItems,
        DEFAULT_UPLOAD_CONCURRENCY,
        async (item) => {
          updateItem(item.id, { status: "uploading" });
          try {
            const res = await uploadMutation.mutateAsync({
              key: item.key,
              file: item.file,
            });
            updateItem(item.id, { status: "done" });
            return res;
          } catch (err) {
            const message = isApiError(err)
              ? err.message
              : err instanceof Error
                ? err.message
                : "Upload failed";
            updateItem(item.id, { status: "error", error: message });
            throw err;
          }
        }
      );

      const succeeded = results.filter((r) => r.status === "fulfilled").length;
      const failed = results.filter((r) => r.status === "rejected");

      if (failed.length === 0) {
        toast({
          title: `Uploaded ${succeeded} file${succeeded === 1 ? "" : "s"}`,
        });
      } else if (succeeded === 0) {
        const firstErr = failed[0].reason;
        const msg = isApiError(firstErr)
          ? firstErr.message
          : firstErr instanceof Error
            ? firstErr.message
            : "Upload failed";
        toast({ title: "Upload failed", description: msg, variant: "destructive" });
      } else {
        toast({
          title: `Uploaded ${succeeded}, ${failed.length} failed`,
          variant: "destructive",
        });
      }
    },
    [currentPath, toast, uploadMutation]
  );

  const handleFileUpload = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const inputFiles = event.target.files;
      if (!inputFiles || inputFiles.length === 0) return;
      await uploadFiles(Array.from(inputFiles));
      event.target.value = "";
    },
    [uploadFiles]
  );

  // ── Drag and drop ──

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer.types.includes("Files")) setIsDraggingOver(true);
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0;
      setIsDraggingOver(false);
    }
  }, []);

  const handleDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragCounterRef.current = 0;
      setIsDraggingOver(false);
      const dropped = Array.from(e.dataTransfer.files);
      if (dropped.length > 0) await uploadFiles(dropped);
    },
    [uploadFiles]
  );

  // ── Multi-select ──

  const handleToggleSelect = useCallback(
    (key: string, shiftKey: boolean) => {
      const idx = visibleFiles.findIndex((file) => file.key === key);
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        if (shiftKey && lastSelectedIndexRef.current !== null && idx >= 0) {
          const start = Math.min(lastSelectedIndexRef.current, idx);
          const end = Math.max(lastSelectedIndexRef.current, idx);
          for (let i = start; i <= end; i += 1) next.add(visibleFiles[i].key);
        } else if (next.has(key)) {
          next.delete(key);
        } else {
          next.add(key);
        }
        return next;
      });
      if (idx >= 0) lastSelectedIndexRef.current = idx;
    },
    [visibleFiles]
  );

  const handleToggleSelectAll = useCallback(() => {
    setSelectedKeys((prev) => {
      const allSelected =
        visibleFiles.length > 0 &&
        visibleFiles.every((file) => prev.has(file.key));
      if (allSelected) return new Set();
      return new Set(visibleFiles.map((file) => file.key));
    });
  }, [visibleFiles]);

  // ── Archive & Delete ──

  const handleArchiveKeys = useCallback(
    async (keys: string[], archived: boolean) => {
      if (keys.length === 0) return;
      try {
        await archiveMutation.mutateAsync({ keys, archived });
        setSelectedKeys((prev) => {
          const next = new Set(prev);
          for (const key of keys) next.delete(key);
          return next;
        });
        if (detailTarget && keys.includes(detailTarget.key)) {
          setDetailTarget((prev) =>
            prev
              ? { ...prev, archived_at: archived ? new Date() : null }
              : null
          );
        }
        toast({
          title: archived
            ? `Archived ${keys.length} file${keys.length === 1 ? "" : "s"}`
            : `Restored ${keys.length} file${keys.length === 1 ? "" : "s"}`,
        });
      } catch (err) {
        const msg = isApiError(err)
          ? err.message
          : err instanceof Error
            ? err.message
            : "Action failed";
        toast({ title: "Could not update files", description: msg, variant: "destructive" });
      }
    },
    [archiveMutation, detailTarget, toast]
  );

  const confirmDelete = useCallback(async () => {
    if (deleteTargets.length === 0) return;
    const targets = deleteTargets;
    setDeleteTargets([]);

    if (targets.length === 1) {
      const key = targets[0].key;
      try {
        await deleteMutation.mutateAsync(key);
        setSelectedKeys((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
        if (detailTarget?.key === key) setDetailTarget(null);
        toast({ title: "Deleted", description: key.split("/").pop() || key });
      } catch (err) {
        const msg = isApiError(err)
          ? err.message
          : err instanceof Error
            ? err.message
            : "Delete failed";
        toast({ title: "Could not delete file", description: msg, variant: "destructive" });
      }
      return;
    }

    try {
      const result = await batchDeleteMutation.mutateAsync(
        targets.map((f) => f.key)
      );
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        for (const key of result.deleted) next.delete(key);
        return next;
      });
      if (detailTarget && result.deleted.includes(detailTarget.key)) {
        setDetailTarget(null);
      }
      if (result.failed.length === 0) {
        toast({ title: `Deleted ${result.deleted.length} files` });
      } else {
        toast({
          title: `Deleted ${result.deleted.length}, skipped ${result.failed.length}`,
          description: result.failed[0]
            ? `${result.failed[0].key}: ${result.failed[0].reason}`
            : undefined,
        });
      }
    } catch (err) {
      const msg = isApiError(err)
        ? err.message
        : err instanceof Error
          ? err.message
          : "Delete failed";
      toast({ title: "Delete failed", description: msg, variant: "destructive" });
    }
  }, [deleteTargets, deleteMutation, batchDeleteMutation, detailTarget, toast]);

  // ── Metadata Save & Quiet Retry ──

  const handleSaveMetadata = useCallback(
    async (
      file: FileData,
      update: { alt_text: string; description: string; tags: string[] }
    ) => {
      try {
        const updated = await updateMetadataMutation.mutateAsync({
          id: file.id,
          key: file.key,
          alt_text: update.alt_text,
          description: update.description,
          tags: update.tags,
        });
        setDetailTarget(updated);
      } catch (err) {
        const msg = isApiError(err)
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not save changes";
        toast({ title: "Save failed", description: msg, variant: "destructive" });
      }
    },
    [updateMetadataMutation, toast]
  );

  const handleRetryDescribe = useCallback(
    async (file: FileData) => {
      try {
        await retryDescribeMutation.mutateAsync({ id: file.id, key: file.key });
      } catch {
        toast({
          title: "Couldn't describe this file",
          variant: "destructive",
        });
      }
    },
    [retryDescribeMutation, toast]
  );

  // ── Folder actions ──

  const handleCreateFolder = useCallback(async () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    setCreateFolderOpen(false);
    setNewFolderName("");
    try {
      await createFolderMutation.mutateAsync(`${currentPath}${trimmed}/`);
    } catch (err) {
      const msg = isApiError(err)
        ? err.message
        : err instanceof Error
          ? err.message
          : "Could not create folder";
      toast({ title: "Create folder failed", description: msg, variant: "destructive" });
    }
  }, [newFolderName, currentPath, createFolderMutation, toast]);

  const handleRenameFolder = useCallback(
    async (oldPath: string, newName: string) => {
      const cleanOld = oldPath.replace(/\/+$/, "");
      const parent = cleanOld.includes("/")
        ? cleanOld.slice(0, cleanOld.lastIndexOf("/") + 1)
        : "";
      try {
        await renameFolderMutation.mutateAsync({
          oldPath,
          newPath: `${parent}${newName}/`,
        });
      } catch (err) {
        const msg = isApiError(err)
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not rename folder";
        toast({ title: "Rename failed", description: msg, variant: "destructive" });
      }
    },
    [renameFolderMutation, toast]
  );

  const handleCopySelectedUrls = useCallback(() => {
    const urls = selectedFiles.map((f) => f.url).join("\n");
    navigator.clipboard
      .writeText(urls)
      .then(() =>
        toast({
          title: `Copied ${selectedFiles.length} link${selectedFiles.length === 1 ? "" : "s"}`,
        })
      )
      .catch(() =>
        toast({ title: "Failed to copy links", variant: "destructive" })
      );
  }, [selectedFiles, toast]);

  // ── Screen 3: Detail View ──
  if (detailTarget) {
    const liveFile = detailData?.file ?? detailTarget;
    return (
      <>
        <FileDetailView
          file={liveFile}
          usedIn={detailData?.used_in ?? []}
          similar={detailData?.similar ?? []}
          isLoadingDetail={isLoadingDetail}
          isSavingMetadata={updateMetadataMutation.isPending}
          isRetryingDescribe={retryDescribeMutation.isPending}
          isArchiving={archiveMutation.isPending}
          onBackToFiles={() => setDetailTarget(null)}
          onNavigateFolder={(folderPath) => {
            setDetailTarget(null);
            handleClearSearch();
            setCurrentPath(folderPath);
          }}
          onSelectFile={(nextFile) => setDetailTarget(nextFile)}
          onSaveMetadata={handleSaveMetadata}
          onRetryDescribe={handleRetryDescribe}
          onArchiveToggle={(f, archived) =>
            handleArchiveKeys([f.key], archived)
          }
          onDeleteRequest={(f) => setDeleteTargets([f])}
          onTagClick={(tag) => {
            setDetailTarget(null);
            setFilters({ ...EMPTY_FILTERS, tag });
          }}
        />
        <DeleteConfirmDialog
          targets={deleteTargets}
          onOpenChange={(open) => {
            if (!open) setDeleteTargets([]);
          }}
          onConfirm={() => void confirmDelete()}
        />
      </>
    );
  }

  const pathSegments = currentPath.split("/").filter(Boolean);
  const unusedCount = statsData?.unused_files ?? 0;
  const archivedCount = statsData?.archived_files ?? 0;
  const totalFilesCount = statsData?.total_files ?? visibleFiles.length;
  const totalBytesCount = statsData?.total_bytes ?? 0;

  const usedMoreCount =
    filters.used === false ? usedExpansionData?.total ?? 0 : 0;

  const expansionCard =
    isSearchMode && filters.used === false && usedMoreCount > 0
      ? {
          label: `Include files already in use (${usedMoreCount} more)`,
          onClick: () => setFilters((prev) => ({ ...prev, used: null })),
        }
      : null;

  const trySuggestions: Array<{ label: string; apply: () => void }> = [];
  if (isSearchMode) {
    if (!filters.folder && allFolderNames.length > 0) {
      const folder =
        allFolderNames.find((name) => name === "hero") ?? allFolderNames[0];
      trySuggestions.push({
        label: `Only in ${folder}`,
        apply: () => setFilters((prev) => ({ ...prev, folder })),
      });
    }
    if (!filters.orientation) {
      trySuggestions.push({
        label: "Wide images",
        apply: () =>
          setFilters((prev) => ({
            ...prev,
            orientation: "landscape",
            mediaType: "images",
          })),
      });
    }
    if (filters.used === null) {
      trySuggestions.push({
        label: "Unused only",
        apply: () => setFilters((prev) => ({ ...prev, used: false })),
      });
    }
  }

  return (
    <div
      className="flex flex-col flex-1 min-h-0 min-w-0 overflow-auto relative px-4 md:px-9 py-6"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="max-w-6xl w-full mx-auto flex flex-col gap-5 pb-24">
        {/* Header Row */}
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 min-w-0">
            {pathSegments.length === 0 ? (
              <h1 className="text-[28px] font-semibold tracking-tight leading-none">
                Files
              </h1>
            ) : (
              <div className="flex items-center gap-2 text-lg font-semibold min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setCurrentPath("");
                    setSelectedKeys(new Set());
                  }}
                  className="text-[#2F5BEA] dark:text-blue-400 hover:underline"
                >
                  Files
                </button>
                {pathSegments.map((segment, index) => {
                  const path = `${pathSegments.slice(0, index + 1).join("/")}/`;
                  const isLast = index === pathSegments.length - 1;
                  return (
                    <Fragment key={path}>
                      <span className="text-muted-foreground font-normal">/</span>
                      {isLast ? (
                        <span className="truncate">{segment}</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setCurrentPath(path);
                            setSelectedKeys(new Set());
                          }}
                          className="text-muted-foreground hover:text-foreground hover:underline"
                        >
                          {segment}
                        </button>
                      )}
                    </Fragment>
                  );
                })}
              </div>
            )}
          </div>

          {!isSearchMode ? (
            <div className="flex items-center gap-2 shrink-0">
              <Dialog
                open={createFolderOpen}
                onOpenChange={setCreateFolderOpen}
              >
                <DialogTrigger asChild>
                  <Button variant="outline" size="sm" className="h-9 px-3.5">
                    <FolderPlus className="h-4 w-4 mr-1.5" />
                    New folder
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>New folder</DialogTitle>
                  </DialogHeader>
                  <div className="py-3">
                    <Input
                      placeholder="Folder name"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void handleCreateFolder();
                      }}
                    />
                  </div>
                  <DialogFooter>
                    <DialogClose asChild>
                      <Button variant="outline">Cancel</Button>
                    </DialogClose>
                    <Button onClick={() => void handleCreateFolder()}>
                      Create
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>

              <div>
                <Input
                  id="file-upload"
                  type="file"
                  multiple
                  onChange={handleFileUpload}
                  className="hidden"
                />
                <Button
                  asChild
                  size="sm"
                  className="h-9 px-4 bg-[#2F5BEA] hover:bg-[#2449c7] text-white"
                >
                  <label htmlFor="file-upload" className="cursor-pointer">
                    <Upload className="h-4 w-4 mr-1.5" />
                    Upload
                  </label>
                </Button>
              </div>
            </div>
          ) : null}
        </div>

        {/* Single Search Box (Browse & Search share the exact same box) */}
        <div
          className={cn(
            "relative flex items-center rounded-xl bg-background transition-all",
            isSearchMode
              ? "border-2 border-[#2F5BEA] min-h-[52px] px-4 shadow-xs"
              : "border min-h-[46px] px-3.5 hover:border-foreground/30 focus-within:border-[#2F5BEA]"
          )}
        >
          <Search
            className={cn(
              "h-4 w-4 shrink-0 mr-3",
              isSearchMode
                ? "text-[#2F5BEA] dark:text-blue-400"
                : "text-muted-foreground"
            )}
          />
          <input
            ref={searchInputRef}
            type="text"
            value={rawQuery}
            onChange={(e) => setRawQuery(e.target.value)}
            placeholder="Search by name, or describe what you need"
            className="flex-1 bg-transparent border-0 outline-none text-sm md:text-[15px] placeholder:text-muted-foreground"
            aria-label="Search files"
          />
          {rawQuery || hasAnyFilter(filters) ? (
            <button
              type="button"
              onClick={handleClearSearch}
              className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/60"
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <kbd className="hidden sm:inline-flex h-6 w-6 items-center justify-center rounded border bg-muted/50 font-mono text-xs text-muted-foreground">
              /
            </kbd>
          )}
        </div>

        {/* Screen 1 Toolbar (Browse) OR Screen 2 "Understood as" Chip Bar (Search) */}
        {isSearchMode ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px] text-muted-foreground">
                {parsedFromSentence ? "Understood as" : "Filtered by"}
              </span>

              {activeChips.map((chip) => (
                <span
                  key={chip.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#2F5BEA]/30 bg-[#2F5BEA]/10 text-[#2F5BEA] dark:text-blue-300 px-3 py-1 text-xs font-medium"
                >
                  <span>{chip.label}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveChip(chip.id)}
                    className="hover:opacity-70"
                    aria-label={`Remove ${chip.label} filter`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}

              {parsedFreeText && parsedFreeText.trim().length > 0 ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#2F5BEA]/30 bg-[#2F5BEA]/10 text-[#2F5BEA] dark:text-blue-300 px-3 py-1 text-xs font-medium">
                  <span>{parsedFreeText}</span>
                  <button
                    type="button"
                    onClick={() => setParsedFreeText("")}
                    className="hover:opacity-70"
                    aria-label={`Remove ${parsedFreeText}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ) : null}

              {/* + Add filter popover */}
              <Popover open={addFilterOpen} onOpenChange={setAddFilterOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-full border bg-background px-3 py-1 text-xs text-muted-foreground hover:text-foreground hover:border-foreground/40 transition-colors"
                  >
                    <Plus className="h-3 w-3" />
                    Add filter
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-64 p-3 space-y-3">
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-muted-foreground">
                      Usage
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        variant={filters.used === false ? "secondary" : "outline"}
                        className="h-7 text-xs"
                        onClick={() => {
                          setFilters((p) => ({ ...p, used: false }));
                          setAddFilterOpen(false);
                        }}
                      >
                        Unused
                      </Button>
                      <Button
                        size="sm"
                        variant={filters.used === true ? "secondary" : "outline"}
                        className="h-7 text-xs"
                        onClick={() => {
                          setFilters((p) => ({ ...p, used: true }));
                          setAddFilterOpen(false);
                        }}
                      >
                        In use
                      </Button>
                      <Button
                        size="sm"
                        variant={filters.archived === true ? "secondary" : "outline"}
                        className="h-7 text-xs"
                        onClick={() => {
                          setFilters((p) => ({ ...p, archived: true }));
                          setAddFilterOpen(false);
                        }}
                      >
                        Archived
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-muted-foreground">
                      Shape
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          ["landscape", "Wide"],
                          ["portrait", "Portrait"],
                          ["square", "Square"],
                        ] as Array<[OrientationValue, string]>
                      ).map(([val, label]) => (
                        <Button
                          key={val}
                          size="sm"
                          variant={
                            filters.orientation === val ? "secondary" : "outline"
                          }
                          className="h-7 text-xs"
                          onClick={() => {
                            setFilters((p) => ({ ...p, orientation: val }));
                            setAddFilterOpen(false);
                          }}
                        >
                          {label}
                        </Button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-muted-foreground">
                      Type
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          ["images", "Images"],
                          ["documents", "Documents"],
                          ["other", "Other"],
                        ] as Array<[MediaTypeValue, string]>
                      ).map(([val, label]) => (
                        <Button
                          key={val}
                          size="sm"
                          variant={
                            filters.mediaType === val ? "secondary" : "outline"
                          }
                          className="h-7 text-xs"
                          onClick={() => {
                            setFilters((p) => ({ ...p, mediaType: val }));
                            setAddFilterOpen(false);
                          }}
                        >
                          {label}
                        </Button>
                      ))}
                    </div>
                  </div>

                  {allFolderNames.length > 0 ? (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-medium text-muted-foreground">
                        Folder
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {allFolderNames.map((folder) => (
                          <Button
                            key={folder}
                            size="sm"
                            variant={
                              filters.folder === folder ? "secondary" : "outline"
                            }
                            className="h-7 text-xs"
                            onClick={() => {
                              setFilters((p) => ({ ...p, folder }));
                              setAddFilterOpen(false);
                            }}
                          >
                            {folder}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </PopoverContent>
              </Popover>
            </div>

            <p className="text-xs text-muted-foreground">
              {visibleFiles.length} file{visibleFiles.length === 1 ? "" : "s"}
            </p>
          </div>
        ) : (
          /* Screen 1 Browse Toolbar */
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={filters.mediaType ?? "all"}
                onValueChange={(value) =>
                  setFilters((p) => ({
                    ...p,
                    mediaType:
                      value === "all" ? null : (value as MediaTypeValue),
                  }))
                }
              >
                <SelectTrigger className="h-8 w-auto min-w-[84px] rounded-full text-xs bg-background">
                  <SelectValue placeholder="Type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Type</SelectItem>
                  <SelectItem value="images">Images</SelectItem>
                  <SelectItem value="documents">Documents</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={filters.dateRange ?? "any"}
                onValueChange={(value) =>
                  setFilters((p) => ({
                    ...p,
                    dateRange:
                      value === "any" ? null : (value as DateRangeValue),
                  }))
                }
              >
                <SelectTrigger className="h-8 w-auto min-w-[84px] rounded-full text-xs bg-background">
                  <SelectValue placeholder="Date" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">Date</SelectItem>
                  <SelectItem value="today">Today</SelectItem>
                  <SelectItem value="7d">Last 7 days</SelectItem>
                  <SelectItem value="30d">Last 30 days</SelectItem>
                  <SelectItem value="year">Last year</SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={filters.folder ?? "all"}
                onValueChange={(value) =>
                  setFilters((p) => ({
                    ...p,
                    folder: value === "all" ? null : value,
                  }))
                }
              >
                <SelectTrigger className="h-8 w-auto min-w-[92px] rounded-full text-xs bg-background">
                  <SelectValue placeholder="Folder" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Folder</SelectItem>
                  {allFolderNames.map((folder) => (
                    <SelectItem key={folder} value={folder}>
                      {folder}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={
                  filters.archived === true
                    ? "archived"
                    : filters.used === false
                      ? "unused"
                      : filters.used === true
                        ? "used"
                        : "all"
                }
                onValueChange={(value) => {
                  if (value === "archived") {
                    setFilters((p) => ({ ...p, archived: true, used: null }));
                  } else if (value === "unused") {
                    setFilters((p) => ({ ...p, archived: null, used: false }));
                  } else if (value === "used") {
                    setFilters((p) => ({ ...p, archived: null, used: true }));
                  } else {
                    setFilters((p) => ({ ...p, archived: null, used: null }));
                  }
                }}
              >
                <SelectTrigger className="h-8 w-auto min-w-[96px] rounded-full text-xs bg-background">
                  <SelectValue placeholder="Used in" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Used in</SelectItem>
                  <SelectItem value="unused">Unused</SelectItem>
                  <SelectItem value="used">In use</SelectItem>
                  <SelectItem value="archived">
                    Archived{archivedCount > 0 ? ` (${archivedCount})` : ""}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center gap-2">
              <Select
                value={sortBy}
                onValueChange={(value) => setSortBy(value as SearchSort)}
              >
                <SelectTrigger className="h-8 w-auto min-w-[120px] rounded-full text-xs bg-background">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="newest">Newest first</SelectItem>
                  <SelectItem value="oldest">Oldest first</SelectItem>
                  <SelectItem value="largest">Largest first</SelectItem>
                  <SelectItem value="smallest">Smallest first</SelectItem>
                  <SelectItem value="name">Name A–Z</SelectItem>
                </SelectContent>
              </Select>

              <div className="inline-flex items-center rounded-lg border bg-background p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setViewMode("grid")}
                  className={cn(
                    "px-2.5 py-1 rounded-md font-medium transition-colors",
                    viewMode === "grid"
                      ? "bg-foreground text-background"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  Grid
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("list")}
                  className={cn(
                    "px-2.5 py-1 rounded-md font-medium transition-colors",
                    viewMode === "list"
                      ? "bg-foreground text-background"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  List
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Quiet Unused Banner (Browse only, shown only when unused files exist) */}
        {!isSearchMode && unusedCount > 0 ? (
          <div className="flex items-center justify-between gap-3 rounded-xl bg-[#2F5BEA]/8 dark:bg-blue-500/10 border border-[#2F5BEA]/15 px-4 py-3 text-sm">
            <span className="text-foreground/90">
              {unusedCount} file{unusedCount === 1 ? " isn't" : "s aren't"} used
              in any article or page yet.
            </span>
            <button
              type="button"
              onClick={() => setFilters({ ...EMPTY_FILTERS, used: false })}
              className="text-[#2F5BEA] dark:text-blue-400 underline font-medium shrink-0 hover:opacity-80"
            >
              Review them
            </button>
          </div>
        ) : null}

        {/* Main Content Grid / List */}
        {visibleFiles.length === 0 && browseFolders.length === 0 && !isListing ? (
          <div className="flex flex-col items-center justify-center h-56 rounded-xl border border-dashed text-center p-6 gap-2 text-muted-foreground">
            <p className="text-sm font-medium text-foreground">
              {isSearchMode ? "No files match this search" : "No files here yet"}
            </p>
            <p className="text-xs">
              {isSearchMode
                ? "Try removing a filter or using broader words."
                : "Drop files anywhere on this page or click Upload."}
            </p>
            {isSearchMode ? (
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={handleClearSearch}
              >
                Clear search
              </Button>
            ) : null}
          </div>
        ) : viewMode === "list" ? (
          <FileListTable
            folders={browseFolders}
            files={visibleFiles}
            selectedKeys={selectedKeys}
            matchReasonByKey={matchReasonByKey}
            isLoading={isListing}
            onToggleSelect={handleToggleSelect}
            onToggleSelectAll={handleToggleSelectAll}
            onOpenDetail={(file) => setDetailTarget(file)}
            onArchiveToggle={(file, archived) =>
              void handleArchiveKeys([file.key], archived)
            }
            onDeleteRequest={(file) => setDeleteTargets([file])}
            onFolderClick={(path) => {
              setCurrentPath(path);
              setSelectedKeys(new Set());
            }}
          />
        ) : (
          <FileGrid
            mode={isSearchMode ? "search" : "browse"}
            folders={browseFolders}
            files={visibleFiles}
            selectedKeys={selectedKeys}
            matchReasonByKey={matchReasonByKey}
            expansionCard={expansionCard}
            isLoading={isListing}
            onToggleSelect={handleToggleSelect}
            onOpenDetail={(file) => setDetailTarget(file)}
            onArchiveToggle={(file, archived) =>
              void handleArchiveKeys([file.key], archived)
            }
            onDeleteRequest={(file) => setDeleteTargets([file])}
            onFolderClick={(path) => {
              setCurrentPath(path);
              setSelectedKeys(new Set());
            }}
            onRenameFolder={handleRenameFolder}
          />
        )}

        {/* Follow-up "Try" suggestions row in Search mode */}
        {isSearchMode && trySuggestions.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-xs text-muted-foreground">Try</span>
            {trySuggestions.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.apply}
                className="rounded-full border bg-background px-3 py-1 text-xs text-foreground hover:bg-accent/50 transition-colors"
              >
                {item.label}
              </button>
            ))}
          </div>
        ) : null}

        {/* Quiet Single-Line Storage Footer (Browse mode) */}
        {!isSearchMode ? (
          <p className="text-xs text-muted-foreground pt-2">
            {totalFilesCount} file{totalFilesCount === 1 ? "" : "s"} ·{" "}
            {formatTotalBytes(totalBytesCount)}
            {archivedCount > 0 ? (
              <>
                {" "}
                ·{" "}
                <button
                  type="button"
                  onClick={() =>
                    setFilters({ ...EMPTY_FILTERS, archived: true })
                  }
                  className="hover:underline"
                >
                  {archivedCount} archived
                </button>
              </>
            ) : null}
          </p>
        ) : null}
      </div>

      {/* Floating Selection Action Bar */}
      <SelectionActionBar
        selectedFiles={selectedFiles}
        totalVisibleCount={visibleFiles.length}
        viewingArchived={filters.archived === true}
        isDeleting={batchDeleteMutation.isPending || deleteMutation.isPending}
        isArchiving={archiveMutation.isPending}
        onSelectAllVisible={() =>
          setSelectedKeys(new Set(visibleFiles.map((f) => f.key)))
        }
        onClearSelection={() => setSelectedKeys(new Set())}
        onCopyUrls={handleCopySelectedUrls}
        onArchiveSelected={(archived) =>
          void handleArchiveKeys(
            selectedFiles.map((f) => f.key),
            archived
          )
        }
        onDeleteSelected={() => setDeleteTargets(selectedFiles)}
      />

      {/* Bounded Upload Queue Tray */}
      <UploadQueueTray
        items={uploadQueue}
        concurrencyLimit={DEFAULT_UPLOAD_CONCURRENCY}
        onDismiss={() => setUploadQueue([])}
      />

      {/* Explicit Delete Confirmation */}
      <DeleteConfirmDialog
        targets={deleteTargets}
        onOpenChange={(open) => {
          if (!open) setDeleteTargets([]);
        }}
        onConfirm={() => void confirmDelete()}
      />

      {/* Full-pane Drag Overlay */}
      {isDraggingOver ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/85 backdrop-blur-sm border-2 border-dashed border-[#2F5BEA] pointer-events-none">
          <div className="flex flex-col items-center gap-2 text-[#2F5BEA] dark:text-blue-400">
            <Upload className="h-12 w-12" />
            <p className="text-base font-medium">
              Drop to upload to{" "}
              <span className="font-mono">{currentPath || "/"}</span>
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function DeleteConfirmDialog({
  targets,
  onOpenChange,
  onConfirm,
}: {
  targets: FileData[];
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  const referencedCount = targets.filter((f) => f.reference_count > 0).length;
  return (
    <AlertDialog open={targets.length > 0} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            Delete {targets.length} file{targets.length === 1 ? "" : "s"}?
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2.5 text-sm">
              <p>
                This permanently removes the file{targets.length === 1 ? "" : "s"}{" "}
                from storage. Use Archive instead if you just want to hide{" "}
                {targets.length === 1 ? "it" : "them"} from view.
              </p>
              {referencedCount > 0 ? (
                <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-700 dark:text-amber-300">
                  {referencedCount} selected file
                  {referencedCount === 1 ? " is" : "s are"} currently used in an
                  article or page and will be protected from deletion.
                </p>
              ) : null}
              <ul className="max-h-32 overflow-y-auto rounded-md border bg-muted/30 p-2 space-y-1 font-mono text-xs">
                {targets.slice(0, 8).map((file) => (
                  <li key={file.key} className="truncate">
                    {file.key}
                  </li>
                ))}
                {targets.length > 8 ? (
                  <li className="text-muted-foreground">
                    …and {targets.length - 8} more
                  </li>
                ) : null}
              </ul>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={onConfirm}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
