import { useState, type DragEvent, type ReactNode } from 'react';
import { ChevronDown, ImageIcon } from 'lucide-react';
import type { EditorMode } from '@openmarkdown-dev/editor/no-renderers';
import { ChipInput } from '@/components/ui/chip-input';
import { Input } from '@/components/ui/input';
import { BlurhashImage } from '@/components/media/BlurhashImage';
import type { TextRange } from '@/lib/added-text';
import { cn } from '@/lib/utils';
import { ArticleBody } from './ArticleBody';
import { NoteSources } from './NoteSources';

const MODE_KEY = 'blog-editor-view';

function storedMode(): EditorMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'source' ? 'source' : 'live';
  } catch {
    return 'live';
  }
}

function rememberMode(mode: EditorMode) {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // The view still changes for this visit.
  }
}

function imageFiles(list: FileList | null | undefined): File[] {
  if (!list || list.length === 0) return [];
  return Array.from(list).filter((file) => (
    file.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|heic|heif|svg)$/i.test(file.name)
  ));
}

export interface NoteEditorProps {
  content: string;
  onChange: (markdown: string) => void;
  highlights?: TextRange[];
  title?: string;
  onTitleChange?: (title: string) => void;
  titleError?: string;
  authorName?: string;
  imageUrl?: string;
  imageBlurhash?: string | null;
  onEditImage?: () => void;
  onDropCover?: (file: File) => Promise<void> | void;
  onUploadBodyImage?: (file: File) => Promise<{ url: string; alt: string }>;
  tags: string[];
  onTagsChange: (tags: string[]) => void;
  externalUrl: string;
  onExternalUrlChange: (url: string) => void;
  externalUrlError?: string;
  articleId?: string;
  isLive: boolean;
  hasUnpublishedEdits: boolean;
  wordCount: number;
  whenLabel?: string | null;
  autosaveLabel?: string;
  onOpenPublish: () => void;
  menu: ReactNode;
}

export function NoteEditor({
  content,
  onChange,
  highlights = [],
  title,
  onTitleChange,
  titleError,
  authorName,
  imageUrl,
  imageBlurhash,
  onEditImage,
  onDropCover,
  onUploadBodyImage,
  tags,
  onTagsChange,
  externalUrl,
  onExternalUrlChange,
  externalUrlError,
  articleId,
  isLive,
  hasUnpublishedEdits,
  wordCount,
  whenLabel,
  autosaveLabel,
  onOpenPublish,
  menu,
}: NoteEditorProps) {
  const [mode, setMode] = useState<EditorMode>(storedMode);
  const highlightKey = JSON.stringify(highlights);

  const toggleMode = () => {
    setMode((current) => {
      const next = current === 'live' ? 'source' : 'live';
      rememberMode(next);
      return next;
    });
  };

  return (
    <div
      className="article-note"
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === '/') {
          event.preventDefault();
          toggleMode();
        }
      }}
    >
      <div className="article-note-scroll scrollbar-subtle">
        <article className="article-note-column">
          <div className="article-note-heading">
            <input
              value={title ?? ''}
              onChange={(event) => onTitleChange?.(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.preventDefault();
              }}
              placeholder="Untitled"
              aria-label="Article title"
              className="article-editor-title"
            />
            <div className="article-note-menu">{menu}</div>
          </div>
          {titleError ? <p className="mb-2 text-sm text-red-500">{titleError}</p> : null}
          <NoteProperties
            isLive={isLive}
            hasUnpublishedEdits={hasUnpublishedEdits}
            externalUrl={externalUrl}
            onExternalUrlChange={onExternalUrlChange}
            externalUrlError={externalUrlError}
            articleId={articleId}
            onOpenPublish={onOpenPublish}
          />
          <div className="article-note-tags">
            <ChipInput
              value={tags}
              onChange={(next) => onTagsChange(next.map((tag) => tag.toUpperCase()))}
              placeholder="Add a tag"
              className="article-note-tags-input border-0 bg-transparent px-0 py-0 shadow-none rounded-none min-h-0 focus-within:border-0 focus-within:ring-0 dark:bg-transparent"
            />
          </div>
          <CoverImage
            imageUrl={imageUrl}
            imageBlurhash={imageBlurhash}
            title={title}
            onEditImage={onEditImage}
            onDropCover={onDropCover}
          />
          {authorName ? <p className="article-note-author">{authorName}</p> : null}
          <ArticleBody
            content={content}
            onChange={onChange}
            highlights={highlights}
            highlightKey={highlightKey}
            mode={mode}
            onUploadBodyImage={onUploadBodyImage}
          />
          <NoteSources articleId={articleId} />
        </article>
      </div>
      <footer className="article-note-status">
        <button type="button" onClick={onOpenPublish} data-testid="article-status-badge">
          {isLive ? 'Live' : 'Draft'}
        </button>
        {hasUnpublishedEdits ? <span>Unpublished edits</span> : null}
        <span>{wordCount.toLocaleString()} words</span>
        {whenLabel ? <span>{whenLabel}</span> : null}
        {autosaveLabel ? <span>{autosaveLabel}</span> : null}
        <button type="button" className="article-note-view" onClick={toggleMode}>
          {mode === 'live' ? 'Rich text' : 'Markdown'}
        </button>
      </footer>
    </div>
  );
}

