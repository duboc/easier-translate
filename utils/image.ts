// Draw a video frame to an offscreen canvas, downscaled to maxEdge, as a JPEG data URL.
export function videoToDataUrl(
  video: HTMLVideoElement,
  maxEdge: number,
  quality: number
): string | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;

  const scale = Math.min(1, maxEdge / Math.max(vw, vh));
  const w = Math.round(vw * scale);
  const h = Math.round(vh * scale);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(video, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', quality);
}

export function stripDataUrl(dataUrl: string): string {
  return dataUrl.split(',')[1] || '';
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const isSameOrigin =
      src.startsWith('/') || (typeof window !== 'undefined' && src.startsWith(window.location.origin));
    if (!src.startsWith('data:') && !isSameOrigin) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = src;
  });
}

// Re-encode a data URL or image URL downscaled to maxEdge as JPEG data URL.
export async function downscaleDataUrl(src: string, maxEdge: number, quality: number): Promise<string> {
  const img = await loadImageElement(src);
  const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
  const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', quality);
}

// Convert either a data URL or same-origin /api/images/... URL into a base64 JPEG for Gemini Live.
export async function imageUrlToBase64(src: string, maxEdge = 768, quality = 0.8): Promise<string | null> {
  try {
    const dataUrl = await downscaleDataUrl(src, maxEdge, quality);
    return stripDataUrl(dataUrl);
  } catch {
    return null;
  }
}

/**
 * Crop a normalized [ymin, xmin, ymax, xmax] (0..1000) box out of the captured photo.
 * Adds breathing room around kanji strokes and caps output size for crisp chat cutouts.
 */
export async function cropBoxFromImage(
  src: string,
  box2d: [number, number, number, number],
  padRatio = 0.16
): Promise<string | null> {
  try {
    const img = await loadImageElement(src);
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    if (!iw || !ih) return null;

    const [ymin, xmin, ymax, xmax] = box2d;
    const rawX = (Math.max(0, Math.min(1000, xmin)) / 1000) * iw;
    const rawY = (Math.max(0, Math.min(1000, ymin)) / 1000) * ih;
    const rawW = (Math.max(1, Math.min(1000, xmax) - Math.max(0, Math.min(1000, xmin))) / 1000) * iw;
    const rawH = (Math.max(1, Math.min(1000, ymax) - Math.max(0, Math.min(1000, ymin))) / 1000) * ih;

    const padX = Math.max(14, rawW * padRatio);
    const padY = Math.max(14, rawH * padRatio);

    const sx = Math.max(0, Math.floor(rawX - padX));
    const sy = Math.max(0, Math.floor(rawY - padY));
    const ex = Math.min(iw, Math.ceil(rawX + rawW + padX));
    const ey = Math.min(ih, Math.ceil(rawY + rawH + padY));
    const sw = Math.max(16, ex - sx);
    const sh = Math.max(16, ey - sy);

    const maxOut = 480;
    const scale = Math.min(2, maxOut / Math.max(sw, sh));
    const dw = Math.max(1, Math.round(sw * scale));
    const dh = Math.max(1, Math.round(sh * scale));

    const canvas = document.createElement('canvas');
    canvas.width = dw;
    canvas.height = dh;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
    return canvas.toDataURL('image/jpeg', 0.88);
  } catch {
    return null;
  }
}
