export type OrientationValue = "landscape" | "portrait" | "square";
export type MediaTypeValue = "images" | "documents" | "other";
export type DateRangeValue = "today" | "7d" | "30d" | "year";

export interface ActiveFileFilters {
  used: boolean | null; // false = Unused, true = Used
  orientation: OrientationValue | null;
  folder: string | null;
  mediaType: MediaTypeValue | null;
  dateRange: DateRangeValue | null;
  archived: boolean | null; // true = Archived, null/false = active only
  tag: string | null;
}

export const EMPTY_FILTERS: ActiveFileFilters = {
  used: null,
  orientation: null,
  folder: null,
  mediaType: null,
  dateRange: null,
  archived: null,
  tag: null,
};

export interface FilterChipItem {
  id: keyof ActiveFileFilters;
  label: string;
}

const FILE_EXTENSION_RE = /\.[a-z0-9]{2,5}$/i;

/**
 * Plain filenames and single-word lookups skip the LLM query parser so they
 * stay instantaneous and never produce noisy filter chips.
 */
export function looksLikeSentence(rawQuery: string): boolean {
  const trimmed = rawQuery.trim();
  if (!trimmed) return false;
  if (trimmed.includes("/") && !trimmed.includes(" ")) return false;
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length < 2) return false;
  if (words.length === 1 && FILE_EXTENSION_RE.test(words[0])) return false;
  return true;
}

export function hasAnyFilter(filters: ActiveFileFilters): boolean {
  return (
    filters.used !== null ||
    filters.orientation !== null ||
    filters.folder !== null ||
    filters.mediaType !== null ||
    filters.dateRange !== null ||
    filters.archived === true ||
    filters.tag !== null
  );
}

export function filtersToChips(filters: ActiveFileFilters): FilterChipItem[] {
  const chips: FilterChipItem[] = [];
  if (filters.used === false) {
    chips.push({ id: "used", label: "Unused" });
  } else if (filters.used === true) {
    chips.push({ id: "used", label: "In use" });
  }
  if (filters.archived === true) {
    chips.push({ id: "archived", label: "Archived" });
  }
  if (filters.orientation === "landscape") {
    chips.push({ id: "orientation", label: "Wide" });
  } else if (filters.orientation === "portrait") {
    chips.push({ id: "orientation", label: "Portrait" });
  } else if (filters.orientation === "square") {
    chips.push({ id: "orientation", label: "Square" });
  }
  if (filters.folder) {
    chips.push({ id: "folder", label: `In ${filters.folder}` });
  }
  if (filters.mediaType === "images") {
    chips.push({ id: "mediaType", label: "Images" });
  } else if (filters.mediaType === "documents") {
    chips.push({ id: "mediaType", label: "Documents" });
  } else if (filters.mediaType === "other") {
    chips.push({ id: "mediaType", label: "Other files" });
  }
  if (filters.dateRange === "today") {
    chips.push({ id: "dateRange", label: "Today" });
  } else if (filters.dateRange === "7d") {
    chips.push({ id: "dateRange", label: "Last 7 days" });
  } else if (filters.dateRange === "30d") {
    chips.push({ id: "dateRange", label: "Last 30 days" });
  } else if (filters.dateRange === "year") {
    chips.push({ id: "dateRange", label: "Last year" });
  }
  if (filters.tag) {
    chips.push({ id: "tag", label: `#${filters.tag}` });
  }
  return chips;
}
