import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter } from '@tanstack/react-router';
import { Loader2, X, Search } from "lucide-react";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import { Input } from "@/components/ui/input";
import { getArticles, searchArticles, getPopularTags } from '@/services/blog';
import { ArticleListItem } from '@/services/types';
import { ArticleRow, ArticleRowsSkeleton, articleMeta, cleanTagNames } from '@/components/blog/ArticleRow';
import { GetArticlesResponse } from '@/routes/dashboard/blog';
import { useQuery } from '@tanstack/react-query';


// Debounce delay in ms
const SEARCH_DELAY = 500; 

type ArticleListProps = {
  pagination: boolean;
}

type SearchParams = {
  page?: string;
  tag?: string;
  search?: string;
};

export function ArticlesSkeleton() {
  return <ArticleRowsSkeleton count={6} />;
}

export default function ArticlesList({ pagination }: ArticleListProps) {
  const router = useRouter();
  const search = new URLSearchParams(router.state.location.search);
  const debounceTimeout = useRef<NodeJS.Timeout | null>(null);
  
  const [page, setPage] = useState(Number(search.get('page')) || 1);
  const [searchTag, setSearchTag] = useState<string | null>(search.get('tag'));
  const [searchTerm, setSearchTerm] = useState<string>(search.get('search') || '');
  const [recentTags, setRecentTags] = useState<string[]>(['All']);
  const [isDebouncing, setIsDebouncing] = useState(false);

  // Update URL without triggering navigation, for tags, pages, and search
  const updateURLQuietly = useCallback((newParams: { page?: number; search?: string; tag?: string | null }) => {
    const params = new URLSearchParams(search);

    if (newParams.page) {
      params.set('page', newParams.page.toString());
    }
    
    if (newParams.search !== undefined) {
      if (newParams.search) {
        params.set('search', newParams.search);
        params.delete('tag');
      } else {
        params.delete('search');
      }
    }
    
    if (newParams.tag !== undefined) {
      if (newParams.tag) {
        params.set('tag', newParams.tag);
      } else {
        params.delete('tag');
      }
    }

    window.history.replaceState({}, '', `?${params.toString()}`);

  }, [search]);

  // React Query – fetch articles based on current params
  const {
    data: articlesData,
    isLoading,
    isFetching,
  } = useQuery<GetArticlesResponse>({
    queryKey: ['public-articles', page, searchTerm, searchTag],
    queryFn: () => {
      if (searchTerm) {
        return searchArticles(searchTerm, page, searchTag);
      }
      return getArticles(page, searchTag, 'published'); // Only show published articles in public view
    },
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  });

  const articles: ArticleListItem[] = (articlesData as GetArticlesResponse | undefined)?.articles ?? [];
  const totalPages: number = (articlesData as GetArticlesResponse | undefined)?.total_pages ?? 0;
  const showSkeleton = !articlesData && (isLoading || isFetching);
  const refreshing = Boolean(articlesData) && isFetching;

  // Debounce (delay) search
  const debouncedSearch = useCallback(
    (value: string) => {
      if (debounceTimeout.current) {
        clearTimeout(debounceTimeout.current);
      }
      
      setIsDebouncing(true);
      debounceTimeout.current = setTimeout(() => {
        setPage(1);
        setSearchTag(null);
        updateURLQuietly({ search: value, page: 1 });
        setIsDebouncing(false);
        debounceTimeout.current = null;
      }, SEARCH_DELAY);
    },
    [updateURLQuietly]
  );

  // Handle search input change
  const handleSearch = (value: string) => {
    setSearchTerm(value);
    if (value.trim()) {
      debouncedSearch(value);
    } else {
      // Clear search immediately when empty
      if (debounceTimeout.current) {
        clearTimeout(debounceTimeout.current);
        debounceTimeout.current = null;
      }
      setIsDebouncing(false);
      setPage(1);
      setSearchTag(null);
      updateURLQuietly({ search: '', page: 1 });
    }
  };

  // Handle clear search
  const handleClearSearch = () => {
    if (debounceTimeout.current) {
      clearTimeout(debounceTimeout.current);
      debounceTimeout.current = null;
    }
    setIsDebouncing(false);
    setSearchTerm('');
    setPage(1);
    setSearchTag(null);
    updateURLQuietly({ search: '', page: 1 });
  };

  // Handle tag selection
  const handleTagClick = (tag: string) => {
    const newTag = searchTag === tag ? null : tag;
    setSearchTag(newTag);
    setPage(1);
    updateURLQuietly({ tag: newTag, page: 1 });
    // React Query refetch through dependency change
  };

  // Handle pagination
  const handlePageChange = (newPage: number) => {
    setPage(newPage);
    updateURLQuietly({ page: newPage });
  };

  // Initial data fetch
  useEffect(() => {
    getPopularTags().then((tags) => {
      const allTags = ['All', ...cleanTagNames(tags.tags ?? [])];
      setRecentTags(allTags);
    });
    // React Query will handle the initial fetch automatically
  }, []); 

  return (
    <div className="w-full">
      {pagination && (
        <div className='w-full'>
          <div className="relative">
            <div className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none">
              <Search className="h-4 w-4 text-muted-foreground/70" />
            </div>
            <Input
              type="text"
              placeholder="Search articles..."
              value={searchTerm}
              onChange={(e) => handleSearch(e.target.value)}
              className="h-10 w-full rounded-none border-border/60 bg-transparent pl-9 pr-10 text-sm shadow-none dark:bg-transparent [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none"
            />
            <div className="absolute right-3 top-1/2 -translate-y-1/2">
              {isDebouncing ? (
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
              ) : searchTerm ? (
                <button
                  onClick={handleClearSearch}
                  className="p-1 rounded-full hover:bg-muted transition-colors"
                  title="Clear search"
                >
                  <X className="h-4 w-4 text-muted-foreground hover:text-foreground" />
                </button>
              ) : null}
            </div>
          </div>
          <div className="mt-3 mb-6 flex flex-wrap gap-x-4 gap-y-2">
            {recentTags.map((tag) => {
              const active = searchTag === tag || (searchTag === null && tag === 'All');
              return (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleTagClick(tag)}
                  className={`text-[11px] uppercase tracking-widest transition-colors ${active ? 'text-foreground' : 'text-muted-foreground/70 hover:text-foreground'}`}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        </div>
      )}


    <div>

      {!pagination && null}

      {refreshing && (
        <div
          className="mb-3 flex items-center gap-2 text-sm text-muted-foreground"
          role="status"
          data-testid="articles-refreshing"
        >
          <Loader2 className="h-4 w-4 animate-spin" />
          Refreshing
        </div>
      )}

      {showSkeleton ? (
        <ArticlesSkeleton />
      ) : articles.length === 0 ? (
        <div className="text-center py-8 text-sm text-muted-foreground">
          {searchTerm ? 
            "No articles found matching your search criteria." :
            "No articles available."
          }
        </div>
      ) : (
        <div className="border-t border-border/50">
          {articles.map((article: ArticleListItem) => (
            <ArticleRow key={article.article.id} data={articleMeta(article)} />
          ))}
        </div>
      )}
      </div>

      {pagination && totalPages > 1 && (
        <Pagination className="mt-6">
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious
                onClick={() => page > 1 && handlePageChange(page - 1)}
                className={page <= 1 ? 'pointer-events-none opacity-50' : 'cursor-pointer'}
              />
            </PaginationItem>
            {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNumber) => (
              <PaginationItem key={pageNumber}>
                <PaginationLink
                  onClick={() => handlePageChange(pageNumber)}
                  isActive={pageNumber === page}
                  className="cursor-pointer"
                >
                  {pageNumber}
                </PaginationLink>
              </PaginationItem>
            ))}
            <PaginationItem>
              <PaginationNext
                onClick={() => page < totalPages && handlePageChange(page + 1)}
                className={page >= totalPages ? 'pointer-events-none opacity-50' : 'cursor-pointer'}
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      )}
    </div>
  );
}
