import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';
import { createAttemptLimiter, extractClientIp } from './rateLimit.js';

const BASIC_AUTH_FAILURE_WINDOW_MS = 15 * 60 * 1000;
const BASIC_AUTH_MAX_FAILURES = 10;
const adminAuthAttemptLimiter = createAttemptLimiter({
  windowMs: BASIC_AUTH_FAILURE_WINDOW_MS,
  max: BASIC_AUTH_MAX_FAILURES,
});

function safeEqual(a: string, b: string): boolean {
  const hashA = createHash('sha256').update(a).digest();
  const hashB = createHash('sha256').update(b).digest();
  return timingSafeEqual(hashA, hashB);
}

export function basicAuthMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (!config.adminUser || !config.adminPassword) {
    res.status(503).send('Admin authentication is not configured (set ADMIN_USER and ADMIN_PASSWORD).');
    return;
  }

  const clientIp = extractClientIp(req);
  const blocked = adminAuthAttemptLimiter.isBlocked(clientIp);
  if (blocked.blocked) {
    res.setHeader('Retry-After', String(blocked.retryAfterSeconds));
    res.status(429).send('Too many failed admin authentication attempts. Please try again later.');
    return;
  }

  const header = req.header('authorization');
  if (!header || !header.startsWith('Basic ')) {
    res.setHeader('WWW-Authenticate', 'Basic realm="Helm OAuth Admin", charset="UTF-8"');
    res.status(401).send('Authentication required.');
    return;
  }

  const encoded = header.slice('Basic '.length).trim();
  let decoded: string;
  try {
    decoded = Buffer.from(encoded, 'base64').toString('utf8');
  } catch {
    adminAuthAttemptLimiter.recordFailure(clientIp);
    res.setHeader('WWW-Authenticate', 'Basic realm="Helm OAuth Admin", charset="UTF-8"');
    res.status(401).send('Invalid authentication header.');
    return;
  }

  const separatorIndex = decoded.indexOf(':');
  if (separatorIndex === -1) {
    adminAuthAttemptLimiter.recordFailure(clientIp);
    res.setHeader('WWW-Authenticate', 'Basic realm="Helm OAuth Admin", charset="UTF-8"');
    res.status(401).send('Invalid credentials format.');
    return;
  }

  const user = decoded.slice(0, separatorIndex);
  const pass = decoded.slice(separatorIndex + 1);

  if (!safeEqual(user, config.adminUser) || !safeEqual(pass, config.adminPassword)) {
    adminAuthAttemptLimiter.recordFailure(clientIp);
    res.setHeader('WWW-Authenticate', 'Basic realm="Helm OAuth Admin", charset="UTF-8"');
    res.status(401).send('Invalid credentials.');
    return;
  }

  adminAuthAttemptLimiter.reset(clientIp);
  next();
}
