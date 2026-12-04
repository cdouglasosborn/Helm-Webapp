#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const websiteRoot = path.resolve(__dirname, '..');
const monorepoRoot = path.resolve(websiteRoot, '..');

execFileSync('pnpm', ['--filter', 'helm-app', 'build:web'], {
  cwd: monorepoRoot,
  stdio: 'inherit',
});
