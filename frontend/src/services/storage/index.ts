import { Storage } from "@/client";
import type {
    ArchiveFilesResponse,
    BatchDeleteResponse,
    DateRangeFilterDto,
    FileDataResponse,
    FileDetailResponse,
    FileUsageRefResponse,
    FolderDataResponse,
    GenerateBlurhashResponse,
    IndexFilesResponse,
    ListFilesResponse,
    MediaTypeFilterDto,
    OrientationFilterDto,
    ParseQueryResponse,
    SearchFilesResponse,
    SearchModeDto,
    SearchSortDto,
    StorageStatsResponse,
    TagCountResponse,
} from "@/client";
import { generatedData } from "../generatedClient";

export type SearchMode = SearchModeDto;
export type SearchSort = SearchSortDto;
export type OrientationFilter = OrientationFilterDto;
export type MediaTypeFilter = MediaTypeFilterDto;
export type DateRangeFilter = DateRangeFilterDto;
export type StorageStats = StorageStatsResponse;
export type BatchDeleteResult = BatchDeleteResponse;
export type ArchiveFilesResult = ArchiveFilesResponse;
export type FileUsageRef = FileUsageRefResponse;
export type ParsedQueryResult = ParseQueryResponse;
export type { TagCountResponse };

export type FileData = {
    key: string;
    last_modified: Date;
    size: string;
    size_raw: number;
    url: string;
    is_image: boolean;
    content_type: string;
    id?: string;
    blurhash?: string | null;
    width?: number | null;
    height?: number | null;
    web_url?: string | null;
    preview_url?: string | null;
    alt_text?: string | null;
    description?: string | null;
    tags: string[];
    indexed_at?: Date | null;
    enrichment_failed: boolean;
    archived_at?: Date | null;
    reference_count: number;
};

export type FolderData = {
    name: string;
    path: string;
    isHidden: boolean;
    lastModified: Date;
    fileCount: number;
};

export type FileSearchHit = {
    file: FileData;
    score: number;
    match_reason: string;
};

export type FileSearchResult = {
    mode_used: SearchMode;
    fallback_used: boolean;
    hits: FileSearchHit[];
    total: number;
};

export type FileDetail = {
    file: FileData;
    used_in: FileUsageRef[];
    similar: FileData[];
};

export type SearchFilesInput = {
    query: string;
    mode?: SearchMode;
    prefix?: string | null;
    only_images?: boolean;
    media_type?: MediaTypeFilter;
    used?: boolean | null;
    unused_only?: boolean;
    archived?: boolean | null;
    date_range?: DateRangeFilter | null;
    tags?: string[];
    orientation?: OrientationFilter | null;
    min_size?: number | null;
    max_size?: number | null;
    sort?: SearchSort;
    limit?: number;
};

export type UpdateFileMetadataInput = {
    id?: string;
    key?: string;
    alt_text?: string | null;
    description?: string | null;
    tags?: string[];
};

export async function listFiles(
    prefix: string | null,
    includeArchived = false,
): Promise<{ files: FileData[]; folders: FolderData[] }> {
    const data = await generatedData<ListFilesResponse>(
        Storage.listStorageFiles({
            query: {
                prefix: prefix ?? undefined,
                include_archived: includeArchived || undefined,
            },
        }),
    );
    return {
        files: data.files.map(toFileData),
        folders: data.folders.map(toFolderData),
    };
}

export async function getStorageStats(prefix: string | null): Promise<StorageStats> {
    return generatedData<StorageStatsResponse>(
        Storage.getStorageStats({ query: { prefix: prefix ?? undefined } }),
    );
}

export async function getFileDetail(input: {
    id?: string;
    key?: string;
}): Promise<FileDetail> {
    const data = await generatedData<FileDetailResponse>(
        Storage.getStorageFileDetail({
            query: {
                id: input.id,
                key: input.key,
            },
        }),
    );
    return {
        file: toFileData(data.file),
        used_in: data.used_in ?? [],
        similar: (data.similar ?? []).map(toFileData),
    };
}

export async function parseSearchQuery(query: string): Promise<ParsedQueryResult> {
    return generatedData<ParseQueryResponse>(
        Storage.parseStorageQuery({
            body: { query },
        }),
    );
}

