import { Link } from '@tanstack/react-router';
import { cn } from '@/lib/utils';

type BlogTab = 'articles' | 'sources';

const tabBaseClass =
  'text-foreground dark:text-muted-foreground inline-flex h-[calc(100%-1px)] items-center justify-center gap-1.5 rounded-md border border-transparent px-3 py-1 text-sm font-medium whitespace-nowrap transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:outline-ring focus-visible:ring-[3px] focus-visible:outline-1';

const tabActiveClass =
  'bg-background dark:text-foreground dark:border-input dark:bg-input/30 shadow-sm';

export function BlogTabs({ active }: { active: BlogTab }) {
  return (
    <div className="flex items-center px-3 pt-3 md:px-0 md:pt-0">
      <nav
        aria-label="Blog sections"
        className="bg-muted text-muted-foreground inline-flex h-9 w-fit items-center justify-center rounded-lg p-[3px]"
      >
        <Link
          to="/dashboard/blog"
          className={cn(tabBaseClass, active === 'articles' && tabActiveClass)}
          aria-current={active === 'articles' ? 'page' : undefined}
        >
          Articles
        </Link>
        <Link
          to="/dashboard/blog/sources"
          className={cn(tabBaseClass, active === 'sources' && tabActiveClass)}
          aria-current={active === 'sources' ? 'page' : undefined}
        >
          Sources
        </Link>
      </nav>
    </div>
  );
}
