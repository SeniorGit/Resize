import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, type PDFOperator, type PDFPage, type PDFRef,
  clip, concatTransformationMatrix, endPath, popGraphicsState, pushGraphicsState, rectangle,
} from 'pdf-lib';
import sharp from 'sharp';
import { AppError, flag, oneOf, optionalNumber, requiredNumber, type Body, type Log, type Result } from './input.js';
import { MAX_PIXELS } from './image.js';
import { PAPERS, type Paper } from './web/papers.js';

const MM = 72 / 25.4;
const MAX_PAGES = 500;

export interface PdfOptions {
  size: Paper | 'keep' | 'custom' | 'scale';
  compress: boolean;
  quality: number;
  widthMm?: number;
  heightMm?: number;
  scale?: number;
  targetKb?: number;
}

const STEPS: [number, number][] = [[80, 1], [65, 1], [50, 1], [65, 0.7], [50, 0.5], [40, 0.35], [30, 0.25], [25, 0.15]];

export function parsePdfOptions(body: Body): PdfOptions {
  const papers = Object.keys(PAPERS) as Paper[];
  const size = oneOf<PdfOptions['size']>(body, 'size', ['keep', ...papers, 'custom', 'scale']);
  const options: PdfOptions = {
    size,
    compress: flag(body, 'compress', false),
    quality: optionalNumber(body, 'quality', { min: 1, max: 100 }) ?? 60,
  };
  if (size === 'custom') {
    options.widthMm = requiredNumber(body, 'widthMm', { min: 10, max: 2000, decimals: 2 });
    options.heightMm = requiredNumber(body, 'heightMm', { min: 10, max: 2000, decimals: 2 });
  }
  if (size === 'scale') options.scale = requiredNumber(body, 'scale', { min: 10, max: 400 });
  options.targetKb = optionalNumber(body, 'targetKb', { min: 5, max: 99999 });
  if (size === 'keep' && !options.compress && !options.targetKb) {
    throw new AppError(400, 'INVALID_FIELD', 'Pilih ukuran baru atau aktifkan kompresi.', 'size');
  }
  return options;
}

const corrupt = () => new AppError(422, 'INVALID_FILE', 'PDF rusak atau tidak bisa dibaca.');
const errorName = (error: unknown) => (error instanceof Error ? error.name : 'unknown');

async function load(buffer: Buffer): Promise<PDFDocument> {
  if (!buffer.subarray(0, 1024).includes('%PDF-')) throw new AppError(415, 'UNSUPPORTED_TYPE', 'Hanya file PDF.');
  let doc: PDFDocument;
  let count: number;
  try {
    doc = await PDFDocument.load(buffer, { updateMetadata: false });
    count = doc.getPageCount();
  } catch (error) {
    if (error instanceof Error && /encrypted/i.test(error.message)) {
      throw new AppError(422, 'PDF_ENCRYPTED', 'PDF terkunci atau terenkripsi. Buka kuncinya dulu, lalu coba lagi.');
    }
    throw corrupt();
  }
  if (count === 0) throw corrupt();
  if (count > MAX_PAGES) throw new AppError(422, 'PDF_TOO_MANY_PAGES', `PDF maksimal ${MAX_PAGES} halaman.`);
  return doc;
}

function visibleBox(page: PDFPage) {
  const normalize = ({ x, y, width, height }: { x: number; y: number; width: number; height: number }) => ({
    x0: Math.min(x, x + width), y0: Math.min(y, y + height),
    x1: Math.max(x, x + width), y1: Math.max(y, y + height),
  });
  const media = normalize(page.getMediaBox());
  const crop = normalize(page.getCropBox());
  const x = Math.max(media.x0, crop.x0);
  const y = Math.max(media.y0, crop.y0);
  const width = Math.min(media.x1, crop.x1) - x;
  const height = Math.min(media.y1, crop.y1) - y;
  if (!(width > 0 && height > 0)) throw corrupt();
  return { x, y, width, height };
}

function targetSize(options: PdfOptions, width: number, height: number): [number, number] {
  if (options.size === 'scale') return [(width * options.scale!) / 100, (height * options.scale!) / 100];
  const [a, b] = options.size === 'custom' ? [options.widthMm!, options.heightMm!] : PAPERS[options.size as Paper];
  const short = Math.min(a, b) * MM;
  const long = Math.max(a, b) * MM;
  return width > height ? [long, short] : [short, long];
}

function moveAnnotations(page: PDFPage, scale: number, dx: number, dy: number, done: Set<PDFDict>): void {
  const annots = page.node.Annots();
  if (!annots) return;
  const move = (array: PDFArray) => {
    for (let i = 0; i < array.size(); i += 1) {
      const item = array.lookup(i);
      if (item instanceof PDFArray) move(item);
      else if (item instanceof PDFNumber) array.set(i, PDFNumber.of(item.asNumber() * scale + (i % 2 ? dy : dx)));
    }
  };
  for (let i = 0; i < annots.size(); i += 1) {
    const annot = annots.lookup(i);
    if (!(annot instanceof PDFDict) || done.has(annot)) continue;
    done.add(annot);
    for (const key of ['Rect', 'QuadPoints', 'Vertices', 'L', 'CL', 'InkList']) {
      const value = annot.lookup(PDFName.of(key));
      if (value instanceof PDFArray) move(value);
    }
  }
}

