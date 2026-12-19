// Picks which stored rendition of an image to load. See docs/media.md.
//
// Every upload keeps three renditions that share one blurhash:
//   original    full file, loaded only when a reader opens or downloads it
//   web_url     long edge 1600px, for article heroes and bodies, the about page
//   preview_url long edge 480px, for grids, rows, and thumbnails
// A rendition that was not generated (small image, GIF, not yet backfilled) is
// missing, so every picker falls back to the next larger one.

export type ImageRenditions = {
  url?: string | null;
  web_url?: string | null;
  preview_url?: string | null;
  blurhash?: string | null;
};

export function webSrc(image: ImageRenditions | null | undefined, fallback?: string | null): string {
  return image?.web_url || image?.url || fallback || '';
}

export function previewSrc(image: ImageRenditions | null | undefined, fallback?: string | null): string {
  return image?.preview_url || image?.web_url || image?.url || fallback || '';
}

export function originalSrc(image: ImageRenditions | null | undefined, fallback?: string | null): string {
  return image?.url || fallback || '';
}

/**
 * Swap body images to their web rendition and link each to its original, so
 * the full file loads only when a reader clicks it. Takes already-sanitized
 * HTML. Images that are not in the upload library are left as written.
 */
export function optimizeBodyImages(html: string, images: ImageRenditions[] | null | undefined): string {
  if (!html || typeof DOMParser === 'undefined') return html;
  const byUrl = new Map<string, ImageRenditions>();
  for (const image of images ?? []) {
    if (image.url) byUrl.set(image.url, image);
  }
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const nodes = Array.from(doc.body.querySelectorAll('img'));
  if (nodes.length === 0) return html;
  for (const img of nodes) {
    img.setAttribute('loading', 'lazy');
    img.setAttribute('decoding', 'async');
    const original = img.getAttribute('src') || '';
    const image = byUrl.get(original);
    if (!image) continue;
    const web = webSrc(image);
    if (web && web !== original) img.setAttribute('src', web);
    if (img.closest('a')) continue;
    const link = doc.createElement('a');
    link.setAttribute('href', original);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener');
    link.setAttribute('title', 'Open full image');
    img.replaceWith(link);
    link.appendChild(img);
  }
  return doc.body.innerHTML;
}
