import { Storage } from "@/client";
import type {
    AgentSearchStepResponse,
    BatchDeleteResponse,
    FileDataResponse,
    FolderDataResponse,
    GenerateBlurhashResponse,
    IndexFilesResponse,
    ListFilesResponse,
    OrientationFilterDto,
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
export type AgentSearchStep = AgentSearchStepResponse;
export type StorageStats = StorageStatsResponse;
export type BatchDeleteResult = BatchDeleteResponse;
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
    ai_caption?: string | null;
    ai_description?: string | null;
    ai_tags: string[];
    ai_indexed_at?: Date | null;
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
    answer?: string | null;
    steps: AgentSearchStep[];
    hits: FileSearchHit[];
    total: number;
};

export type SearchFilesInput = {
    query: string;
    mode?: SearchMode;
    prefix?: string | null;
    only_images?: boolean;
    unused_only?: boolean;
    indexed_only?: boolean;
    tags?: string[];
    orientation?: OrientationFilter | null;
    min_size?: number | null;
    max_size?: number | null;
    sort?: SearchSort;
    limit?: number;
};

export type IndexFilesInput = {
    id?: string;
    key?: string;
    prefix?: string | null;
    force?: boolean;
    limit?: number;
};

export type IndexFilesResult = {
    indexed: number;
    skipped: number;
    failed: number;
    files: FileData[];
};

export type UpdateFileMetadataInput = {
    id?: string;
    key?: string;
    ai_caption?: string | null;
    ai_description?: string | null;
    ai_tags?: string[];
};

export async function listFiles(prefix: string | null): Promise<{ files: FileData[], folders: FolderData[] }> {
    const data = await generatedData<ListFilesResponse>(
        Storage.listStorageFiles({ query: { prefix: prefix ?? undefined } }),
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

export async function searchFiles(input: SearchFilesInput): Promise<FileSearchResult> {
    const data = await generatedData<SearchFilesResponse>(
        Storage.searchStorageFiles({
            body: {
                query: input.query,
                mode: input.mode ?? "hybrid",
                prefix: input.prefix ?? undefined,
                only_images: input.only_images ?? false,
                unused_only: input.unused_only ?? false,
                indexed_only: input.indexed_only ?? false,
                tags: input.tags ?? [],
                orientation: input.orientation ?? undefined,
                min_size: input.min_size ?? undefined,
                max_size: input.max_size ?? undefined,
                sort: input.sort ?? "relevance",
                limit: input.limit ?? 60,
            },
        }),
    );
    return {
        mode_used: data.mode_used,
        fallback_used: data.fallback_used,
        answer: data.answer ?? null,
        steps: data.steps ?? [],
        hits: data.hits.map((hit) => ({
            file: toFileData(hit.file),
            score: hit.score,
            match_reason: hit.match_reason,
        })),
        total: data.total,
    };
}

export async function indexFiles(input: IndexFilesInput): Promise<IndexFilesResult> {
    const data = await generatedData<IndexFilesResponse>(
        Storage.indexStorageFiles({
            body: {
                id: input.id,
                key: input.key,
                prefix: input.prefix ?? undefined,
                force: input.force ?? false,
                limit: input.limit ?? 20,
            },
        }),
    );
    return {
        indexed: data.indexed,
        skipped: data.skipped,
        failed: data.failed,
        files: data.files.map(toFileData),
    };
}

export async function updateFileMetadata(input: UpdateFileMetadataInput): Promise<FileData> {
    const data = await generatedData<FileDataResponse>(
        Storage.updateStorageFileMetadata({
            body: {
                id: input.id,
                key: input.key,
                ai_caption: input.ai_caption ?? undefined,
                ai_description: input.ai_description ?? undefined,
                ai_tags: input.ai_tags ?? [],
            },
        }),
    );
    return toFileData(data);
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
        ai_caption: file.ai_caption ?? null,
        ai_description: file.ai_description ?? null,
        ai_tags: file.ai_tags ?? [],
        ai_indexed_at: file.ai_indexed_at ? new Date(file.ai_indexed_at) : null,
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
