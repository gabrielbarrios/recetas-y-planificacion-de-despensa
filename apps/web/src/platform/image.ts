import { RECIPE_IMAGE_MIME_TYPES, RECIPE_LIMITS } from '@despensa/shared';

/** A picture resized on the device, ready to be kept and uploaded. */
export interface PreparedImage {
  blob: Blob;
  contentType: string;
  width: number;
  height: number;
}

export type ImageProblem = 'unsupported-type' | 'too-large' | 'unreadable';

export class ImageProcessingError extends Error {
  override readonly name = 'ImageProcessingError';

  constructor(readonly problem: ImageProblem) {
    super(`The picture cannot be used: ${problem}.`);
  }
}

/** Checks a chosen file before any work is done on it; null when it can be used. */
export function checkImageFile(file: { type: string; size: number }): ImageProblem | null {
  if (!(RECIPE_IMAGE_MIME_TYPES as readonly string[]).includes(file.type))
    return 'unsupported-type';
  if (file.size > RECIPE_LIMITS.imageMaxBytes) return 'too-large';
  return null;
}

/** Size that fits `maxSide` on the longest side, keeping the proportion. Never enlarges. */
export function fitWithin(
  width: number,
  height: number,
  maxSide: number,
): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxSide) return { width, height };
  const scale = maxSide / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

interface Decoded {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

/** Decodes with the rotation the camera stored (EXIF) already applied. */
async function decode(file: Blob): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      // Some engines refuse formats here that <img> can still read.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    await image.decode();
    // <img> follows the EXIF orientation by default in current browsers.
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    throw new ImageProcessingError('unreadable');
  }
}

function encode(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * Prepares a chosen photo for a recipe (ARCHITECTURE §6): longest side at
 * most 1600 px, camera rotation applied, re-encoded as WebP (JPEG where the
 * browser cannot write WebP). The result is far below the 5 MB the API takes.
 */
export async function prepareRecipeImage(file: Blob, signal?: AbortSignal): Promise<PreparedImage> {
  const problem = checkImageFile(file);
  if (problem) throw new ImageProcessingError(problem);

  const decoded = await decode(file);
  try {
    signal?.throwIfAborted();
    const size = fitWithin(decoded.width, decoded.height, RECIPE_LIMITS.imageMaxSide);
    if (size.width === 0 || size.height === 0) throw new ImageProcessingError('unreadable');

    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');
    if (!context) throw new ImageProcessingError('unreadable');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(decoded.source, 0, 0, size.width, size.height);

    let blob = await encode(canvas, 'image/webp', 0.82);
    if (!blob || blob.type !== 'image/webp') {
      // No WebP encoder (Safari before 17): JPEG has no transparency, so the
      // picture goes over white first.
      context.globalCompositeOperation = 'destination-over';
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, size.width, size.height);
      for (const quality of [0.85, 0.7, 0.5]) {
        blob = await encode(canvas, 'image/jpeg', quality);
        if (blob && blob.size <= RECIPE_LIMITS.imageMaxBytes) break;
      }
    }
    signal?.throwIfAborted();
    if (!blob) throw new ImageProcessingError('unreadable');
    if (blob.size > RECIPE_LIMITS.imageMaxBytes) throw new ImageProcessingError('too-large');
    return { blob, contentType: blob.type, width: size.width, height: size.height };
  } finally {
    decoded.release();
  }
}

/**
 * Whether offering "Tomar foto" makes sense: a touch device, where a file
 * input with `capture` opens the camera. On a desktop it would only open the
 * same file dialog as "Elegir archivo".
 */
export function canTakePhoto(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: coarse)').matches;
}
