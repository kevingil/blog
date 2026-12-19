import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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
import { isApiError } from "@/services/authenticatedFetch";
import { useAdminDashboard } from "@/services/dashboard/dashboard";
import { useToast } from "@/hooks/use-toast";
import {
  useStorageFiles,
  useStorageStats,
  useStorageSearch,
  useStorageUploadMutation,
  useStorageDeleteMutation,
  useStorageBatchDeleteMutation,
  useStorageIndexMutation,
  useStorageUpdateMetadataMutation,
  useStorageCreateFolderMutation,
  useStorageRenameFolderMutation,
} from "@/hooks/use-storage-files";
import type {
  FileData,
  OrientationFilter,
  SearchFilesInput,
  SearchSort,
} from "@/services/storage";
import {
  DEFAULT_UPLOAD_CONCURRENCY,
  runWithConcurrencyLimit,
  type UploadQueueItem,
} from "@/lib/upload-queue";
import { StorageStatsBar } from "@/components/uploads/storage-stats-bar";
import {
  SearchAndFilterBar,
  type IndexFilter,
  type MediaFilter,
  type UiSearchMode,
  type UsageFilter,
  type ViewMode,
} from "@/components/uploads/search-and-filter-bar";
import { FileGrid, type FileMatchMeta } from "@/components/uploads/file-grid";
import { FileListTable } from "@/components/uploads/file-list-table";
import { FileDetailDialog } from "@/components/uploads/file-detail-dialog";
import { SelectionActionBar } from "@/components/uploads/selection-action-bar";
import { UploadQueueTray } from "@/components/uploads/upload-queue-tray";
import { Upload, Sparkles, FolderOpen } from "lucide-react";

export const Route = createFileRoute("/dashboard/uploads")({
  component: UploadsPage,
});

