import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  listFiles,
  getStorageStats,
  searchFiles,
  indexFiles,
  updateFileMetadata,
  uploadFile as uploadFileApi,
  deleteFile as deleteFileApi,
  batchDeleteFiles as batchDeleteFilesApi,
  createFolder as createFolderApi,
  updateFolder as updateFolderApi,
  type SearchFilesInput,
  type IndexFilesInput,
  type UpdateFileMetadataInput,
} from '@/services/storage';

const STORAGE_ROOT_KEY = ['storage'] as const;
const STORAGE_FILES_KEY = ['storage', 'files'] as const;
const STORAGE_STATS_KEY = ['storage', 'stats'] as const;
const STORAGE_SEARCH_KEY = ['storage', 'search'] as const;

export function useStorageFiles(prefix: string) {
  return useQuery({
    queryKey: [...STORAGE_FILES_KEY, prefix],
    queryFn: () => listFiles(prefix || null),
  });
}

export function useStorageStats(prefix: string | null) {
  return useQuery({
    queryKey: [...STORAGE_STATS_KEY, prefix ?? ''],
    queryFn: () => getStorageStats(prefix || null),
  });
}

export function useStorageSearch(input: SearchFilesInput | null, enabled: boolean) {
  return useQuery({
    queryKey: [...STORAGE_SEARCH_KEY, input],
    queryFn: () => searchFiles(input!),
    enabled: Boolean(enabled && input),
    staleTime: 15_000,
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

export function useStorageIndexMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: IndexFilesInput) => indexFiles(input),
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
