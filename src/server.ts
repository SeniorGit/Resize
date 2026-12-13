import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import Router from '@koa/router';
import Koa from 'koa';
import serve from 'koa-static';
import multer from 'multer';
import { AppError, type Body, type Log, type Result } from './input.js';
import { parseImageOptions, resizeImage } from './image.js';
import { parsePdfOptions, resizePdf } from './pdf.js';

const log: Log = (entry) => console.log(JSON.stringify({ time: new Date().toISOString(), ...entry }));
const folder = (path: string) => fileURLToPath(new URL(path, import.meta.url));

type UploadRequest = IncomingMessage & { body?: Body; files?: Express.Multer.File[] };
type Middleware = (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void) => void;

function toAppError(error: unknown, maxUploadMb: number): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return new AppError(413, 'FILE_TOO_LARGE', `File terlalu besar. Maksimal ${maxUploadMb} MB.`, 'file');
    }
    if (error.code === 'LIMIT_FILE_COUNT') return new AppError(400, 'TOO_MANY_FILES', 'Kirim satu file saja.', 'file');
    return new AppError(400, 'INVALID_FIELD', 'Isian formulir tidak valid.');
  }
  const status = (error as { status?: number }).status;
  if (status && status >= 400 && status < 500) return new AppError(404, 'NOT_FOUND', 'Alamat tidak ditemukan.');
  if (error instanceof Error && /multipart|unexpected end of form|boundary|malformed/i.test(error.message)) {
    return new AppError(400, 'INVALID_FIELD', 'Isian formulir tidak valid.');
  }
  return new AppError(500, 'INTERNAL', 'Terjadi kesalahan di server. Coba lagi.');
}

export function createApp({ maxUploadMb = Number(process.env.MAX_UPLOAD_MB) || 20 } = {}): Koa {
  const app = new Koa();
  const router = new Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxUploadMb * 1024 * 1024, files: 1, fields: 10, fieldSize: 100 },
  }).any() as unknown as Middleware;

  app.on('error', (error: Error) => log({ level: 'error', event: 'koa_error', error: error.name }));

  app.use(async (ctx, next) => {
    const started = Date.now();
    const requestId = randomUUID();
    ctx.state.requestId = requestId;
    ctx.set({
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'",
    });
    try {
      await next();
    } catch (error) {
      const failure = toAppError(error, maxUploadMb);
      ctx.state.code = failure.code;
      log({
        level: failure.status >= 500 ? 'error' : 'warn',
        requestId,
        code: failure.code,
        error: error instanceof Error ? error.name : 'unknown',
      });
      ctx.status = failure.status;
      ctx.body = { error: { code: failure.code, message: failure.message, field: failure.field } };
    }
    if (ctx.path.startsWith('/api/')) {
      log({
        requestId,
        route: ctx.state.route ?? 'unknown',
        status: ctx.status,
        ms: Date.now() - started,
        bytesIn: (ctx.req as UploadRequest).files?.[0]?.size,
        bytesOut: ctx.state.bytesOut,
        code: ctx.state.code,
      });
    }
  });

  app.use(serve(folder('../public')));
  app.use(serve(folder('./web')));

  const handle = <T>(
    route: string,
    parse: (body: Body) => T,
    process: (buffer: Buffer, options: T, log: Log) => Promise<Result>,
  ) => {
    router.post(route, async (ctx) => {
      ctx.state.route = route;
      const req = ctx.req as UploadRequest;
      await new Promise<void>((resolve, reject) => {
        upload(req, ctx.res, (error) => (error ? reject(error) : resolve()));
      });
      const file = req.files?.[0];
      if (!file || file.fieldname !== 'file') throw new AppError(400, 'FILE_REQUIRED', 'Pilih satu file dulu.', 'file');
      const options = parse(req.body);
      const { data, type, ext } = await process(file.buffer, options, (entry) =>
        log({ requestId: ctx.state.requestId, ...entry }));
      ctx.state.bytesOut = data.length;
      ctx.set({ 'Content-Type': type, 'Content-Disposition': `attachment; filename="hasil.${ext}"` });
      ctx.body = data;
    });
  };

  router.get('/api/config', (ctx) => {
    ctx.state.route = '/api/config';
    ctx.body = { maxUploadMb };
  });
  handle('/api/image', parseImageOptions, resizeImage);
  handle('/api/pdf', parsePdfOptions, resizePdf);

  app.use(router.routes());
  app.use(() => {
    throw new AppError(404, 'NOT_FOUND', 'Alamat tidak ditemukan.');
  });

  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 3000;
  const server = createApp().listen(port, '127.0.0.1', () => {
    if (server.listening) log({ event: 'listening', url: `http://127.0.0.1:${port}` });
  });
  server.on('error', (error: NodeJS.ErrnoException) => {
    log({ level: 'error', event: 'listen_failed', error: error.code });
    process.exitCode = 1;
  });
}