function UploadsPage() {
  const [currentPath, setCurrentPath] = useState("");
  const [searchMode, setSearchMode] = useState<UiSearchMode>("filter");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [submittedAgenticQuery, setSubmittedAgenticQuery] = useState("");
  const [agenticNonce, setAgenticNonce] = useState(0);
  const [searchAllFolders, setSearchAllFolders] = useState(true);

  const [mediaFilter, setMediaFilter] = useState<MediaFilter>("all");
  const [usageFilter, setUsageFilter] = useState<UsageFilter>("all");
  const [indexFilter, setIndexFilter] = useState<IndexFilter>("all");
  const [orientationFilter, setOrientationFilter] = useState<
    OrientationFilter | "all"
  >("all");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<SearchSort>("newest");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");

  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const lastSelectedIndexRef = useRef<number | null>(null);
  const [inspectedKey, setInspectedKey] = useState<string | null>(null);
  const [deleteTargets, setDeleteTargets] = useState<FileData[]>([]);
  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const dragCounterRef = useRef(0);

  const { setPageTitle } = useAdminDashboard();
  const { toast } = useToast();

  useEffect(() => {
    setPageTitle("Files");
  }, [setPageTitle]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchQuery);
    }, 320);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Switch default sort when entering/leaving AI search mode
  const handleSearchModeChange = useCallback((mode: UiSearchMode) => {
    setSearchMode(mode);
    if (mode === "semantic" || mode === "agentic") {
      setSortBy("relevance");
    } else if (sortBy === "relevance") {
      setSortBy("newest");
    }
  }, [sortBy]);

  const { data: listData, isLoading: isListing, error: listError } =
    useStorageFiles(currentPath);
  const { data: statsData, isLoading: isStatsLoading } = useStorageStats(
    searchAllFolders ? null : currentPath || null
  );

  const isSemanticActive =
    searchMode === "semantic" && debouncedQuery.trim().length > 0;
  const isAgenticActive =
    searchMode === "agentic" && submittedAgenticQuery.trim().length > 0;
  const isAiSearchActive = isSemanticActive || isAgenticActive;

  const searchInput: SearchFilesInput | null = useMemo(() => {
    if (!isAiSearchActive) return null;
    const activeQuery =
      searchMode === "agentic"
        ? submittedAgenticQuery.trim()
        : debouncedQuery.trim();
    return {
      query: activeQuery,
      mode: searchMode === "agentic" ? "agentic" : "hybrid",
      prefix: searchAllFolders ? null : currentPath || null,
      only_images: mediaFilter === "images",
      unused_only: usageFilter === "unused",
      indexed_only: indexFilter === "indexed",
      tags: selectedTags,
      orientation: orientationFilter === "all" ? null : orientationFilter,
      sort: sortBy,
      limit: 80,
      // Include nonce via query key only when user explicitly re-runs agentic search
      ...(searchMode === "agentic" ? { _nonce: agenticNonce } : {}),
    } as SearchFilesInput;
  }, [
    isAiSearchActive,
    searchMode,
    submittedAgenticQuery,
    debouncedQuery,
    searchAllFolders,
    currentPath,
    mediaFilter,
    usageFilter,
    indexFilter,
    selectedTags,
    orientationFilter,
    sortBy,
    agenticNonce,
  ]);

  const {
    data: searchData,
    isFetching: isSearching,
    error: searchError,
  } = useStorageSearch(searchInput, isAiSearchActive);

  const uploadMutation = useStorageUploadMutation();
  const deleteMutation = useStorageDeleteMutation();
  const batchDeleteMutation = useStorageBatchDeleteMutation();
  const indexMutation = useStorageIndexMutation();
  const updateMetadataMutation = useStorageUpdateMetadataMutation();
  const createFolderMutation = useStorageCreateFolderMutation();
  const renameFolderMutation = useStorageRenameFolderMutation();

  const folders = useMemo(() => {
    if (isAiSearchActive) return [];
    const raw = listData?.folders ?? [];
    if (!debouncedQuery.trim() || searchMode !== "filter") return raw;
    const needle = debouncedQuery.trim().toLowerCase();
    return raw.filter((folder) => folder.name.toLowerCase().includes(needle));
  }, [isAiSearchActive, listData?.folders, debouncedQuery, searchMode]);

  const matchMetaByKey = useMemo(() => {
    const map = new Map<string, FileMatchMeta>();
    if (isAiSearchActive && searchData?.hits) {
      for (const hit of searchData.hits) {
        map.set(hit.file.key, {
          score: hit.score,
          matchReason: hit.match_reason,
        });
      }
    }
    return map;
  }, [isAiSearchActive, searchData?.hits]);

  const visibleFiles = useMemo(() => {
    let base: FileData[] = isAiSearchActive
      ? (searchData?.hits ?? []).map((hit) => hit.file)
      : (listData?.files ?? []);

    if (!isAiSearchActive) {
      if (debouncedQuery.trim() && searchMode === "filter") {
        const needle = debouncedQuery.trim().toLowerCase();
        base = base.filter((file) => {
          const name = (file.key.split("/").pop() || file.key).toLowerCase();
          return (
            name.includes(needle) ||
            file.key.toLowerCase().includes(needle) ||
            (file.ai_caption ?? "").toLowerCase().includes(needle) ||
            (file.ai_description ?? "").toLowerCase().includes(needle) ||
            file.ai_tags.some((tag) => tag.toLowerCase().includes(needle))
          );
        });
      }
    }

    // Apply client-side faceted filters consistently in both modes
    const filtered = base.filter((file) => {
      if (mediaFilter === "images" && !file.is_image) return false;
      if (mediaFilter === "other" && file.is_image) return false;
      if (usageFilter === "unused" && file.reference_count > 0) return false;
      if (usageFilter === "used" && file.reference_count === 0) return false;
      if (indexFilter === "indexed" && !file.ai_indexed_at) return false;
      if (indexFilter === "unindexed" && file.ai_indexed_at) return false;
      if (orientationFilter !== "all") {
        if (!file.width || !file.height) return false;
        if (orientationFilter === "landscape" && !(file.width > file.height))
          return false;
        if (orientationFilter === "portrait" && !(file.height > file.width))
          return false;
        if (orientationFilter === "square" && file.width !== file.height)
          return false;
      }
      if (selectedTags.length > 0) {
        const hasAll = selectedTags.every((tag) => file.ai_tags.includes(tag));
        if (!hasAll) return false;
      }
      return true;
    });

    if (isAiSearchActive && sortBy === "relevance") {
      return filtered;
    }

    return [...filtered].sort((a, b) => {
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
  }, [
    isAiSearchActive,
    searchData?.hits,
    listData?.files,
    debouncedQuery,
    searchMode,
    mediaFilter,
    usageFilter,
    indexFilter,
    orientationFilter,
    selectedTags,
    sortBy,
  ]);

  const visibleByKey = useMemo(() => {
    const map = new Map<string, FileData>();
    for (const file of visibleFiles) {
      map.set(file.key, file);
    }
    return map;
  }, [visibleFiles]);

  const selectedFiles = useMemo(
    () =>
      Array.from(selectedKeys)
        .map((key) => visibleByKey.get(key))
        .filter((file): file is FileData => Boolean(file)),
    [selectedKeys, visibleByKey]
  );

  const inspectedIndex = useMemo(() => {
    if (!inspectedKey) return -1;
    return visibleFiles.findIndex((file) => file.key === inspectedKey);
  }, [inspectedKey, visibleFiles]);

  const inspectedFile = inspectedIndex >= 0 ? visibleFiles[inspectedIndex] : null;

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    mediaFilter !== "all" ||
    usageFilter !== "all" ||
    indexFilter !== "all" ||
    orientationFilter !== "all" ||
    selectedTags.length > 0;

  const handleResetAllFilters = useCallback(() => {
    setSearchQuery("");
    setDebouncedQuery("");
    setSubmittedAgenticQuery("");
    setMediaFilter("all");
    setUsageFilter("all");
    setIndexFilter("all");
    setOrientationFilter("all");
    setSelectedTags([]);
  }, []);

  const handleSubmitSearch = useCallback(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) return;
    if (searchMode === "agentic") {
      setSubmittedAgenticQuery(trimmed);
      setAgenticNonce((n) => n + 1);
    } else if (searchMode === "semantic") {
      setDebouncedQuery(trimmed);
    }
  }, [searchMode, searchQuery]);

  // ── Bounded-concurrency multi-file upload queue ──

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
          description: `Saved to ${currentPath || "/"} and indexed for AI search.`,
        });
      } else if (succeeded === 0) {
        const firstErr = failed[0].reason;
        const msg = isApiError(firstErr)
          ? firstErr.message
          : firstErr instanceof Error
            ? firstErr.message
            : "All uploads failed";
        toast({
          title: "Upload failed",
          description: msg,
          variant: "destructive",
        });
      } else {
        toast({
          title: "Upload partially completed",
          description: `${succeeded} uploaded, ${failed.length} failed.`,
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
    if (e.dataTransfer.types.includes("Files")) {
      setIsDraggingOver(true);
    }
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
      if (dropped.length > 0) {
        await uploadFiles(dropped);
      }
    },
    [uploadFiles]
  );

  // ── Multi-select ──

  const handleToggleSelect = useCallback(
    (key: string, shiftKey: boolean) => {
      const idx = visibleFiles.findIndex((file) => file.key === key);
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        if (
          shiftKey &&
          lastSelectedIndexRef.current !== null &&
          idx >= 0
        ) {
          const start = Math.min(lastSelectedIndexRef.current, idx);
          const end = Math.max(lastSelectedIndexRef.current, idx);
          for (let i = start; i <= end; i += 1) {
            next.add(visibleFiles[i].key);
          }
        } else if (next.has(key)) {
          next.delete(key);
        } else {
          next.add(key);
        }
        return next;
      });
      if (idx >= 0) {
        lastSelectedIndexRef.current = idx;
      }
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

  const handleSelectUnusedVisible = useCallback(() => {
    setSelectedKeys(
      new Set(
        visibleFiles
          .filter((file) => file.reference_count === 0)
          .map((file) => file.key)
      )
    );
  }, [visibleFiles]);

  // ── Delete (single & batch with confirmation) ──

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
        if (inspectedKey === key) setInspectedKey(null);
        toast({ title: "Deleted", description: key });
      } catch (err) {
        const msg = isApiError(err)
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to delete file";
        toast({
          title: "Delete blocked",
          description: msg,
          variant: "destructive",
        });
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
      if (inspectedKey && result.deleted.includes(inspectedKey)) {
        setInspectedKey(null);
      }
      if (result.failed.length === 0) {
        toast({
          title: `Deleted ${result.deleted.length} files`,
          description: "Removed from storage and database.",
        });
      } else {
        toast({
          title: `Deleted ${result.deleted.length}, skipped ${result.failed.length}`,
          description: result.failed[0]
            ? `${result.failed[0].key}: ${result.failed[0].reason}`
            : undefined,
          variant: result.deleted.length === 0 ? "destructive" : "default",
        });
      }
    } catch (err) {
      const msg = isApiError(err)
        ? err.message
        : err instanceof Error
          ? err.message
          : "Batch delete failed";
      toast({
        title: "Delete failed",
        description: msg,
        variant: "destructive",
      });
    }
  }, [deleteTargets, deleteMutation, batchDeleteMutation, inspectedKey, toast]);

  // ── AI Indexing & Metadata Editing ──

  const handleIndexUnindexed = useCallback(async () => {
    try {
      const res = await indexMutation.mutateAsync({
        prefix: searchAllFolders ? null : currentPath || null,
        limit: 25,
      });
      toast({
        title: `Indexed ${res.indexed} image${res.indexed === 1 ? "" : "s"}`,
        description:
          res.failed > 0
            ? `${res.failed} failed to index.`
            : "Ready for semantic & agentic AI search.",
      });
    } catch (err) {
      const msg = isApiError(err)
        ? err.message
        : err instanceof Error
          ? err.message
          : "Indexing failed";
      toast({ title: "AI indexing failed", description: msg, variant: "destructive" });
    }
  }, [indexMutation, searchAllFolders, currentPath, toast]);

  const handleIndexSingleFile = useCallback(
    async (file: FileData) => {
      try {
        await indexMutation.mutateAsync({
          id: file.id,
          key: file.key,
          force: true,
        });
        toast({
          title: "AI analysis updated",
          description: file.key.split("/").pop() || file.key,
        });
      } catch (err) {
        const msg = isApiError(err)
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not analyze image";
        toast({ title: "AI analysis failed", description: msg, variant: "destructive" });
      }
    },
    [indexMutation, toast]
  );

  const handleIndexSelected = useCallback(async () => {
    const images = selectedFiles.filter((file) => file.is_image);
    let indexed = 0;
    let failed = 0;
    for (const file of images) {
      try {
        await indexMutation.mutateAsync({ id: file.id, key: file.key, force: true });
        indexed += 1;
      } catch {
        failed += 1;
      }
    }
    toast({
      title: `Indexed ${indexed} image${indexed === 1 ? "" : "s"}`,
      description: failed > 0 ? `${failed} failed.` : undefined,
      variant: failed > 0 && indexed === 0 ? "destructive" : "default",
    });
  }, [selectedFiles, indexMutation, toast]);

  const handleSaveMetadata = useCallback(
    async (
      file: FileData,
      update: { ai_caption: string; ai_description: string; ai_tags: string[] }
    ) => {
      try {
        await updateMetadataMutation.mutateAsync({
          id: file.id,
          key: file.key,
          ai_caption: update.ai_caption,
          ai_description: update.ai_description,
          ai_tags: update.ai_tags,
        });
        toast({
          title: "Metadata saved",
          description: "Updated caption, tags, and search embedding.",
        });
      } catch (err) {
        const msg = isApiError(err)
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not save metadata";
        toast({ title: "Save failed", description: msg, variant: "destructive" });
      }
    },
    [updateMetadataMutation, toast]
  );

  // ── Folder actions ──

  const handleCreateFolder = useCallback(
    async (folderName: string) => {
      const path = `${currentPath}${folderName}/`;
      try {
        await createFolderMutation.mutateAsync(path);
        toast({ title: "Folder created", description: folderName });
      } catch (err) {
        const msg = isApiError(err)
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to create folder";
        toast({ title: "Create folder failed", description: msg, variant: "destructive" });
      }
    },
    [currentPath, createFolderMutation, toast]
  );

  const handleRenameFolder = useCallback(
    async (oldPath: string, newName: string) => {
      const cleanOld = oldPath.replace(/\/+$/, "");
      const parent = cleanOld.includes("/")
        ? cleanOld.slice(0, cleanOld.lastIndexOf("/") + 1)
        : "";
      const newPath = `${parent}${newName}/`;
      try {
        await renameFolderMutation.mutateAsync({ oldPath, newPath });
        toast({ title: "Folder renamed", description: newName });
      } catch (err) {
        const msg = isApiError(err)
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to rename folder";
        toast({ title: "Rename failed", description: msg, variant: "destructive" });
      }
    },
    [renameFolderMutation, toast]
  );

  const handleToggleTag = useCallback((tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  }, []);

  const handleNavigateInspector = useCallback(
    (delta: -1 | 1) => {
      if (visibleFiles.length <= 1 || inspectedIndex < 0) return;
      const nextIndex =
        (inspectedIndex + delta + visibleFiles.length) % visibleFiles.length;
      setInspectedKey(visibleFiles[nextIndex].key);
    },
    [visibleFiles, inspectedIndex]
  );

  const handleCopySelectedUrls = useCallback(() => {
    const urls = selectedFiles.map((file) => file.url).join("\n");
    navigator.clipboard
      .writeText(urls)
      .then(() =>
        toast({
          title: `Copied ${selectedFiles.length} URL${selectedFiles.length === 1 ? "" : "s"}`,
        })
      )
      .catch(() =>
        toast({ title: "Failed to copy URLs", variant: "destructive" })
      );
  }, [selectedFiles, toast]);

  const activeError = searchError || listError;
  const errorMessage = activeError
    ? activeError instanceof Error
      ? activeError.message
      : "An unknown error occurred"
    : null;

  const isLoadingView = isAiSearchActive ? isSearching : isListing;
  const isEmpty = !isLoadingView && folders.length === 0 && visibleFiles.length === 0;
  const unusedVisibleCount = visibleFiles.filter(
    (file) => file.reference_count === 0
  ).length;
  const referencedDeleteCount = deleteTargets.filter(
    (file) => file.reference_count > 0
  ).length;

  return (
    <div
      className="flex flex-col flex-1 min-h-0 min-w-0 p-2 md:p-4 gap-3.5 h-full overflow-hidden relative"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {errorMessage ? (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardContent className="py-2.5 px-3.5 text-sm">
            <span className="font-semibold text-destructive">Error:</span>{" "}
            {errorMessage}
          </CardContent>
        </Card>
      ) : null}

      {/* Summary & AI Index Stats */}
      <StorageStatsBar
        stats={statsData}
        isLoading={isStatsLoading}
        isIndexing={indexMutation.isPending}
        unusedOnlyActive={usageFilter === "unused"}
        onToggleUnusedOnly={() =>
          setUsageFilter((prev) => (prev === "unused" ? "all" : "unused"))
        }
        onIndexUnindexed={handleIndexUnindexed}
      />

      {/* Search, AI Modes, Filters & Actions */}
      <SearchAndFilterBar
        currentPath={currentPath}
        onNavigateToPath={(path) => {
          setCurrentPath(path);
          setSelectedKeys(new Set());
        }}
        searchMode={searchMode}
        onSearchModeChange={handleSearchModeChange}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        onSubmitSearch={handleSubmitSearch}
        searchAllFolders={searchAllFolders}
        onToggleSearchAllFolders={() => setSearchAllFolders((prev) => !prev)}
        isSearching={isSearching}
        searchAnswer={searchData?.answer}
        searchSteps={searchData?.steps ?? []}
        searchFallbackUsed={searchData?.fallback_used}
        searchResultCount={isAiSearchActive ? visibleFiles.length : undefined}
        mediaFilter={mediaFilter}
        onMediaFilterChange={setMediaFilter}
        usageFilter={usageFilter}
        onUsageFilterChange={setUsageFilter}
        indexFilter={indexFilter}
        onIndexFilterChange={setIndexFilter}
        orientationFilter={orientationFilter}
        onOrientationFilterChange={setOrientationFilter}
        selectedTags={selectedTags}
        onToggleTag={handleToggleTag}
        availableTags={statsData?.top_tags ?? []}
        sortBy={sortBy}
        onSortByChange={setSortBy}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        onFileUpload={handleFileUpload}
        onCreateFolder={handleCreateFolder}
        onResetAllFilters={handleResetAllFilters}
        hasActiveFilters={hasActiveFilters}
      />

      {/* Main Content Area */}
      <div className="flex-1 min-h-0 min-w-0 overflow-auto">
        {isEmpty ? (
          <div className="flex flex-col items-center justify-center h-64 text-muted-foreground gap-3 border rounded-xl border-dashed bg-muted/10 p-6 text-center">
            {hasActiveFilters ? (
              <>
                <Sparkles className="h-9 w-9 opacity-60" />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-foreground">
                    No files match your search or filters
                  </p>
                  <p className="text-xs">
                    Try broadening your query, switching to Agentic AI search, or
                    resetting active filters.
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={handleResetAllFilters}>
                  Reset filters
                </Button>
              </>
            ) : (
              <>
                <FolderOpen className="h-10 w-10 opacity-60" />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-foreground">
                    Drop files here or click Upload
                  </p>
                  <p className="text-xs">
                    Files upload to{" "}
                    <span className="font-mono">{currentPath || "/"}</span> (max{" "}
                    {DEFAULT_UPLOAD_CONCURRENCY} at a time) and auto-index for AI
                    search.
                  </p>
                </div>
              </>
            )}
          </div>
        ) : viewMode === "list" ? (
          <FileListTable
            folders={folders}
            files={visibleFiles}
            selectedKeys={selectedKeys}
            matchMetaByKey={matchMetaByKey}
            isLoading={isLoadingView}
            onToggleSelect={handleToggleSelect}
            onToggleSelectAll={handleToggleSelectAll}
            onInspectFile={(file) => setInspectedKey(file.key)}
            onDeleteRequest={(file) => setDeleteTargets([file])}
            onIndexFile={handleIndexSingleFile}
            onFolderClick={(path) => {
              setCurrentPath(path);
              setSelectedKeys(new Set());
            }}
          />
        ) : (
          <FileGrid
            folders={folders}
            files={visibleFiles}
            density={viewMode === "compact" ? "compact" : "comfortable"}
            selectedKeys={selectedKeys}
            matchMetaByKey={matchMetaByKey}
            isLoading={isLoadingView}
            onToggleSelect={handleToggleSelect}
            onInspectFile={(file) => setInspectedKey(file.key)}
            onDeleteRequest={(file) => setDeleteTargets([file])}
            onIndexFile={handleIndexSingleFile}
            onFolderClick={(path) => {
              setCurrentPath(path);
              setSelectedKeys(new Set());
            }}
            onRenameFolder={handleRenameFolder}
          />
        )}
      </div>

      {/* Unified Lightbox & AI Metadata Inspector */}
      <FileDetailDialog
        file={inspectedFile}
        open={Boolean(inspectedFile)}
        onOpenChange={(open) => {
          if (!open) setInspectedKey(null);
        }}
        currentIndex={inspectedIndex}
        totalCount={visibleFiles.length}
        onNavigate={handleNavigateInspector}
        onDeleteRequest={(file) => setDeleteTargets([file])}
        onIndexFile={handleIndexSingleFile}
        onSaveMetadata={handleSaveMetadata}
        onTagClick={(tag) => {
          if (!selectedTags.includes(tag)) {
            setSelectedTags((prev) => [...prev, tag]);
          }
        }}
        isIndexing={indexMutation.isPending}
        isSavingMetadata={updateMetadataMutation.isPending}
      />

      {/* Floating Selection Bar */}
      <SelectionActionBar
        selectedFiles={selectedFiles}
        totalVisibleCount={visibleFiles.length}
        unusedVisibleCount={unusedVisibleCount}
        isDeleting={batchDeleteMutation.isPending || deleteMutation.isPending}
        isIndexing={indexMutation.isPending}
        onSelectAllVisible={() =>
          setSelectedKeys(new Set(visibleFiles.map((f) => f.key)))
        }
        onSelectUnusedVisible={handleSelectUnusedVisible}
        onClearSelection={() => setSelectedKeys(new Set())}
        onCopyUrls={handleCopySelectedUrls}
        onIndexSelected={handleIndexSelected}
        onDeleteSelected={() => setDeleteTargets(selectedFiles)}
      />

      {/* Bounded Upload Queue Tray */}
      <UploadQueueTray
        items={uploadQueue}
        concurrencyLimit={DEFAULT_UPLOAD_CONCURRENCY}
        onDismiss={() => setUploadQueue([])}
      />

      {/* Safe Delete Confirmation Dialog */}
      <AlertDialog
        open={deleteTargets.length > 0}
        onOpenChange={(open) => {
          if (!open) setDeleteTargets([]);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {deleteTargets.length} file
              {deleteTargets.length === 1 ? "" : "s"}?
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2.5 text-sm">
                <p>
                  This permanently removes the original file and its web/preview
                  renditions from object storage.
                </p>
                {referencedDeleteCount > 0 ? (
                  <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-700 dark:text-amber-300">
                    {referencedDeleteCount} selected file
                    {referencedDeleteCount === 1 ? " is" : "s are"} still
                    referenced by an article, page, or project and will be
                    protected from deletion.
                  </p>
                ) : null}
                <ul className="max-h-32 overflow-y-auto rounded-md border bg-muted/30 p-2 space-y-1 font-mono text-xs">
                  {deleteTargets.slice(0, 8).map((file) => (
                    <li key={file.key} className="truncate">
                      {file.key}
                    </li>
                  ))}
                  {deleteTargets.length > 8 ? (
                    <li className="text-muted-foreground">
                      …and {deleteTargets.length - 8} more
                    </li>
                  ) : null}
                </ul>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void confirmDelete()}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Full-pane Drag Overlay */}
      {isDraggingOver ? (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-background/85 backdrop-blur-sm border-2 border-dashed border-primary rounded-xl pointer-events-none">
          <div className="flex flex-col items-center gap-3 text-primary">
            <Upload className="h-14 w-14 animate-bounce" />
            <p className="text-lg font-semibold">
              Drop to upload to{" "}
              <span className="font-mono">{currentPath || "/"}</span>
            </p>
            <p className="text-xs text-muted-foreground">
              Uploads are queued (max {DEFAULT_UPLOAD_CONCURRENCY} at a time) and
              auto-indexed for AI search
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