function NoteProperties({
  isLive,
  hasUnpublishedEdits,
  externalUrl,
  onExternalUrlChange,
  externalUrlError,
  articleId,
  onOpenPublish,
}: {
  isLive: boolean;
  hasUnpublishedEdits: boolean;
  externalUrl: string;
  onExternalUrlChange: (url: string) => void;
  externalUrlError?: string;
  articleId?: string;
  onOpenPublish: () => void;
}) {
  const [open, setOpen] = useState(false);
  const bits = [
    isLive ? 'Live' : 'Draft',
    externalUrl.trim() ? 'Link' : null,
    hasUnpublishedEdits ? 'Unpublished edits' : null,
  ].filter(Boolean);

  return (
    <section className="article-note-properties">
      <button
        type="button"
        className="article-note-properties-summary"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span>Properties</span>
        <span className="article-note-properties-bits">{bits.join(' · ')}</span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 transition-transform', open && 'rotate-180')} />
      </button>
      {open ? (
        <div className="article-note-properties-rows">
          <div className="article-note-property">
            <span>Status</span>
            <button type="button" className="article-note-property-button" onClick={onOpenPublish}>
              {isLive ? 'Live' : 'Draft'}
              {hasUnpublishedEdits ? ' · Unpublished edits' : ''}
            </button>
          </div>
          <label className="article-note-property">
            <span>Link</span>
            <Input
              type="url"
              value={externalUrl}
              placeholder="https://example.com/post"
              aria-label="External link"
              onChange={(event) => onExternalUrlChange(event.target.value)}
            />
          </label>
          {externalUrlError ? <p className="article-note-property-error">{externalUrlError}</p> : null}
          <p className="article-note-property-hint">Readers open this link in a new tab. Clear it to keep the article on this site.</p>
          <div className="article-note-property">
            <span>Path</span>
            <span className="font-mono text-sm break-all">{articleId ? `/blog/${articleId}` : 'Not saved'}</span>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function CoverImage({
  imageUrl,
  imageBlurhash,
  title,
  onEditImage,
  onDropCover,
}: {
  imageUrl?: string;
  imageBlurhash?: string | null;
  title?: string;
  onEditImage?: () => void;
  onDropCover?: (file: File) => Promise<void> | void;
}) {
  const [dropping, setDropping] = useState(false);

  const takeFiles = (event: DragEvent) => {
    if (!Array.from(event.dataTransfer?.types ?? []).includes('Files')) return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  };

  return (
    <button
      type="button"
      className={cn(
        'article-cover-preview',
        !imageUrl && 'article-cover-preview-empty',
        dropping && 'article-cover-preview-dropping',
      )}
      aria-label="Edit header image"
      onClick={onEditImage}
      onDragEnter={(event) => {
        if (takeFiles(event)) setDropping(true);
      }}
      onDragOver={(event) => {
        if (takeFiles(event)) setDropping(true);
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(event) => {
        if (!takeFiles(event)) return;
        setDropping(false);
        const file = imageFiles(event.dataTransfer.files)[0];
        if (file && onDropCover) void onDropCover(file);
      }}
    >
      {imageUrl && !dropping ? (
        <BlurhashImage
          src={imageUrl}
          alt={title || 'Article image'}
          blurhash={imageBlurhash}
          className="absolute inset-0"
          imgClassName="h-full w-full object-cover"
        />
      ) : (
        <span className="relative z-[1] flex flex-col items-center gap-2 text-sm text-muted-foreground">
          <ImageIcon className="h-5 w-5" />
          {dropping ? 'Drop image to upload' : 'Drop an image, or click to choose one'}
        </span>
      )}
    </button>
  );
}
