import { BlogTabs } from '@/components/blog/BlogTabs';
import { Card, CardContent } from '@/components/ui/card';
import { getArticles, searchArticles } from '@/services/blog';
import { getArticleViewCounts } from '@/services/stats';
import { ArticleListItem } from '@/services/types';
import { createFileRoute } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { DataTable } from '@/components/blog/data-table/data-table';
import { createColumns } from '@/components/blog/data-table/columns';
import { useState, useMemo, useEffect } from 'react';
import { SortingState } from '@tanstack/react-table';
import { useAdminDashboard } from '@/services/dashboard/dashboard';

export type GetArticlesResponse = {
  articles: ArticleListItem[];
  total_pages: number;
  include_drafts: boolean;
};

export const Route = createFileRoute('/dashboard/blog/')({
  component: ArticlesPage,
});

function ArticlesPage() {
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'drafts'>('published');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const [sorting, setSorting] = useState<SortingState>([
    { id: 'article.created_at', desc: true }
  ]);
  const { setPageTitle } = useAdminDashboard();

  // Set page title
  useEffect(() => {
    setPageTitle("Articles");
  }, [setPageTitle]);

  // Debounce search query
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
      setPage(1); // Reset to first page on search
    }, 300);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Extract sort parameters from sorting state
  const sortBy = sorting.length > 0 ? sorting[0].id.replace('article.', '') : 'created_at';
  const sortOrder = sorting.length > 0 ? (sorting[0].desc ? 'desc' : 'asc') : 'desc';

  // Single query that handles both search and regular listing
  const { data, isLoading, error, refetch } = useQuery<GetArticlesResponse>({
    queryKey: ['articles', page, statusFilter, debouncedSearchQuery, sortBy, sortOrder],
    queryFn: async () => {
      if (debouncedSearchQuery) {
        return searchArticles(
          debouncedSearchQuery,
          page,
          null,
          statusFilter,
          sortBy,
          sortOrder
        ) as Promise<GetArticlesResponse>;
      } else {
        return getArticles(
          page,
          null,
          statusFilter,
          20,
          sortBy,
          sortOrder
        ) as Promise<GetArticlesResponse>;
      }
    },
  });

  const { data: viewCounts } = useQuery({
    queryKey: ['article-view-counts'],
    queryFn: getArticleViewCounts,
  });
  const viewsByArticle = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const row of viewCounts ?? []) counts[row.article_id] = row.views;
    return counts;
  }, [viewCounts]);
  const columns = useMemo(
    () => createColumns(() => refetch(), viewsByArticle),
    [refetch, viewsByArticle],
  );

  const handlePageChange = (newPage: number) => {
    setPage(newPage);
  };

  const handleStatusFilterChange = (newStatus: 'all' | 'published' | 'drafts') => {
    setStatusFilter(newStatus);
    setPage(1); // Reset to first page on filter change
  };

  const handleSortingChange = (updaterOrValue: SortingState | ((old: SortingState) => SortingState)) => {
    const newSorting = typeof updaterOrValue === 'function' 
      ? updaterOrValue(sorting) 
      : updaterOrValue;
    setSorting(newSorting);
    setPage(1); // Reset to first page on sort change
  };

  return (
    <section className="flex flex-col flex-1 min-h-0 min-w-0 gap-3 p-0 md:p-4 h-full overflow-hidden">
      <BlogTabs active="articles" />
      {error ? (
        <div className="p-4">Error loading articles</div>
      ) : (
        <Card className="flex flex-col flex-1 min-h-0 min-w-0 overflow-hidden">
          <CardContent className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden px-3 py-0 md:px-6">
            <DataTable
              columns={columns}
              data={data?.articles || []}
              totalPages={data?.total_pages || 1}
              currentPage={page}
              onPageChange={handlePageChange}
              onSortingChange={handleSortingChange}
              sorting={sorting}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              statusFilter={statusFilter}
              onStatusFilterChange={handleStatusFilterChange}
              isLoading={isLoading}
            />
          </CardContent>
        </Card>
      )}
    </section>
  );
}
