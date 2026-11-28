import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';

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
    res.setHeader('WWW-Authenticate', 'Basic realm="Helm OAuth Admin", charset="UTF-8"');
    res.status(401).send('Invalid authentication header.');
    return;
  }

  const separatorIndex = decoded.indexOf(':');
  if (separatorIndex === -1) {
    res.setHeader('WWW-Authenticate', 'Basic realm="Helm OAuth Admin", charset="UTF-8"');
    res.status(401).send('Invalid credentials format.');
    return;
  }

  const user = decoded.slice(0, separatorIndex);
  const pass = decoded.slice(separatorIndex + 1);

  if (!safeEqual(user, config.adminUser) || !safeEqual(pass, config.adminPassword)) {
    res.setHeader('WWW-Authenticate', 'Basic realm="Helm OAuth Admin", charset="UTF-8"');
    res.status(401).send('Invalid credentials.');
    return;
  }

  next();
}
