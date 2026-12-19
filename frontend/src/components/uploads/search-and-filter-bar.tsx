import { Fragment, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogClose,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Bot,
  ChevronDown,
  FolderPlus,
  Grid2x2,
  Grid3x3,
  Home,
  List,
  Loader2,
  Search,
  Sparkles,
  Tag,
  Upload,
  X,
} from "lucide-react";
import type {
  AgentSearchStep,
  OrientationFilter,
  SearchSort,
  TagCountResponse,
} from "@/services/storage";
import { cn } from "@/lib/utils";

export type UiSearchMode = "filter" | "semantic" | "agentic";
export type ViewMode = "grid" | "compact" | "list";
export type MediaFilter = "all" | "images" | "other";
export type UsageFilter = "all" | "unused" | "used";
export type IndexFilter = "all" | "indexed" | "unindexed";

const EXAMPLE_PROMPTS: Record<Exclude<UiSearchMode, "filter">, string[]> = {
  semantic: [
    "golden sunset over ocean",
    "minimalist developer desk coffee",
    "snowy alpine mountain peaks",
    "dark space galaxy hero",
  ],
  agentic: [
    "find unused images safe to delete",
    "wide dark landscape photos for a blog cover",
    "warm coastal sunset or cozy workspace photos",
    "architecture diagrams or technical visuals",
  ],
};

interface SearchAndFilterBarProps {
  currentPath: string;
  onNavigateToPath: (path: string) => void;
  searchMode: UiSearchMode;
  onSearchModeChange: (mode: UiSearchMode) => void;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  onSubmitSearch: () => void;
  searchAllFolders: boolean;
  onToggleSearchAllFolders: () => void;
  isSearching: boolean;
  searchAnswer?: string | null;
  searchSteps: AgentSearchStep[];
  searchFallbackUsed?: boolean;
  searchResultCount?: number;
  mediaFilter: MediaFilter;
  onMediaFilterChange: (value: MediaFilter) => void;
  usageFilter: UsageFilter;
  onUsageFilterChange: (value: UsageFilter) => void;
  indexFilter: IndexFilter;
  onIndexFilterChange: (value: IndexFilter) => void;
  orientationFilter: OrientationFilter | "all";
  onOrientationFilterChange: (value: OrientationFilter | "all") => void;
  selectedTags: string[];
  onToggleTag: (tag: string) => void;
  availableTags: TagCountResponse[];
  sortBy: SearchSort;
  onSortByChange: (value: SearchSort) => void;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  onFileUpload: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onCreateFolder: (name: string) => void;
  onResetAllFilters: () => void;
  hasActiveFilters: boolean;
}

