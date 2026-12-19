import { ColumnDef } from "@tanstack/react-table";
import { ArticleListItem, getDisplayImage, isPublished, hasDraftChanges, externalArticleUrl } from "@/services/types";
import { BlurhashImage } from "@/components/media/BlurhashImage";
import { previewSrc } from "@/lib/media";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Link } from "@tanstack/react-router";
import { ArrowUpDown, ExternalLink, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { deleteArticle } from "@/services/blog";

function shortDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "2-digit",
  });
}

export const createColumns = (
  onArticleDeleted: () => void,
  viewCounts: Record<string, number> = {},
): ColumnDef<ArticleListItem>[] => [
  {
    id: "article_draft_title",
    accessorKey: "article.draft_title",
    header: ({ column }) => (
      <Button
        variant="ghost"
        onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
        className="h-7 px-1"
      >
        Title
        <ArrowUpDown className="ml-1 h-3 w-3" />
      </Button>
    ),
    cell: ({ row }) => {
      const article = row.original.article;
      const externalUrl = externalArticleUrl(article);
      const image = getDisplayImage(article, false);
      return (
        <div className="flex min-w-0 items-center gap-2">
          {image?.url ? (
            <BlurhashImage
              src={previewSrc(image)}
              blurhash={image.blurhash}
              className="size-8 shrink-0 rounded"
              imgClassName="size-8 rounded object-cover"
            />
          ) : (
            <span className="size-8 shrink-0 rounded bg-muted" />
          )}
          <div className="min-w-0">
            <Link
              to="/dashboard/blog/edit/$articleId"
              params={{ articleId: article.id }}
              className="block truncate text-sm font-medium hover:underline"
            >
              {article.draft_title}
            </Link>
            {externalUrl || hasDraftChanges(article) ? (
              <div className="truncate text-[0.7rem] text-muted-foreground">
                {[externalUrl ? "external" : null, hasDraftChanges(article) ? "modified" : null]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            ) : null}
          </div>
        </div>
      );
    },
  },
  {
    id: "tags",
    accessorKey: "tags",
    header: "Tags",
    cell: ({ row }) => {
      const tags = (row.original.tags ?? []).filter((tag) => tag.name);
      if (tags.length === 0) {
        return <span className="text-xs text-muted-foreground">—</span>;
      }
      return (
        <div className="flex min-w-0 items-center gap-1 overflow-hidden">
          {tags.slice(0, 2).map((tag) => (
            <Badge
              key={tag.tag_id}
              variant="outline"
              className="max-w-[5.5rem] truncate px-1.5 py-0 text-[0.65rem]"
            >
              {tag.name}
            </Badge>
          ))}
          {tags.length > 2 ? (
            <span className="text-[0.65rem] text-muted-foreground">+{tags.length - 2}</span>
          ) : null}
        </div>
      );
    },
    enableSorting: false,
  },
  {
    id: "status",
    accessorKey: "article.published_at",
    header: "Status",
    cell: ({ row }) => {
      const article = row.original.article;
      const published = isPublished(article);
      const external = Boolean(externalArticleUrl(article));
      return (
        <Badge variant="outline" className="px-1.5 py-0 text-[0.65rem]">
          {external ? "External" : published ? "Published" : "Draft"}
        </Badge>
      );
    },
    enableSorting: false,
  },
  {
    id: "views",
    header: "Views",
    cell: ({ row }) => {
      const views = viewCounts[row.original.article.id];
      return (
        <span className="block text-right text-xs tabular-nums">
          {views == null ? "—" : views.toLocaleString()}
        </span>
      );
    },
    enableSorting: false,
  },
  {
    id: "article.created_at",
    accessorKey: "article.created_at",
    header: ({ column }) => (
      <Button
        variant="ghost"
        onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
        className="h-7 px-1"
      >
        Created
        <ArrowUpDown className="ml-1 h-3 w-3" />
      </Button>
    ),
    cell: ({ row }) => (
      <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
        {shortDate(row.original.article.created_at)}
      </span>
    ),
  },
  {
    id: "article.published_at",
    accessorKey: "article.published_at",
    header: ({ column }) => (
      <Button
        variant="ghost"
        onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
        className="h-7 px-1"
      >
        Published
        <ArrowUpDown className="ml-1 h-3 w-3" />
      </Button>
    ),
    cell: ({ row }) => {
      const publishedAt = row.original.article.published_at;
      return (
        <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
          {publishedAt ? shortDate(publishedAt) : "—"}
        </span>
      );
    },
  },
  {
    id: "actions",
    cell: ({ row }) => {
      const article = row.original.article;
      const externalUrl = externalArticleUrl(article);
      const handleDelete = async () => {
        const result = await deleteArticle(article.id);
        if (result.success) {
          onArticleDeleted();
        }
      };
      return (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="h-7 w-7 p-0">
              <span className="sr-only">Open menu</span>
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {externalUrl && (
              <DropdownMenuItem asChild>
                <a href={externalUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="mr-2 h-4 w-4" />
                  Open link
                </a>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem asChild>
              <Link
                to="/dashboard/blog/edit/$articleId"
                params={{ articleId: article.id }}
              >
                <Pencil className="mr-2 h-4 w-4" />
                Edit
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={handleDelete}>
              <Trash2 className="mr-2 h-4 w-4" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      );
    },
    enableSorting: false,
    enableHiding: false,
  },
];
