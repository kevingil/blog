import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  listFiles,
  getStorageStats,
  getFileDetail,
  searchFiles,
  retryDescribeFile,
  updateFileMetadata,
  archiveFiles,
  uploadFile as uploadFileApi,
  deleteFile as deleteFileApi,
  batchDeleteFiles as batchDeleteFilesApi,
  createFolder as createFolderApi,
  updateFolder as updateFolderApi,
  type SearchFilesInput,
  type UpdateFileMetadataInput,
} from '@/services/storage';

const STORAGE_ROOT_KEY = ['storage'] as const;
const STORAGE_FILES_KEY = ['storage', 'files'] as const;
const STORAGE_STATS_KEY = ['storage', 'stats'] as const;
const STORAGE_DETAIL_KEY = ['storage', 'detail'] as const;
const STORAGE_SEARCH_KEY = ['storage', 'search'] as const;

export function useStorageFiles(prefix: string, includeArchived = false) {
  return useQuery({
    queryKey: [...STORAGE_FILES_KEY, prefix, includeArchived],
    queryFn: () => listFiles(prefix || null, includeArchived),
  });
}

export function useStorageStats(prefix: string | null) {
  return useQuery({
    queryKey: [...STORAGE_STATS_KEY, prefix ?? ''],
    queryFn: () => getStorageStats(prefix || null),
  });
}

export function useStorageFileDetail(input: { id?: string; key?: string } | null) {
  return useQuery({
    queryKey: [...STORAGE_DETAIL_KEY, input?.id ?? input?.key ?? ''],
    queryFn: () => getFileDetail(input!),
    enabled: Boolean(input && (input.id || input.key)),
  });
}

export function useStorageSearch(
  input: SearchFilesInput | null,
  enabled: boolean,
  variant: 'lexical' | 'semantic' | 'count' = 'semantic',
) {
  return useQuery({
    queryKey: [...STORAGE_SEARCH_KEY, variant, input],
    queryFn: () => searchFiles(input!),
    enabled: Boolean(enabled && input),
    staleTime: 10_000,
    placeholderData: (prev) => prev,
  });
}

export function useStorageUploadMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, file }: { key: string; file: File }) => {
      return uploadFileApi(key, file);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: STORAGE_ROOT_KEY });
    },
  });
}

export function useStorageDeleteMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => deleteFileApi(key),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: STORAGE_ROOT_KEY });
    },
  });
}

export function useStorageBatchDeleteMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (keys: string[]) => batchDeleteFilesApi(keys),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: STORAGE_ROOT_KEY });
    },
  });
}

export function useStorageArchiveMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ keys, archived }: { keys: string[]; archived: boolean }) =>
      archiveFiles(keys, archived),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: STORAGE_ROOT_KEY });
    },
  });
}

export function useStorageRetryDescribeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id?: string; key?: string }) => retryDescribeFile(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: STORAGE_ROOT_KEY });
    },
  });
}

export function useStorageUpdateMetadataMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateFileMetadataInput) => updateFileMetadata(input),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: STORAGE_ROOT_KEY });
    },
  });
}

export function useStorageCreateFolderMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (path: string) => createFolderApi(path),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: STORAGE_ROOT_KEY });
    },
  });
}

export function useStorageRenameFolderMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ oldPath, newPath }: { oldPath: string; newPath: string }) =>
      updateFolderApi(oldPath, newPath),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: STORAGE_ROOT_KEY });
    },
  });
}
