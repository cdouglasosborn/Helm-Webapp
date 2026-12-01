import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../app.js';
import {
  injectSocialProofHtml,
  renderSocialProofSection,
  testimonials,
  type Testimonial,
} from '../data/testimonials.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const indexHtmlPath = path.resolve(__dirname, '../../public/index.html');

function httpGet(port: number, reqPath: string): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method: 'GET' }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

describe('APO-19: Zero-fake-data Social Proof & Free vs. Pro clarity', () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
  });

  it('keeps testimonials array empty by default and renders the Founder Note fallback', () => {
    assert.equal(testimonials.length, 0);

    const html = renderSocialProofSection(testimonials);
    assert.match(html, /Founder Note/);
    assert.match(html, /Why we built Helm\./);
    assert.match(html, /Share feedback or early-access story/);
    assert.doesNotMatch(html, /testimonial-card/);
  });

  it('renders a 2- or 3-card testimonial grid with escaped content when testimonials are present', () => {
    const twoItems: Testimonial[] = [
      {
        quote: 'Calm planning that <actually> finishes at 5pm.',
        authorName: 'Alex Rivera',
        role: 'Staff Engineer',
        company: 'Northstar',
      },
      {
        quote: 'Local SQLite & fast rapid-add without cloud clutter.',
        authorName: 'Sam Patel',
        role: 'Product Designer',
        company: 'Fieldwork',
      },
    ];

    const twoHtml = renderSocialProofSection(twoItems);
    assert.match(twoHtml, /testimonials-grid testimonials-grid--2/);
    assert.match(twoHtml, /&lt;actually&gt;/);
    assert.match(twoHtml, /Alex Rivera/);
    assert.match(twoHtml, /Staff Engineer &middot; Northstar/);
    assert.match(twoHtml, /Sam Patel/);
    assert.doesNotMatch(twoHtml, /Share feedback or early-access story/);

    const threeItems: Testimonial[] = [
      ...twoItems,
      {
        quote: 'Browser Guard stopped my afternoon drift.',
        authorName: 'Jordan Lee',
        role: 'Founder',
        company: 'Harbor Labs',
      },
    ];
    const threeHtml = renderSocialProofSection(threeItems);
    assert.match(threeHtml, /class="testimonials-grid"/);
    assert.doesNotMatch(threeHtml, /testimonials-grid--2/);
    assert.match(threeHtml, /Jordan Lee/);
    assert.match(threeHtml, /Founder &middot; Harbor Labs/);
  });

  it('injects social proof cleanly into public/index.html markers', () => {
    const rawHtml = fs.readFileSync(indexHtmlPath, 'utf8');
    const injected = injectSocialProofHtml(rawHtml, [
      {
        quote: 'Focused workdays without tab chaos.',
        authorName: 'Taylor Chen',
        role: 'Designer',
        company: 'Studio K',
      },
      {
        quote: 'Keyboard-first planning in seconds.',
        authorName: 'Morgan Blake',
        role: 'Engineer',
        company: 'Anchor',
      },
    ]);

    assert.match(injected, /Taylor Chen/);
    assert.match(injected, /Morgan Blake/);
    assert.doesNotMatch(injected, /Founder Note/);
  });

  it('serves homepage with APO-44 pricing, Free vs. Pro clarity, and zero legacy drift', async () => {
    const app = createApp();
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    servers.push(server);

    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    const res = await httpGet(address.port, '/');
    assert.equal(res.statusCode, 200);

    // Pricing heading and APO-44 prices (GBP inc. VAT + USD + Founding Member)
    assert.match(res.body, /<h2[^>]*>Simple, honest pricing<\/h2>/);
    assert.match(res.body, /£0 \/ \$0/);
    assert.match(res.body, /£9/);
    assert.match(res.body, /£84\/yr/);
    assert.match(res.body, /£7\/mo/);
    assert.match(res.body, /£64\/yr/);
    assert.match(res.body, /\$12\/mo/);
    assert.match(res.body, /\$108\/yr/);
    assert.match(res.body, /\$9\/mo/);
    assert.match(res.body, /\$79\/yr/);
    assert.match(res.body, /30-day free trial, no card upfront/i);
    assert.match(res.body, /Download Helm for Free/);

    // Free & Pro tier boundaries from APO-19 / APO-44
    assert.match(res.body, /1-Day &amp; 3-Day/);
    assert.match(res.body, /1 primary calendar/);
    assert.match(res.body, /2 read-only task imports/);
    assert.match(res.body, /Single-task Voice Capture/i);
    assert.match(res.body, /TopBar &amp; Wrap-Up/);
    assert.match(res.body, /Browser Guard scheduling/);
    assert.match(res.body, /Sad Pip/);
    assert.match(res.body, /Local SQLite storage/);

    assert.match(res.body, /5-Day &amp; 7-Day/);
    assert.match(res.body, /2-Way Sync/);
    assert.match(res.body, /Slack Focus Status/);
    assert.match(res.body, /Zapier/);
    assert.match(res.body, /Encrypted Cross-Device Cloud Sync V3/);
    assert.match(res.body, /1-click Auto Add/);
    assert.match(res.body, /Shield Mode/);
    assert.match(res.body, /Calm Mode/);
    assert.match(res.body, /Captain(&rsquo;|')s Lockdown/);
    assert.match(res.body, /Weekly Patterns/);
    assert.match(res.body, /Quarterly Seasons/);
    assert.match(res.body, /BYOK AI Workflows/);
    assert.match(res.body, /Multi-Task Voice Brain-Dump/);
    assert.match(res.body, /Local MCP Server/);

    // Zero legacy "3 two-way integrations in Free" drift
    assert.doesNotMatch(res.body, /3 connected apps with 2-way sync/i);
    assert.doesNotMatch(res.body, /3 connected integrations with 2-way sync/i);
    assert.doesNotMatch(res.body, /3 two-way integrations/i);

    // Founder Note active by default (zero fake quotes)
    assert.match(res.body, /Founder Note/);
    assert.match(res.body, /Share feedback or early-access story/);
    assert.doesNotMatch(res.body, /testimonial-card/);
  });
});