function resizePage(doc: PDFDocument, page: PDFPage, options: PdfOptions, done: Set<PDFDict>): void {
  const box = visibleBox(page);
  const rotated = Math.abs(page.getRotation().angle) % 180 === 90;
  const [visualWidth, visualHeight] = targetSize(
    options,
    rotated ? box.height : box.width,
    rotated ? box.width : box.height,
  );
  const width = rotated ? visualHeight : visualWidth;
  const height = rotated ? visualWidth : visualHeight;
  const scale = Math.min(width / box.width, height / box.height);
  const dx = (width - box.width * scale) / 2 - box.x * scale;
  const dy = (height - box.height * scale) / 2 - box.y * scale;

  page.node.normalize();
  const stream = (operators: PDFOperator[]) => doc.context.register(doc.context.contentStream(operators));
  page.node.wrapContentStreams(
    stream([
      pushGraphicsState(),
      concatTransformationMatrix(scale, 0, 0, scale, dx, dy),
      rectangle(box.x, box.y, box.width, box.height),
      clip(),
      endPath(),
    ]),
    stream([popGraphicsState()]),
  );
  moveAnnotations(page, scale, dx, dy, done);

  page.setMediaBox(0, 0, width, height);
  page.setCropBox(0, 0, width, height);
  page.setBleedBox(0, 0, width, height);
  page.setTrimBox(0, 0, width, height);
  page.setArtBox(0, 0, width, height);
}

interface Photo {
  ref: PDFRef;
  dict: PDFDict;
  source: Buffer;
  width: number;
  height: number;
  channels: number;
  resizable: boolean;
}

async function findPhotos(doc: PDFDocument, log: Log): Promise<Photo[]> {
  const photos: Photo[] = [];
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    const { dict } = object;
    const get = (key: string) => dict.lookup(PDFName.of(key));
    if (get('Subtype') !== PDFName.of('Image')) continue;
    let filter = get('Filter');
    if (filter instanceof PDFArray && filter.size() === 1) filter = filter.lookup(0);
    if (filter !== PDFName.of('DCTDecode') || get('Decode') || get('DecodeParms')) continue;

    try {
      const source = Buffer.from(object.contents);
      const { width, height, channels } = await sharp(source, { limitInputPixels: MAX_PIXELS }).metadata();
      if (channels !== 1 && channels !== 3) continue;
      const mask = get('SMask');
      const resizable = !(mask instanceof PDFRawStream && mask.dict.lookup(PDFName.of('Matte')));
      photos.push({ ref, dict, source, width, height, channels, resizable });
    } catch (error) {
      log({ level: 'warn', event: 'pdf_image_skipped', error: errorName(error) });
    }
  }
  return photos;
}

async function recompress(doc: PDFDocument, photos: Photo[], quality: number, scale: number, log: Log): Promise<number> {
  let replaced = 0;
  for (const photo of photos) {
    let { source: data, width, height } = photo;
    try {
      const image = sharp(photo.source, { limitInputPixels: MAX_PIXELS });
      const factor = photo.resizable ? scale : 1;
      const next = { width: Math.max(1, Math.round(width * factor)), height: Math.max(1, Math.round(height * factor)) };
      if (factor < 1) image.resize(next.width, next.height, { fit: 'fill' });
      if (photo.channels === 1) image.toColourspace('b-w');
      const output = await image.jpeg({ quality, mozjpeg: true }).toBuffer();
      if (output.length < data.length) {
        data = output;
        ({ width, height } = next);
        replaced += 1;
      }
    } catch (error) {
      log({ level: 'warn', event: 'pdf_image_skipped', error: errorName(error) });
    }
    photo.dict.set(PDFName.of('Width'), PDFNumber.of(width));
    photo.dict.set(PDFName.of('Height'), PDFNumber.of(height));
    doc.context.assign(photo.ref, PDFRawStream.of(photo.dict, data));
  }
  return replaced;
}

async function fitToBytes(
  doc: PDFDocument, buffer: Buffer, options: PdfOptions, log: Log,
): Promise<Buffer> {
  const limit = options.targetKb! * 1024;
  const photos = await findPhotos(doc, log);
  let smallest = options.size === 'keep' ? buffer.length : Infinity;
  for (const step of [null, ...(photos.length ? STEPS : [])]) {
    if (step) await recompress(doc, photos, step[0], step[1], log);
    const data = Buffer.from(await doc.save());
    if (data.length <= limit) return data;
    smallest = Math.min(smallest, data.length);
  }
  throw new AppError(
    422,
    'TARGET_UNREACHABLE',
    `PDF ini paling kecil bisa sekitar ${Math.ceil(smallest / 1024)} KB. Naikkan targetnya.`,
    'targetKb',
  );
}

export async function resizePdf(buffer: Buffer, options: PdfOptions, log: Log = () => {}): Promise<Result> {
  const doc = await load(buffer);
  const result = (data: Buffer): Result => ({ data, type: 'application/pdf', ext: 'pdf' });
  const { size, targetKb } = options;
  if (size === 'keep' && targetKb && buffer.length <= targetKb * 1024) return result(buffer);

  let data: Buffer;
  try {
    if (size !== 'keep') {
      const done = new Set<PDFDict>();
      for (const page of doc.getPages()) resizePage(doc, page, options, done);
    }
    if (targetKb) return result(await fitToBytes(doc, buffer, options, log));
    const replaced = options.compress
      ? await recompress(doc, await findPhotos(doc, log), options.quality, 1, log)
      : 0;
    if (size === 'keep' && !replaced) return result(buffer);
    data = Buffer.from(await doc.save());
  } catch (error) {
    if (error instanceof AppError) throw error;
    log({ level: 'error', event: 'pdf_failed', error: errorName(error) });
    throw corrupt();
  }
  return result(size === 'keep' && data.length >= buffer.length ? buffer : data);
}
