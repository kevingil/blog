import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

type ArticleHrefProps = {
  id: string;
  externalUrl?: string | null;
  className?: string;
  children: ReactNode;
};

export function ArticleHref({ id, externalUrl, className, children }: ArticleHrefProps) {
  if (externalUrl) {
    return (
      <a href={externalUrl} target="_blank" rel="noopener noreferrer" className={className}>
        {children}
      </a>
    );
  }

  if (!id) {
    return <span className={className}>{children}</span>;
  }

  return (
    <Link
      to="/blog/$articleId"
      params={{ articleId: id }}
      search={{ page: undefined, tag: undefined, search: undefined }}
      className={className}
    >
      {children}
    </Link>
  );
}
