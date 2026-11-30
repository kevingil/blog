import { useEffect, useRef } from 'react';
import { createEditorState, mountEditor, type EditorHost, type EditorMode, type MarkdownEditor } from '@openmarkdown-dev/editor/no-renderers';
import type { TextRange } from '@/lib/added-text';
import { addedHighlightExtension, setAddedRanges } from './added-highlight';

const HIGHLIGHT_EXTENSION = addedHighlightExtension();

function currentScheme(): 'light' | 'dark' {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

function subscribeScheme(onChange: (scheme: 'light' | 'dark') => void) {
  const observer = new MutationObserver(() => onChange(currentScheme()));
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}

function fileFromBytes(bytes: Uint8Array, hint: string | null): File {
  const mime = hint && hint.includes('/') ? hint : 'image/png';
  const extension = mime.split('/')[1] || 'png';
  const name = hint && !hint.includes('/') ? hint : `image.${extension}`;
  return new File([bytes], name, { type: mime.startsWith('image/') ? mime : 'image/png' });
}

interface ArticleBodyProps {
  content: string;
  onChange: (markdown: string) => void;
  highlights: TextRange[];
  highlightKey: string;
  mode: EditorMode;
  onUploadBodyImage?: (file: File) => Promise<{ url: string; alt: string }>;
}

export function ArticleBody({
  content,
  onChange,
  highlights,
  highlightKey,
  mode,
  onUploadBodyImage,
}: ArticleBodyProps) {
  const parentRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<MarkdownEditor | null>(null);
  const onChangeRef = useRef(onChange);
  const uploadRef = useRef(onUploadBodyImage);
  const contentRef = useRef(content);
  const highlightsRef = useRef(highlights);
  const modeRef = useRef(mode);
  onChangeRef.current = onChange;
  uploadRef.current = onUploadBodyImage;
  contentRef.current = content;
  highlightsRef.current = highlights;
  modeRef.current = mode;

  useEffect(() => {
    const parent = parentRef.current;
    if (!parent) return;
    const host: EditorHost = {
      onChange: (doc, isUserEdit) => {
        if (isUserEdit) onChangeRef.current(doc);
      },
      resolveImage: (src) => (/^https?:\/\//i.test(src) ? src : null),
      uploadImage: async (bytes, hint) => {
        const upload = uploadRef.current;
        if (!upload) return null;
        try {
          const uploaded = await upload(fileFromBytes(bytes, hint));
          return uploaded.url;
        } catch {
          return null;
        }
      },
    };
    const editor = mountEditor(parent, createEditorState({
      doc: contentRef.current,
      mode: modeRef.current,
      host,
      extensions: HIGHLIGHT_EXTENSION,
      height: 'auto',
      ariaLabel: 'Article body',
      diagrams: false,
      environment: {
        colorScheme: { current: currentScheme, subscribe: subscribeScheme },
        copyText: (text) => navigator.clipboard.writeText(text),
        openExternal: (url) => {
          window.open(url, '_blank', 'noopener,noreferrer');
        },
      },
    }));
    editorRef.current = editor;
    editor.view.dispatch({ effects: setAddedRanges.of(highlightsRef.current) });
    return () => {
      editor.destroy();
      if (editorRef.current === editor) editorRef.current = null;
    };
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || editor.getDoc() === content) return;
    editor.setDoc(content);
  }, [content]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const ranges = highlightsRef.current;
    editor.view.dispatch({ effects: setAddedRanges.of(ranges) });
    const range = ranges.find((item) => item.to > item.from);
    if (!range) return;
    const snippet = contentRef.current.slice(range.from, range.to).trim().slice(0, 80);
    if (snippet) editor.revealText(snippet);
  }, [highlightKey]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || editor.mode() === mode) return;
    editor.setMode(mode);
    editor.focus();
  }, [mode]);

  return <div ref={parentRef} className="article-note-body" />;
}
