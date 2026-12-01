import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import {
  createSource,
  getArticleSources,
  scrapeAndCreateSource,
  unlinkArticleSource,
  updateSource,
} from '@/services/sources';
import type { ArticleSource } from '@/services/types';

export function NoteSources({ articleId }: { articleId?: string }) {
  const [sources, setSources] = useState<ArticleSource[]>([]);
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!articleId) {
      setSources([]);
      return;
    }
    let cancelled = false;
    getArticleSources(articleId)
      .then((next) => {
        if (!cancelled) setSources(next);
      })
      .catch(() => {
        if (!cancelled) setSources([]);
      });
    return () => {
      cancelled = true;
    };
  }, [articleId]);

  const addSource = async () => {
    const nextUrl = url.trim();
    if (!articleId || !nextUrl || pending) return;
    setPending(true);
    setError('');
    try {
      try {
        await scrapeAndCreateSource({ article_id: articleId, url: nextUrl });
      } catch {
        await createSource({
          article_id: articleId,
          title: nextUrl,
          content: nextUrl,
          url: nextUrl,
          source_type: 'web',
        });
      }
      setSources(await getArticleSources(articleId));
      setUrl('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not add that source.');
    } finally {
      setPending(false);
    }
  };

  const saveTitle = async (source: ArticleSource, title: string) => {
    const next = title.trim();
    if (!next || next === source.title) return;
    const updated = await updateSource(source.id, { title: next });
    setSources((current) => current.map((item) => (item.id === source.id ? { ...item, ...updated } : item)));
  };

  const remove = async (sourceId: string) => {
    if (!articleId) return;
    await unlinkArticleSource(articleId, sourceId);
    setSources((current) => current.filter((source) => source.id !== sourceId));
  };

  return (
    <section className="article-note-sources" aria-label="Sources">
      <h2>Sources</h2>
      {sources.map((source) => (
        <div key={source.id} className="article-note-source">
          <input
            aria-label="Source title"
            defaultValue={source.title}
            className="article-note-blend"
            onBlur={(event) => {
              void saveTitle(source, event.target.value);
            }}
          />
          {source.url ? (
            <a href={source.url} target="_blank" rel="noopener noreferrer">
              {source.url}
            </a>
          ) : null}
          {(source.article_count ?? 1) > 1 ? (
            <span className="article-note-source-shared">
              Used by {(source.article_count ?? 1) - 1} other {(source.article_count ?? 1) === 2 ? 'article' : 'articles'}
            </span>
          ) : null}
          <button type="button" aria-label="Remove source from this article" onClick={() => void remove(source.id)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
      {articleId ? (
        <input
          type="url"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void addSource();
            }
          }}
          placeholder="Add a source URL"
          aria-label="Add a source URL"
          className="article-note-blend"
          disabled={pending}
        />
      ) : (
        <p className="article-note-source-shared">Save the article to add sources.</p>
      )}
      {error ? <p className="article-note-property-error">{error}</p> : null}
    </section>
  );
}
