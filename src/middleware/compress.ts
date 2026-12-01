import zlib from 'node:zlib';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

const MIN_COMPRESS_BYTES = 1024;
const COMPRESSIBLE_TYPE_RE =
  /^(?:text\/|application\/(?:javascript|ecmascript|json|xml|rss\+xml|atom\+xml|manifest\+json)|image\/svg\+xml)/i;

function selectEncoding(acceptEncodingHeader: string | undefined): 'br' | 'gzip' | null {
  if (!acceptEncodingHeader) return null;
  const header = acceptEncodingHeader.toLowerCase();
  // Match tokens that aren't explicitly disabled with ;q=0
  if (/\bbr\b(?!\s*;\s*q=0(?:\.0+)?\b)/.test(header)) return 'br';
  if (/\bgzip\b(?!\s*;\s*q=0(?:\.0+)?\b)/.test(header)) return 'gzip';
  return null;
}

function isCompressibleContentType(contentType: unknown): boolean {
  if (typeof contentType !== 'string') return false;
  return COMPRESSIBLE_TYPE_RE.test(contentType.trim());
}

function shouldSkipPath(path: string): boolean {
  return path.startsWith('/releases/') || path.startsWith('/downloads/');
}

function ensureWeakEtag(res: Response): void {
  const etag = res.getHeader('ETag');
  if (typeof etag === 'string' && !etag.startsWith('W/')) {
    res.setHeader('ETag', `W/${etag}`);
  }
}

function appendVaryAcceptEncoding(res: Response): void {
  const existing = res.getHeader('Vary');
  if (!existing) {
    res.setHeader('Vary', 'Accept-Encoding');
    return;
  }
  const value = Array.isArray(existing) ? existing.join(', ') : String(existing);
  if (!/\baccept-encoding\b/i.test(value)) {
    res.setHeader('Vary', `${value}, Accept-Encoding`);
  }
}

/**
 * Zero-dependency Brotli / gzip compression middleware for Express 5.
 * Compresses GET/HEAD text, HTML, CSS, JS, JSON, and SVG responses >= 1 KiB.
 */
export function createCompressionMiddleware(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }

    if (shouldSkipPath(req.path)) {
      next();
      return;
    }

    const encoding = selectEncoding(req.header('accept-encoding'));

    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    const origOn = res.on.bind(res);

    let decided = false;
    let stream: zlib.BrotliCompress | zlib.Gzip | null = null;
    let passthrough = false;

    const decide = (firstChunkLength: number, isEnd: boolean): void => {
      decided = true;

      if (res.statusCode === 204 || res.statusCode === 304 || res.statusCode === 206) {
        passthrough = true;
        return;
      }

      if (res.getHeader('Content-Encoding')) {
        passthrough = true;
        return;
      }

      const cacheControl = String(res.getHeader('Cache-Control') ?? '');
      if (/\bno-transform\b/i.test(cacheControl)) {
        passthrough = true;
        return;
      }

      if (!isCompressibleContentType(res.getHeader('Content-Type'))) {
        passthrough = true;
        return;
      }

      // Always mark compressible representations with Vary: Accept-Encoding
      appendVaryAcceptEncoding(res);

      if (!encoding || req.method === 'HEAD') {
        passthrough = true;
        return;
      }

      const declaredLength = Number(res.getHeader('Content-Length'));
      const knownLength = Number.isFinite(declaredLength) && declaredLength > 0
        ? declaredLength
        : isEnd
          ? firstChunkLength
          : -1;

      if (knownLength >= 0 && knownLength < MIN_COMPRESS_BYTES) {
        passthrough = true;
        return;
      }

      res.removeHeader('Content-Length');
      res.setHeader('Content-Encoding', encoding);
      ensureWeakEtag(res);

      stream =
        encoding === 'br'
          ? zlib.createBrotliCompress({
              params: {
                [zlib.constants.BROTLI_PARAM_QUALITY]: 5,
                [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
              },
            })
          : zlib.createGzip({ level: 6 });

      let waitingOnResDrain = false;

      stream.on('data', (chunk: Buffer) => {
        if (!origWrite(chunk)) {
          waitingOnResDrain = true;
          stream?.pause();
        }
      });

      stream.on('drain', () => {
        res.emit('drain');
      });

      stream.on('end', () => {
        origEnd();
      });

      stream.on('error', () => {
        if (!res.writableEnded) {
          origEnd();
        }
      });

      origOn('drain', () => {
        if (waitingOnResDrain) {
          waitingOnResDrain = false;
          stream?.resume();
        }
      });

      origOn('close', () => {
        if (stream && !stream.destroyed) {
          stream.destroy();
        }
      });
    };

    const chunkByteLength = (chunk: unknown, enc?: BufferEncoding): number => {
      if (!chunk) return 0;
      if (Buffer.isBuffer(chunk)) return chunk.length;
      if (chunk instanceof Uint8Array) return chunk.byteLength;
      if (typeof chunk === 'string') return Buffer.byteLength(chunk, enc);
      return 0;
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    res.write = ((chunk: any, encodingOrCb?: any, cb?: any): boolean => {
      const enc = typeof encodingOrCb === 'string' ? (encodingOrCb as BufferEncoding) : undefined;
      if (!decided) {
        decide(chunkByteLength(chunk, enc), false);
      }
      if (passthrough || !stream) {
        return origWrite(chunk, encodingOrCb, cb);
      }
      return stream.write(chunk, encodingOrCb, cb);
    }) as typeof res.write;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    res.end = ((chunk?: any, encodingOrCb?: any, cb?: any): Response => {
      const hasChunk = chunk !== undefined && chunk !== null && typeof chunk !== 'function';
      const enc = typeof encodingOrCb === 'string' ? (encodingOrCb as BufferEncoding) : undefined;
      if (!decided) {
        decide(hasChunk ? chunkByteLength(chunk, enc) : 0, true);
      }
      if (passthrough || !stream) {
        return origEnd(chunk, encodingOrCb, cb);
      }
      if (typeof chunk === 'function') {
        stream.end(chunk);
      } else if (typeof encodingOrCb === 'function') {
        stream.end(chunk, encodingOrCb);
      } else if (hasChunk) {
        stream.end(chunk, encodingOrCb, cb);
      } else {
        stream.end();
      }
      return res;
    }) as typeof res.end;

    next();
  };
}
