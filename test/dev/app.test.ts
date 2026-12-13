import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { PDFDocument, PDFName, StandardFonts, degrees } from 'pdf-lib';
import sharp from 'sharp';
import { createApp } from '../../dist/server.js';
import { computeSize } from '../../dist/web/size.js';

let server: Server;
let base: string;

before(async () => {
  server = createApp({ maxUploadMb: 1 }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const image = (width = 400, height = 300, channels: 3 | 4 = 3) =>
  sharp({ create: { width, height, channels, background: { r: 200, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();

function post(route: string, fields: Record<string, string>, ...files: (Buffer | Uint8Array)[]) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, value);
  for (const file of files) body.append('file', new Blob([new Uint8Array(file)]), 'a');
  return fetch(`${base}${route}`, { method: 'POST', body });
}

const bytes = async (response: Response) => Buffer.from(await response.arrayBuffer());

async function expectError(response: Response, status: number, code: string) {
  const body = (await response.json()) as { error: { code: string } };
  assert.deepEqual([response.status, body.error.code], [status, code]);
}

async function pdf({ size = [595.28, 841.89] as [number, number], rotate = 0, text = true } = {}) {
  const doc = await PDFDocument.create();
  const page = doc.addPage(size);
  page.setRotation(degrees(rotate));
  if (text) page.drawText('halo', { x: 50, y: 50, font: await doc.embedFont(StandardFonts.Helvetica) });
  return Buffer.from(await doc.save());
}

const firstPage = async (data: Buffer) => (await PDFDocument.load(data)).getPage(0);
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) <= 1, `${actual} != ${expected}`);

describe('computeSize', () => {
  test('fits the box and never upscales by default', () => {
    assert.deepEqual(computeSize(4000, 3000, { mode: 'dimensions', targetWidth: 800 }), { width: 800, height: 600 });
    assert.deepEqual(computeSize(100, 100, { mode: 'dimensions', targetWidth: 500 }), { width: 100, height: 100 });
    assert.deepEqual(computeSize(100, 100, { mode: 'dimensions', targetWidth: 500, allowUpscale: true }), { width: 500, height: 500 });
    assert.deepEqual(computeSize(4000, 3000, { mode: 'percent', percent: 50 }), { width: 2000, height: 1500 });
    assert.deepEqual(computeSize(1000, 2, { mode: 'percent', percent: 1 }), { width: 10, height: 1 });
    assert.deepEqual(computeSize(800, 600, { mode: 'dimensions', targetWidth: 500, targetHeight: 500, keepAspect: false }), { width: 500, height: 500 });
  });
});

describe('static and config', () => {
  test('serves the page, the compiled script and the config', async () => {
    assert.match(await (await fetch(`${base}/`)).text(), /<title>Resize/);
    const script = await fetch(`${base}/app.js`);
    assert.match(script.headers.get('content-type')!, /javascript/);
    assert.deepEqual(await (await fetch(`${base}/api/config`)).json(), { maxUploadMb: 1 });
  });
  test('unknown address and path traversal are 404', async () => {
    await expectError(await fetch(`${base}/nope`), 404, 'NOT_FOUND');
    await expectError(await fetch(`${base}/..%2f..%2fpackage.json`), 404, 'NOT_FOUND');
    await expectError(await fetch(`${base}/%E0%A4%A`), 404, 'NOT_FOUND');
  });
});

describe('image', () => {
  test('resizes to each format', async () => {
    for (const [format, expected] of [['jpg', 'jpeg'], ['png', 'png'], ['webp', 'webp']]) {
      const response = await post('/api/image', { mode: 'dimensions', width: '200', format }, await image());
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-disposition'), `attachment; filename="hasil.${format}"`);
      const meta = await sharp(await bytes(response)).metadata();
      assert.deepEqual([meta.format, meta.width, meta.height], [expected, 200, 150]);
    }
  });
  test('transparent png to jpg is white', async () => {
    const response = await post('/api/image', { mode: 'percent', percent: '100', format: 'jpg' }, await image(10, 10, 4));
    const { data } = await sharp(await bytes(response)).raw().toBuffer({ resolveWithObject: true });
    assert.ok(data[0] > 250 && data[1] > 250 && data[2] > 250);
  });
  test('EXIF rotation is applied', async () => {
    const rotated = await sharp(await image()).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const response = await post('/api/image', { mode: 'percent', percent: '100', format: 'png' }, rotated);
    const meta = await sharp(await bytes(response)).metadata();
    assert.deepEqual([meta.width, meta.height], [300, 400]);
  });
  test('rejects bad fields', async () => {
    const file = await image();
    const good = { mode: 'dimensions', width: '10', format: 'png' };
    for (const bad of ['0', '-1', '1e3', ' 5', '1.5', '10001', 'abc']) {
      await expectError(await post('/api/image', { ...good, width: bad }, file), 400, 'INVALID_FIELD');
    }
    await expectError(await post('/api/image', { ...good, format: 'gif' }, file), 400, 'INVALID_FIELD');
    await expectError(await post('/api/image', { mode: 'dimensions', format: 'png' }, file), 400, 'INVALID_FIELD');
    await expectError(await post('/api/image', good), 400, 'FILE_REQUIRED');
    await expectError(await post('/api/image', good, file, file), 400, 'TOO_MANY_FILES');
  });
  test('rejects wrong, corrupt, oversize and huge files', async () => {
    const good = { mode: 'percent', percent: '100', format: 'png' };
    await expectError(await post('/api/image', good, Buffer.from('halo dunia')), 415, 'UNSUPPORTED_TYPE');
    await expectError(await post('/api/image', good, (await image()).subarray(0, 40)), 422, 'INVALID_FILE');
    await expectError(await post('/api/image', good, Buffer.alloc(1024 * 1024 + 1)), 413, 'FILE_TOO_LARGE');
    await expectError(await post('/api/image', good, await image(8000, 6000)), 422, 'IMAGE_TOO_LARGE');
  });
  test('rejects a broken multipart body without a 500', async () => {
    const response = await fetch(`${base}/api/image`, {
      method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=x' }, body: '--x\r\nrusak',
    });
    await expectError(response, 400, 'INVALID_FIELD');
  });
});

describe('pdf', () => {
  test('A4 to A5 portrait, and landscape keeps orientation', async () => {
    const small = await firstPage(await bytes(await post('/api/pdf', { size: 'a5' }, await pdf())));
    near(small.getWidth(), 419.5);
    near(small.getHeight(), 595.3);
    const wide = await firstPage(await bytes(await post('/api/pdf', { size: 'a4' }, await pdf({ size: [800, 400] }))));
    near(wide.getWidth(), 841.9);
    near(wide.getHeight(), 595.3);
  });
  test('rotated page keeps its rotation and visual size', async () => {
    const page = await firstPage(await bytes(await post('/api/pdf', { size: 'a4' }, await pdf({ rotate: 90 }))));
    assert.equal(page.getRotation().angle, 90);
    near(page.getWidth(), 595.3);
    near(page.getHeight(), 841.9);
  });
  test('cropped page: visible box fills the new page', async () => {
    const doc = await PDFDocument.load(await pdf());
    doc.getPage(0).setCropBox(100, 100, 200, 400);
    const page = await firstPage(await bytes(await post('/api/pdf', { size: 'scale', scale: '50' }, await doc.save())));
    assert.deepEqual(page.getCropBox(), { x: 0, y: 0, width: 100, height: 200 });
  });
  test('compression shrinks a JPEG page and leaves a text page unchanged', async () => {
    const noise = await sharp({ create: { width: 500, height: 500, channels: 3, background: '#000', noise: { type: 'gaussian', mean: 128, sigma: 40 } } })
      .jpeg({ quality: 100 }).toBuffer();
    const doc = await PDFDocument.create();
    doc.addPage().drawImage(await doc.embedJpg(noise), { x: 0, y: 0, width: 500, height: 500 });
    const heavy = Buffer.from(await doc.save());
    const smaller = await bytes(await post('/api/pdf', { size: 'keep', compress: 'true', quality: '30' }, heavy));
    assert.ok(smaller.length < heavy.length);
    assert.equal((await PDFDocument.load(smaller)).getPageCount(), 1);
    const text = await pdf();
    assert.deepEqual(await bytes(await post('/api/pdf', { size: 'keep', compress: 'true' }, text)), text);
  });
  test('rejects encrypted, corrupt, wrong type and bad options', async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.context.trailerInfo.Encrypt = doc.context.register(doc.context.obj({ Filter: PDFName.of('Standard') }));
    await expectError(await post('/api/pdf', { size: 'a4' }, await doc.save({ useObjectStreams: false })), 422, 'PDF_ENCRYPTED');
    await expectError(await post('/api/pdf', { size: 'a4' }, Buffer.from('%PDF-1.7\nrusak')), 422, 'INVALID_FILE');
    await expectError(await post('/api/pdf', { size: 'a4' }, Buffer.from('bukan pdf')), 415, 'UNSUPPORTED_TYPE');
    await expectError(await post('/api/pdf', { size: 'keep' }, await pdf()), 400, 'INVALID_FIELD');
    await expectError(await post('/api/pdf', { size: 'custom', widthMm: '100' }, await pdf()), 400, 'INVALID_FIELD');
  });
});

const noise = (side: number) =>
  sharp({ create: { width: side, height: side, channels: 3, background: '#000', noise: { type: 'gaussian', mean: 128, sigma: 40 } } })
    .jpeg({ quality: 100 }).toBuffer();

describe('target file size', () => {
  test('image lands under the limit in every format', async () => {
    const file = await noise(800);
    for (const format of ['jpg', 'png', 'webp']) {
      const response = await post('/api/image', { mode: 'filesize', targetKb: '60', format }, file);
      const data = await bytes(response);
      assert.equal(response.status, 200);
      assert.ok(data.length <= 60 * 1024, `${format}: ${data.length}`);
      assert.ok(data.length > 20 * 1024, `${format} shrank too far: ${data.length}`);
    }
  });
  test('image already small keeps its pixels', async () => {
    const data = await bytes(await post('/api/image', { mode: 'filesize', targetKb: '500', format: 'jpg' }, await image()));
    assert.equal((await sharp(data).metadata()).width, 400);
  });
  test('rejects a missing or bad target', async () => {
    const file = await image();
    for (const targetKb of ['', '0', '4', 'abc', '100000']) {
      await expectError(await post('/api/image', { mode: 'filesize', targetKb, format: 'jpg' }, file), 400, 'INVALID_FIELD');
    }
  });
  test('pdf photos are reduced until the file fits, with and without a page change', async () => {
    const doc = await PDFDocument.create();
    doc.addPage().drawImage(await doc.embedJpg(await noise(800)), { x: 0, y: 0, width: 500, height: 500 });
    const heavy = Buffer.from(await doc.save());
    for (const size of ['keep', 'a5']) {
      const response = await post('/api/pdf', { size, targetKb: '150' }, heavy);
      assert.equal(response.status, 200);
      const data = await bytes(response);
      assert.ok(data.length <= 150 * 1024, `${size}: ${data.length}`);
      assert.equal((await PDFDocument.load(data)).getPageCount(), 1);
    }
  });
  test('pdf that cannot shrink says so, and a small one comes back untouched', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < 100; i += 1) doc.addPage().drawText(`halaman ${i}`, { font });
    await expectError(await post('/api/pdf', { size: 'keep', targetKb: '5' }, await doc.save()), 422, 'TARGET_UNREACHABLE');
    const small = await pdf();
    assert.deepEqual(await bytes(await post('/api/pdf', { size: 'keep', targetKb: '100' }, small)), small);
  });
});