export async function searchFiles(input: SearchFilesInput): Promise<FileSearchResult> {
    const data = await generatedData<SearchFilesResponse>(
        Storage.searchStorageFiles({
            body: {
                query: input.query,
                mode: input.mode ?? "hybrid",
                prefix: input.prefix ?? undefined,
                only_images: input.only_images ?? false,
                media_type: input.media_type ?? "all",
                used: input.used ?? undefined,
                unused_only: input.unused_only ?? false,
                archived: input.archived ?? undefined,
                date_range: input.date_range ?? undefined,
                tags: input.tags ?? [],
                orientation: input.orientation ?? undefined,
                min_size: input.min_size ?? undefined,
                max_size: input.max_size ?? undefined,
                sort: input.sort ?? "relevance",
                limit: input.limit ?? 80,
            },
        }),
    );
    return {
        mode_used: data.mode_used,
        fallback_used: data.fallback_used,
        hits: data.hits.map((hit) => ({
            file: toFileData(hit.file),
            score: hit.score,
            match_reason: hit.match_reason,
        })),
        total: data.total,
    };
}

export async function retryDescribeFile(input: {
    id?: string;
    key?: string;
}): Promise<IndexFilesResponse> {
    return generatedData<IndexFilesResponse>(
        Storage.indexStorageFiles({
            body: {
                id: input.id,
                key: input.key,
                force: true,
                limit: 1,
            },
        }),
    );
}

export async function updateFileMetadata(input: UpdateFileMetadataInput): Promise<FileData> {
    const data = await generatedData<FileDataResponse>(
        Storage.updateStorageFileMetadata({
            body: {
                id: input.id,
                key: input.key,
                alt_text: input.alt_text ?? undefined,
                description: input.description ?? undefined,
                tags: input.tags ?? [],
            },
        }),
    );
    return toFileData(data);
}

export async function archiveFiles(
    keys: string[],
    archived: boolean,
): Promise<ArchiveFilesResult> {
    return generatedData<ArchiveFilesResponse>(
        Storage.archiveStorageFiles({
            body: { keys, archived },
        }),
    );
}

export async function uploadFile(key: string, file: File) {
    return generatedData(
        Storage.uploadStorageFile({ body: { key, file } }),
    );
}

export async function deleteFile(key: string) {
    await generatedData<{ success: boolean }>(
        Storage.deleteStorageFile({ path: { key } }),
    );
}

export async function batchDeleteFiles(keys: string[]): Promise<BatchDeleteResult> {
    return generatedData<BatchDeleteResponse>(
        Storage.batchDeleteStorageFiles({ body: { keys } }),
    );
}

export async function createFolder(folderPath: string) {
    await generatedData<{ success: boolean }>(
        Storage.createStorageFolder({ body: { path: folderPath } }),
    );
}

export type GeneratedBlurhash = GenerateBlurhashResponse;

export async function generateBlurhash(input: { key?: string; id?: string }): Promise<GeneratedBlurhash> {
    return generatedData<GeneratedBlurhash>(
        Storage.generateStorageBlurhash({
            body: input.id ? { id: input.id } : { key: input.key ?? "" },
        }),
    );
}

export async function updateFolder(oldPath: string, newPath: string) {
    await generatedData<{ success: boolean }>(
        Storage.updateStorageFolder({ body: { oldPath, newPath } }),
    );
}

function toFileData(file: FileDataResponse): FileData {
    return {
        key: file.key,
        last_modified: new Date(file.last_modified),
        size: file.size,
        size_raw: file.size_raw,
        url: file.url,
        is_image: file.is_image,
        content_type: file.content_type ?? "application/octet-stream",
        id: file.id ?? undefined,
        blurhash: file.blurhash ?? null,
        width: file.width ?? null,
        height: file.height ?? null,
        web_url: file.web_url ?? null,
        preview_url: file.preview_url ?? null,
        alt_text: file.alt_text ?? null,
        description: file.description ?? null,
        tags: file.tags ?? [],
        indexed_at: file.indexed_at ? new Date(file.indexed_at) : null,
        enrichment_failed: Boolean(file.enrichment_failed),
        archived_at: file.archived_at ? new Date(file.archived_at) : null,
        reference_count: file.reference_count ?? 0,
    };
}

function toFolderData(folder: FolderDataResponse): FolderData {
    return {
        name: folder.name,
        path: folder.path,
        isHidden: folder.is_hidden,
        lastModified: new Date(folder.last_modified),
        fileCount: folder.file_count,
    };
}
