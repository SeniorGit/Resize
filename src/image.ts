import sharp, { type Metadata } from 'sharp';
import { computeSize, type SizeOptions } from './web/size.js';
import { AppError, flag, oneOf, optionalNumber, requiredNumber, type Body, type Result } from './input.js';

export const MAX_PIXELS = 40_000_000;
const MAX_SIDE = 10_000;
const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as const;
type Format = keyof typeof TYPES;

export interface ImageOptions extends Omit<SizeOptions, 'mode'> {
  mode: SizeOptions['mode'] | 'filesize';
  format: Format;
  quality: number;
  targetKb?: number;
}

const MIN_QUALITY = 30;
const MAX_QUALITY = 92;

const tooLarge = () => new AppError(422, 'IMAGE_TOO_LARGE', 'Gambar terlalu besar. Maksimal 40 megapiksel dan sisi 10000 px.');
const corrupt = () => new AppError(422, 'INVALID_FILE', 'Gambar rusak atau tidak bisa dibaca.');

export function parseImageOptions(body: Body): ImageOptions {
  const mode = oneOf(body, 'mode', ['dimensions', 'percent', 'filesize']);
  const options: ImageOptions = {
    mode,
    format: oneOf<Format>(body, 'format', ['jpg', 'png', 'webp']),
    quality: optionalNumber(body, 'quality', { min: 1, max: 100 }) ?? 80,
    keepAspect: flag(body, 'keepAspect', true),
    allowUpscale: flag(body, 'allowUpscale', false),
  };
  if (mode === 'filesize') {
    options.targetKb = requiredNumber(body, 'targetKb', { min: 5, max: 99999 });
  } else if (mode === 'percent') {
    options.percent = requiredNumber(body, 'percent', { min: 1, max: 400 });
  } else {
    options.targetWidth = optionalNumber(body, 'width', { min: 1, max: MAX_SIDE });
    options.targetHeight = optionalNumber(body, 'height', { min: 1, max: MAX_SIDE });
    if (!options.targetWidth && !options.targetHeight) {
      throw new AppError(400, 'INVALID_FIELD', 'Isi lebar atau tinggi.', 'width');
    }
  }
  return options;
}

function sniff(buffer: Buffer): boolean {
  if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return true;
  if (buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return true;
  return buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP';
}

export async function resizeImage(buffer: Buffer, options: ImageOptions): Promise<Result> {
  if (!sniff(buffer)) throw new AppError(415, 'UNSUPPORTED_TYPE', 'Hanya gambar JPG, PNG, atau WebP.');

  let meta: Metadata;
  try {
    meta = await sharp(buffer, { limitInputPixels: false }).metadata();
  } catch {
    throw corrupt();
  }
  if (meta.width * meta.height > MAX_PIXELS) throw tooLarge();

  const sideways = (meta.orientation ?? 1) >= 5;
  const width = sideways ? meta.height : meta.width;
  const height = sideways ? meta.width : meta.height;
  const { mode } = options;
  const size = mode === 'filesize' ? { width, height } : computeSize(width, height, { ...options, mode });
  if (size.width > MAX_SIDE || size.height > MAX_SIDE || size.width * size.height > MAX_PIXELS) throw tooLarge();

  const encode = async (target: { width: number; height: number }, quality: number) => {
    let pipeline = sharp(buffer, { limitInputPixels: MAX_PIXELS, failOn: 'truncated' })
      .rotate()
      .resize(target.width, target.height, { fit: 'fill' });
    if (options.format === 'jpg') pipeline = pipeline.flatten({ background: '#ffffff' }).jpeg({ quality });
    else if (options.format === 'webp') pipeline = pipeline.webp({ quality });
    else pipeline = pipeline.png({ compressionLevel: 9 });
    try {
      return await pipeline.toBuffer();
    } catch {
      throw corrupt();
    }
  };

  const data = mode === 'filesize'
    ? await fitToBytes(encode, size, options)
    : await encode(size, options.quality);
  return { data, type: TYPES[options.format], ext: options.format };
}

type Size = { width: number; height: number };

async function fitToBytes(
  encode: (size: Size, quality: number) => Promise<Buffer>,
  original: Size,
  options: ImageOptions,
): Promise<Buffer> {
  const limit = options.targetKb! * 1024;
  let scale = 1;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const size = {
      width: Math.max(1, Math.round(original.width * scale)),
      height: Math.max(1, Math.round(original.height * scale)),
    };
    const smallest = await encode(size, MIN_QUALITY);
    if (smallest.length <= limit) {
      if (options.format === 'png') return smallest;
      let best = smallest;
      let low = MIN_QUALITY + 1;
      let high = MAX_QUALITY;
      while (low <= high) {
        const middle = Math.floor((low + high) / 2);
        const output = await encode(size, middle);
        if (output.length <= limit) {
          best = output;
          low = middle + 1;
        } else {
          high = middle - 1;
        }
      }
      return best;
    }
    if (size.width === 1 && size.height === 1) break;
    scale *= Math.min(0.9, Math.sqrt(limit / smallest.length));
  }
  throw new AppError(422, 'TARGET_UNREACHABLE', 'Gambar tidak bisa dibuat sekecil itu. Naikkan targetnya.', 'targetKb');
}
