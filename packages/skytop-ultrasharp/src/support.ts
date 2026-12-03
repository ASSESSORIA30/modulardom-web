/*
  When not to run the engine. In these cases the page should show its stills (one picture per stop),
  which is also the accessible alternative: reduced motion, no canvas, or no decoder for the format.
*/
export const prefersReducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

const PROBE: Record<string, string> = {
  avif: 'data:image/avif;base64,AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADybWV0YQAAAAAAAAAoaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAGxpYmF2aWYAAAAADnBpdG0AAAAAAAEAAAAeaWxvYwAAAABEAAABAAEAAAABAAABGgAAAB0AAAAoaWluZgAAAAAAAQAAABppbmZlAgAAAAABAABhdjAxQ29sb3IAAAAAamlwcnAAAABLaXBjbwAAABRpc3BlAAAAAAAAAAEAAAABAAAAEHBpeGkAAAAAAwgICAAAAAxhdjFDgQ0MAAAAABNjb2xybmNseAACAAIAAYAAAAAXaXBtYQAAAAAAAAABAAEEAQKDBAAAACVtZGF0EgAKCBgANogQEAwgMg8f8D///8WfhwB8+ErK42A=',
  webp: 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA',
};

/** can this browser decode the format into bitmaps? (jpeg and png always) */
export function supportsFormat(format: 'avif' | 'webp' | 'jpeg' | 'png'): Promise<boolean> {
  if (typeof createImageBitmap !== 'function' || typeof fetch !== 'function') return Promise.resolve(false);
  if (format === 'jpeg' || format === 'png') return Promise.resolve(true);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.width === 1);
    img.onerror = () => resolve(false);
    img.src = PROBE[format];
  });
}

/** everything the engine needs, for a format */
export async function canRun(format: 'avif' | 'webp' | 'jpeg' | 'png'): Promise<boolean> {
  if (prefersReducedMotion()) return false;
  if (typeof document === 'undefined' || !document.createElement('canvas').getContext('2d')) return false;
  return supportsFormat(format);
}
