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

  it('keeps testimonials array empty by default and renders the Founder Note fallback with social media share buttons', () => {
    assert.equal(testimonials.length, 0);

    const html = renderSocialProofSection(testimonials);
    assert.match(html, /Founder Note/);
    assert.match(html, /Why we built Helm\./);
    assert.match(html, /Share on social media/);
    assert.match(html, /x\.com\/intent\/post/);
    assert.match(html, /linkedin\.com\/sharing\/share-offsite/);
    assert.match(html, /reddit\.com\/submit/);
    assert.match(html, /bsky\.app\/intent\/compose/);
    assert.match(html, /threads\.net\/intent\/post/);
    assert.match(html, /facebook\.com\/sharer\/sharer\.php/);
    assert.match(html, /Copy post/);
    assert.doesNotMatch(html, /support@helmplanner\.com/i);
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
        quote: 'Local Database & fast rapid-add without cloud clutter.',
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
    assert.doesNotMatch(twoHtml, /Share on social media/);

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

  it('serves focused Luminous Paper homepage without pricing table and dedicated /pricing with APO-44 Free vs. Pro clarity', async () => {
    const app = createApp();
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    servers.push(server);

    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    const res = await httpGet(address.port, '/');
    assert.equal(res.statusCode, 200);

    // Finalized Hero H1, Subhead & Micro-line (Pricing table moved off homepage onto /pricing)
    assert.match(res.body, /Get more done\./);
    assert.match(res.body, /Enjoy your evenings\./);
    assert.match(
      res.body,
      /Plan your workday and protect your personal time in one fast, offline-ready workspace across desktop, web, and mobile\./,
    );
    assert.match(res.body, /Free forever with 30-day Pro trial/);
    assert.doesNotMatch(res.body, /id="home-free-price"/);
    assert.match(res.body, /href="\/pricing"[^>]*>Pricing<\/a>/);
    assert.match(res.body, /id="iphone-add-task-btn"/);
    assert.match(res.body, /id="toggleFlowBtn"/);

    // Top menu order (Why Helm before Meet Pip) & Login button
    const whyIdx = res.body.indexOf('href="#why-helm">Why Helm');
    const pipIdx = res.body.indexOf('href="#meet-pip">Meet Pip');
    assert.ok(whyIdx !== -1 && pipIdx !== -1 && whyIdx < pipIdx, 'Why Helm must appear before Meet Pip in top menu');
    assert.match(res.body, /href="\/login"[^>]*>Login<\/a>/);

    // Zero removed terms across homepage (calm planner, SQLite, BYOK, .ics, legacy 3 two-way integrations)
    assert.doesNotMatch(res.body, /calm planner/i);
    assert.doesNotMatch(res.body, /sqlite/i);
    assert.doesNotMatch(res.body, /\bbyok\b/i);
    assert.doesNotMatch(res.body, /\.ics/i);
    assert.doesNotMatch(res.body, /3 connected apps with 2-way sync/i);
    assert.doesNotMatch(res.body, /3 connected integrations with 2-way sync/i);
    assert.doesNotMatch(res.body, /3 two-way integrations/i);

    // Founder Note active by default with Social Media share buttons & zero support@helmplanner.com
    assert.match(res.body, /Founder Note/);
    assert.match(res.body, /Share on social media/);
    assert.match(res.body, /href="\/contact"/);
    assert.doesNotMatch(res.body, /support@helmplanner\.com/i);
    assert.doesNotMatch(res.body, /testimonial-card/);

    // Dedicated /pricing page retains full Free vs. Pro clarity & Founding Member offer
    const pricingRes = await httpGet(address.port, '/pricing');
    assert.equal(pricingRes.statusCode, 200);
    assert.match(pricingRes.body, /id="free-price-amount">\$0<\/span>/);
    assert.match(pricingRes.body, /id="pro-price-amount">\$9<\/span>/);
    assert.match(pricingRes.body, /\$108\/year/);
    assert.match(pricingRes.body, /\$79\/yr/);
    assert.match(pricingRes.body, /id="founding-offer-banner"/);
    assert.match(pricingRes.body, /Founding Member Annual/);
    assert.match(pricingRes.body, /Claim Founding Offer/);
    assert.match(pricingRes.body, /href="\/billing\?interval=founding"/);
    assert.match(pricingRes.body, /1-Day &amp; 3-Day/);
    assert.match(pricingRes.body, /1 primary calendar/);
    assert.match(pricingRes.body, /2 read-only task imports/);
    assert.match(pricingRes.body, /Single-task Voice Capture/i);
    assert.match(pricingRes.body, /Sad Pip/);
    assert.match(pricingRes.body, /Mobile Companion App/);
    assert.match(pricingRes.body, /5-Day &amp; 7-Day/);
    assert.match(pricingRes.body, /2-Way Sync/);
    assert.match(pricingRes.body, /Encrypted Cloud Sync V3/);
    assert.match(pricingRes.body, /Shield Mode/);
    assert.match(pricingRes.body, /Calm Mode/);
    assert.match(pricingRes.body, /Captain(&rsquo;|')s\s+Lockdown/);
    assert.match(pricingRes.body, /Weekly Patterns/);
    assert.match(pricingRes.body, /Quarterly Seasons/);
    assert.match(pricingRes.body, /AI Workflows/);
    assert.match(pricingRes.body, /Local MCP Server/);
    assert.doesNotMatch(pricingRes.body, /calm planner/i);
    assert.doesNotMatch(pricingRes.body, /sqlite/i);
  });

  it('serves /contact with hCaptcha, removes support@helmplanner.com sitewide, and verifies hCaptcha on POST /api/contact', async () => {
    const stored: Array<{ name: string; email: string; topic: string; message: string }> = [];
    const app = createApp({
      contactDeps: {
        hcaptchaSiteKey: 'test-site-key-123',
        hcaptchaSecretKey: 'test-secret-key-456',
        verifyHCaptcha: async ({ token }) => ({
          success: token === 'valid-hcaptcha-token',
          ...(token === 'valid-hcaptcha-token' ? {} : { errorCodes: ['invalid-input-response'] }),
        }),
        storeSubmission: async (record) => {
          stored.push(record);
        },
      },
    });
    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    servers.push(server);

    const address = server.address();
    assert.ok(address && typeof address !== 'string');

    // Verify /contact page renders hCaptcha widget with injected sitekey and no support@helmplanner.com across pages
    const contactPage = await httpGet(address.port, '/contact');
    assert.equal(contactPage.statusCode, 200);
    assert.match(contactPage.body, /js\.hcaptcha\.com\/1\/api\.js/);
    assert.match(contactPage.body, /class="h-captcha"[^>]*data-sitekey="test-site-key-123"/);

    for (const checkPath of ['/', '/pricing', '/support.html', '/terms.html', '/privacy.html', '/compare', '/integrations', '/contact']) {
      const pageRes = await httpGet(address.port, checkPath);
      assert.equal(pageRes.statusCode, 200, `Expected 200 on ${checkPath}`);
      assert.doesNotMatch(pageRes.body, /support@helmplanner\.com/i, `Found removed support@helmplanner.com on ${checkPath}`);
      assert.match(pageRes.body, /\/contact/, `Expected Contact Us link on ${checkPath}`);
    }

    function httpPostJson(
      reqPath: string,
      payload: Record<string, unknown>,
    ): Promise<{ statusCode: number; body: Record<string, unknown> }> {
      return new Promise((resolve, reject) => {
        const raw = JSON.stringify(payload);
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port: address && typeof address !== 'string' ? address.port : 0,
            path: reqPath,
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
              'Content-Length': Buffer.byteLength(raw),
            },
          },
          (postRes) => {
            const chunks: Buffer[] = [];
            postRes.on('data', (chunk: Buffer) => chunks.push(chunk));
            postRes.on('end', () => {
              resolve({
                statusCode: postRes.statusCode ?? 0,
                body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>,
              });
            });
          },
        );
        req.on('error', reject);
        req.write(raw);
        req.end();
      });
    }

    // 1. Missing hCaptcha token -> 400 captcha_required
    const missingCaptcha = await httpPostJson('/api/contact', {
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      topic: 'support',
      message: 'Question about connecting Linear two-way sync.',
    });
    assert.equal(missingCaptcha.statusCode, 400);
    assert.equal(missingCaptcha.body.error, 'captcha_required');

    // 2. Invalid hCaptcha token -> 400 captcha_failed
    const badCaptcha = await httpPostJson('/api/contact', {
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      topic: 'support',
      message: 'Question about connecting Linear two-way sync.',
      hCaptchaToken: 'wrong-token',
    });
    assert.equal(badCaptcha.statusCode, 400);
    assert.equal(badCaptcha.body.error, 'captcha_failed');

    // 3. Valid hCaptcha token -> 200 ok & stored
    const okRes = await httpPostJson('/api/contact', {
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      topic: 'billing',
      message: 'Excited to claim the Founding Member offer!',
      hCaptchaToken: 'valid-hcaptcha-token',
    });
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.body.ok, true);
    assert.equal(stored.length, 1);
    assert.equal(stored[0]?.email, 'ada@example.com');
    assert.equal(stored[0]?.topic, 'billing');
  });
});