function PathBreadcrumb({
  currentPath,
  onNavigateToPath,
}: {
  currentPath: string;
  onNavigateToPath: (path: string) => void;
}) {
  const segments = currentPath.split("/").filter((s) => s.length > 0);

  return (
    <Breadcrumb>
      <BreadcrumbList>
        <BreadcrumbItem>
          {segments.length === 0 ? (
            <BreadcrumbPage className="flex items-center gap-1.5 font-medium">
              <Home className="h-3.5 w-3.5" />
              All Files
            </BreadcrumbPage>
          ) : (
            <BreadcrumbLink
              href="#"
              onClick={(e) => {
                e.preventDefault();
                onNavigateToPath("");
              }}
              className="flex items-center gap-1.5"
            >
              <Home className="h-3.5 w-3.5" />
              All Files
            </BreadcrumbLink>
          )}
        </BreadcrumbItem>

        {segments.map((segment, index) => {
          const pathUpToHere = segments.slice(0, index + 1).join("/") + "/";
          const isLast = index === segments.length - 1;
          return (
            <Fragment key={pathUpToHere}>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                {isLast ? (
                  <BreadcrumbPage>{segment}</BreadcrumbPage>
                ) : (
                  <BreadcrumbLink
                    href="#"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigateToPath(pathUpToHere);
                    }}
                  >
                    {segment}
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
            </Fragment>
          );
        })}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

export function SearchAndFilterBar({
  currentPath,
  onNavigateToPath,
  searchMode,
  onSearchModeChange,
  searchQuery,
  onSearchQueryChange,
  onSubmitSearch,
  searchAllFolders,
  onToggleSearchAllFolders,
  isSearching,
  searchAnswer,
  searchSteps,
  searchFallbackUsed,
  searchResultCount,
  mediaFilter,
  onMediaFilterChange,
  usageFilter,
  onUsageFilterChange,
  indexFilter,
  onIndexFilterChange,
  orientationFilter,
  onOrientationFilterChange,
  selectedTags,
  onToggleTag,
  availableTags,
  sortBy,
  onSortByChange,
  viewMode,
  onViewModeChange,
  onFileUpload,
  onCreateFolder,
  onResetAllFilters,
  hasActiveFilters,
}: SearchAndFilterBarProps) {
  const [newFolderName, setNewFolderName] = useState("");
  const [isCreateFolderOpen, setIsCreateFolderOpen] = useState(false);
  const [traceOpen, setTraceOpen] = useState(true);

  const handleCreateFolder = () => {
    if (newFolderName.trim()) {
      onCreateFolder(newFolderName.trim());
      setNewFolderName("");
      setIsCreateFolderOpen(false);
    }
  };

  const isAiMode = searchMode === "semantic" || searchMode === "agentic";
  const placeholder =
    searchMode === "agentic"
      ? "Ask the AI agent (e.g. 'wide dark hero covers' or 'unused images safe to delete')..."
      : searchMode === "semantic"
        ? "Describe what you're looking for (e.g. 'warm sunset over cliffs')..."
        : "Quick filter by filename, caption, or tag...";

  return (
    <div className="space-y-3">
      {/* Row 1: Breadcrumb + Primary Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PathBreadcrumb
          currentPath={currentPath}
          onNavigateToPath={onNavigateToPath}
        />

        <div className="flex items-center gap-1.5">
          {/* View Density Toggle */}
          <div className="flex items-center border rounded-md bg-background">
            <Button
              type="button"
              variant={viewMode === "grid" ? "secondary" : "ghost"}
              size="icon"
              className="h-8 w-8 rounded-r-none"
              onClick={() => onViewModeChange("grid")}
              title="Grid view"
              aria-label="Grid view"
            >
              <Grid2x2 className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant={viewMode === "compact" ? "secondary" : "ghost"}
              size="icon"
              className="h-8 w-8 rounded-none border-x"
              onClick={() => onViewModeChange("compact")}
              title="Compact grid"
              aria-label="Compact grid"
            >
              <Grid3x3 className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant={viewMode === "list" ? "secondary" : "ghost"}
              size="icon"
              className="h-8 w-8 rounded-l-none"
              onClick={() => onViewModeChange("list")}
              title="List view"
              aria-label="List view"
            >
              <List className="h-4 w-4" />
            </Button>
          </div>

          {/* Upload Button */}
          <div>
            <Input
              id="file-upload"
              type="file"
              multiple
              onChange={onFileUpload}
              className="hidden"
            />
            <Button asChild size="sm" className="h-8">
              <label htmlFor="file-upload" className="cursor-pointer">
                <Upload className="mr-1.5 h-3.5 w-3.5" />
                Upload
              </label>
            </Button>
          </div>

          {/* Create Folder Dialog */}
          <Dialog
            open={isCreateFolderOpen}
            onOpenChange={setIsCreateFolderOpen}
          >
            <DialogTrigger asChild>
              <Button variant="outline" size="sm" className="h-8">
                <FolderPlus className="mr-1.5 h-3.5 w-3.5" />
                New Folder
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Create New Folder</DialogTitle>
              </DialogHeader>
              <div className="py-4">
                <Input
                  placeholder="Folder name (e.g. photos, covers)"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleCreateFolder();
                  }}
                />
              </div>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="outline">Cancel</Button>
                </DialogClose>
                <Button onClick={handleCreateFolder}>Create</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* Row 2: Unified Search + Mode Switcher */}
      <div className="rounded-xl border bg-card/80 p-2.5 space-y-2.5">
        <div className="flex flex-col sm:flex-row gap-2">
          {/* Mode Tabs */}
          <div className="inline-flex items-center rounded-lg border bg-muted/50 p-0.5 shrink-0 self-start">
            <button
              type="button"
              onClick={() => onSearchModeChange("filter")}
              className={cn(
                "inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors",
                searchMode === "filter"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Search className="h-3.5 w-3.5" />
              Filter
            </button>
            <button
              type="button"
              onClick={() => onSearchModeChange("semantic")}
              className={cn(
                "inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors",
                searchMode === "semantic"
                  ? "bg-background text-violet-600 dark:text-violet-400 shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI Semantic
            </button>
            <button
              type="button"
              onClick={() => onSearchModeChange("agentic")}
              className={cn(
                "inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors",
                searchMode === "agentic"
                  ? "bg-background text-indigo-600 dark:text-indigo-400 shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Bot className="h-3.5 w-3.5" />
              Agentic AI
            </button>
          </div>

          {/* Search Input */}
          <form
            className="flex flex-1 items-center gap-1.5 min-w-0"
            onSubmit={(e) => {
              e.preventDefault();
              onSubmitSearch();
            }}
          >
            <div className="relative flex-1 min-w-0">
              <Input
                value={searchQuery}
                onChange={(e) => onSearchQueryChange(e.target.value)}
                placeholder={placeholder}
                className="h-9 pr-8 text-sm bg-background"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => onSearchQueryChange("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label="Clear search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>

            {isAiMode ? (
              <>
                {currentPath ? (
                  <Button
                    type="button"
                    size="sm"
                    variant={searchAllFolders ? "secondary" : "outline"}
                    className="h-9 text-xs shrink-0"
                    onClick={onToggleSearchAllFolders}
                    title="Toggle searching across all folders vs current folder"
                  >
                    {searchAllFolders ? "All folders" : "This folder"}
                  </Button>
                ) : null}
                <Button
                  type="submit"
                  size="sm"
                  className="h-9 px-3.5 shrink-0"
                  disabled={isSearching || !searchQuery.trim()}
                >
                  {isSearching ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                  ) : searchMode === "agentic" ? (
                    <Bot className="h-3.5 w-3.5 mr-1.5" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5 mr-1.5" />
                  )}
                  {searchMode === "agentic" ? "Ask Agent" : "Search"}
                </Button>
              </>
            ) : null}
          </form>
        </div>

        {/* Example prompt suggestions for AI / Agentic modes */}
        {isAiMode && !searchQuery.trim() ? (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-muted-foreground text-[11px]">Try:</span>
            {EXAMPLE_PROMPTS[searchMode].map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => {
                  onSearchQueryChange(prompt);
                }}
                className="rounded-full border bg-background px-2.5 py-0.5 text-[11px] text-muted-foreground hover:text-foreground hover:border-primary/50 transition-colors"
              >
                {prompt}
              </button>
            ))}
          </div>
        ) : null}

        {/* Agentic / Semantic Answer & Tool Trace Banner */}
        {isAiMode && (searchAnswer || searchSteps.length > 0) ? (
          <div className="rounded-lg border border-indigo-500/25 bg-indigo-500/5 px-3 py-2.5 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                <Bot className="h-4 w-4 text-indigo-500 shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold">
                      {searchFallbackUsed ? "Hybrid fallback" : "Agentic search"}
                    </span>
                    {typeof searchResultCount === "number" ? (
                      <Badge variant="secondary" className="text-[10px] h-4 px-1.5">
                        {searchResultCount} result{searchResultCount === 1 ? "" : "s"}
                      </Badge>
                    ) : null}
                  </div>
                  {searchAnswer ? (
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      {searchAnswer}
                    </p>
                  ) : null}
                </div>
              </div>
              {searchSteps.length > 0 ? (
                <Collapsible open={traceOpen} onOpenChange={setTraceOpen}>
                  <CollapsibleTrigger asChild>
                    <Button variant="ghost" size="sm" className="h-6 px-2 text-[11px]">
                      {searchSteps.length} step{searchSteps.length === 1 ? "" : "s"}
                      <ChevronDown
                        className={cn(
                          "h-3 w-3 ml-1 transition-transform",
                          traceOpen && "rotate-180"
                        )}
                      />
                    </Button>
                  </CollapsibleTrigger>
                </Collapsible>
              ) : null}
            </div>

            {searchSteps.length > 0 && traceOpen ? (
              <div className="flex flex-wrap gap-1.5 pt-1 border-t border-indigo-500/15">
                {searchSteps.map((step, idx) => (
                  <div
                    key={`${step.tool}-${idx}`}
                    className="inline-flex items-center gap-1.5 rounded-md bg-background/80 border px-2 py-1 text-[11px]"
                  >
                    <span className="font-mono text-[10px] text-indigo-600 dark:text-indigo-400">
                      {idx + 1}. {step.tool}
                    </span>
                    <span className="text-muted-foreground">{step.summary}</span>
                    <Badge variant="outline" className="text-[10px] h-4 px-1">
                      {step.result_count}
                    </Badge>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Row 3: Faceted Filters & Sort */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Media type */}
            <Select
              value={mediaFilter}
              onValueChange={(value) => onMediaFilterChange(value as MediaFilter)}
            >
              <SelectTrigger className="h-7 w-auto min-w-[96px] text-xs bg-background">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                <SelectItem value="images">Images only</SelectItem>
                <SelectItem value="other">Non-images</SelectItem>
              </SelectContent>
            </Select>

            {/* Usage filter */}
            <Select
              value={usageFilter}
              onValueChange={(value) => onUsageFilterChange(value as UsageFilter)}
            >
              <SelectTrigger className="h-7 w-auto min-w-[104px] text-xs bg-background">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any usage</SelectItem>
                <SelectItem value="unused">Unused (deletable)</SelectItem>
                <SelectItem value="used">In use</SelectItem>
              </SelectContent>
            </Select>

            {/* Orientation */}
            <Select
              value={orientationFilter}
              onValueChange={(value) =>
                onOrientationFilterChange(value as OrientationFilter | "all")
              }
            >
              <SelectTrigger className="h-7 w-auto min-w-[114px] text-xs bg-background">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any aspect</SelectItem>
                <SelectItem value="landscape">Landscape</SelectItem>
                <SelectItem value="portrait">Portrait</SelectItem>
                <SelectItem value="square">Square</SelectItem>
              </SelectContent>
            </Select>

            {/* AI index status */}
            <Select
              value={indexFilter}
              onValueChange={(value) => onIndexFilterChange(value as IndexFilter)}
            >
              <SelectTrigger className="h-7 w-auto min-w-[104px] text-xs bg-background">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All AI status</SelectItem>
                <SelectItem value="indexed">AI indexed</SelectItem>
                <SelectItem value="unindexed">Unindexed</SelectItem>
              </SelectContent>
            </Select>

            {hasActiveFilters ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-muted-foreground"
                onClick={onResetAllFilters}
              >
                <X className="h-3 w-3 mr-1" />
                Reset
              </Button>
            ) : null}
          </div>

          {/* Sort selector */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground">Sort:</span>
            <Select
              value={sortBy}
              onValueChange={(value) => onSortByChange(value as SearchSort)}
            >
              <SelectTrigger className="h-7 w-[124px] text-xs bg-background">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {isAiMode ? <SelectItem value="relevance">Relevance</SelectItem> : null}
                <SelectItem value="newest">Newest first</SelectItem>
                <SelectItem value="oldest">Oldest first</SelectItem>
                <SelectItem value="largest">Largest first</SelectItem>
                <SelectItem value="smallest">Smallest first</SelectItem>
                <SelectItem value="name">Name A–Z</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Row 4: Top AI Tag Filter Pills */}
        {availableTags.length > 0 ? (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <span className="text-[11px] text-muted-foreground inline-flex items-center gap-1 shrink-0">
              <Tag className="h-3 w-3" />
              Tags:
            </span>
            {availableTags.slice(0, 14).map((item) => {
              const active = selectedTags.includes(item.tag);
              return (
                <button
                  key={item.tag}
                  type="button"
                  onClick={() => onToggleTag(item.tag)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] border shrink-0 transition-colors",
                    active
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-background text-muted-foreground hover:text-foreground hover:border-foreground/30"
                  )}
                >
                  <span>{item.tag}</span>
                  <span className={cn("text-[10px]", active ? "opacity-80" : "opacity-60")}>
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
    </div>
  );
}
