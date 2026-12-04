import { Router, type Request, type Response } from 'express';
import { config, renderEnvBadgeHtml } from '../config.js';
import {
  COMPARISON_MATRIX,
  COMPETITORS,
  COMPETITOR_ORDER,
  getCompetitorBySlug,
  type CellSupport,
  type CompetitorId,
  type CompetitorProfile,
} from '../data/comparisons.js';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderSharedHeader(): string {
  const featuredIntegrations = [
    { slug: 'google-calendar', name: 'Google Calendar', badge: '2-Way' },
    { slug: 'linear', name: 'Linear', badge: '2-Way' },
    { slug: 'slack', name: 'Slack', badge: 'Focus Sync' },
    { slug: 'notion', name: 'Notion', badge: '2-Way' },
    { slug: 'todoist', name: 'Todoist', badge: '2-Way' },
    { slug: 'gmail', name: 'Gmail', badge: 'Inbox' },
    { slug: 'jira', name: 'Jira', badge: '2-Way' },
    { slug: 'zapier', name: 'Zapier', badge: 'Webhooks' },
  ];

  return `
  <header class="site-header" id="site-header">
    <div class="header-inner">
      <a href="/" class="brand-lockup" aria-label="helm home">
        <img src="/assets/helm-logo.svg" alt="" class="brand-wheel" width="28" height="28" />
        <span class="brand-wordmark-text">helm</span>
        ${renderEnvBadgeHtml(config.appEnv)}
      </a>

      <nav class="site-nav" aria-label="Primary">
        <button
          class="menu-button"
          type="button"
          popovertarget="site-menu"
          popovertargetaction="toggle"
          aria-controls="site-menu"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <line x1="4" y1="7" x2="20" y2="7"></line>
            <line x1="4" y1="12" x2="20" y2="12"></line>
            <line x1="4" y1="17" x2="20" y2="17"></line>
          </svg>
          <span>Menu</span>
        </button>

        <ul id="site-menu" class="site-menu" popover="auto">
          <li><a href="/#why-helm">Why Helm</a></li>
          <li><a href="/#meet-pip">Meet Pip</a></li>
          <li class="nav-dropdown">
            <button
              class="dropdown-trigger"
              type="button"
              aria-expanded="false"
              aria-controls="integrations-submenu"
              popovertarget="integrations-submenu"
            >
              <span>Integrations</span>
              <svg class="chevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="6 9 12 15 18 9"></polyline>
              </svg>
            </button>
            <ul id="integrations-submenu" class="dropdown-list">
              ${featuredIntegrations
                .map(
                  (item) =>
                    `<li><a href="/integrations/${item.slug}"><span>${escapeHtml(item.name)}</span><span class="nav-pill">${escapeHtml(item.badge)}</span></a></li>`,
                )
                .join('')}
              <li class="dropdown-divider"><a href="/integrations" class="dropdown-all">Browse all 37 integrations &rarr;</a></li>
            </ul>
          </li>
          <li><a href="/compare" aria-current="page">Compare</a></li>
          <li><a href="/pricing">Pricing</a></li>
          <li class="nav-login-item"><a href="/login" class="btn btn-secondary btn-sm">Login</a></li>
          <li class="nav-cta-item"><a href="/#download" class="btn btn-primary btn-sm">Download</a></li>
        </ul>
      </nav>
    </div>
  </header>`;
}

function renderSharedFooter(): string {
  return `
  <footer class="site-footer">
    <div class="container footer-grid footer-grid-5">
      <div class="footer-brand">
        <a href="/" class="brand-lockup sm" aria-label="helm home">
          <img src="/assets/helm-logo.svg" alt="" class="brand-wheel" width="24" height="24" />
          <span class="brand-wordmark-text">helm</span>
          ${renderEnvBadgeHtml(config.appEnv)}
        </a>
        <p class="footer-tagline">Plan your workday and protect your personal time across desktop, web, and mobile.</p>
      </div>
      <div class="footer-col">
        <h3>Product</h3>
        <ul>
          <li><a href="/#why-helm">Why Helm</a></li>
          <li><a href="/#meet-pip">Meet Pip</a></li>
          <li><a href="/pricing">Pricing &amp; 30-Day Trial</a></li>
          <li><a href="/#download">Download</a></li>
        </ul>
      </div>
      <div class="footer-col">
        <h3>Integrations</h3>
        <ul>
          <li><a href="/integrations/google-calendar">Google Calendar</a></li>
          <li><a href="/integrations/linear">Linear</a></li>
          <li><a href="/integrations/slack">Slack</a></li>
          <li><a href="/integrations/notion">Notion</a></li>
          <li><a href="/integrations">All 37 Integrations</a></li>
        </ul>
      </div>
      <div class="footer-col">
        <h3>Compare</h3>
        <ul>
          <li><a href="/compare">All Comparisons</a></li>
          <li><a href="/compare/sunsama">Helm vs. Sunsama</a></li>
          <li><a href="/compare/akiflow">Helm vs. Akiflow</a></li>
          <li><a href="/compare/motion">Helm vs. Motion</a></li>
        </ul>
      </div>
      <div class="footer-col">
        <h3>Trust &amp; Legal</h3>
        <ul>
          <li><a href="/contact">Contact Us</a></li>
          <li><a href="/support.html">Support Guide</a></li>
          <li><a href="/privacy.html">Privacy Policy</a></li>
          <li><a href="/terms.html">Terms of Service</a></li>
        </ul>
      </div>
    </div>
    <div class="container footer-bottom">
      <span>&copy; 2026 Helm Productivity &middot; Offline-ready &amp; local-first by default.</span>
      <span>Get more done. Enjoy your evenings.</span>
    </div>
    <div class="footer-watermark-wrap" aria-hidden="true">
      <div class="footer-watermark">helm</div>
    </div>
  </footer>`;
}

function renderStatusBadge(status: CellSupport, note?: string, isHelm = false): string {
  const icon =
    status === 'yes'
      ? `<span class="cmp-badge is-yes${isHelm ? ' is-helm' : ''}" role="img" aria-label="Included">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
        </span>`
      : `<span class="cmp-badge is-no" role="img" aria-label="Not included">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </span>`;

  const noteHtml = note ? `<span class="cmp-cell-note">${escapeHtml(note)}</span>` : '';
  return `<div class="cmp-cell-inner">${icon}${noteHtml}</div>`;
}

function renderCompetitorSwitcher(activeSlug: CompetitorId | 'all'): string {
  return `
    <nav class="cmp-switcher" aria-label="Compare Helm with other planners">
      <a href="/compare" class="cmp-pill${activeSlug === 'all' ? ' is-active' : ''}"${activeSlug === 'all' ? ' aria-current="page"' : ''}>
        All Planners
      </a>
      ${COMPETITOR_ORDER.map((id) => {
        const c = COMPETITORS[id];
        const isActive = activeSlug === id;
        return `<a href="/compare/${c.slug}" class="cmp-pill${isActive ? ' is-active' : ''}"${isActive ? ' aria-current="page"' : ''}>vs. ${escapeHtml(c.shortName)}</a>`;
      }).join('')}
    </nav>`;
}

function renderComparisonMatrixSection(focusCompetitor?: CompetitorId): string {
  const orderedCompetitors: CompetitorId[] = focusCompetitor
    ? [focusCompetitor, ...COMPETITOR_ORDER.filter((id) => id !== focusCompetitor)]
    : COMPETITOR_ORDER;

  const colVarsStyle = orderedCompetitors
    .map((id, idx) => `--cmp-label-${idx + 3}: "${COMPETITORS[id].shortName}";`)
    .join(' ');

  const headerCells = orderedCompetitors
    .map((id) => {
      const comp = COMPETITORS[id];
      const isFocused = focusCompetitor === id;
      return `
        <th scope="col" class="cmp-col-comp${isFocused ? ' is-focused-comp' : ''}">
          <a href="/compare/${comp.slug}" class="cmp-comp-head">
            <span class="cmp-comp-logo" style="--comp-accent: ${escapeHtml(comp.accent)}" aria-hidden="true">${escapeHtml(comp.monogram)}</span>
            <span class="cmp-comp-name">${escapeHtml(comp.shortName)}</span>
            <span class="cmp-comp-price">${escapeHtml(comp.priceLabel)}</span>
          </a>
        </th>`;
    })
    .join('');

  const rowsHtml = COMPARISON_MATRIX.map((row) => {
    const compCells = orderedCompetitors
      .map((id) => {
        const cell = row.competitors[id];
        const isFocused = focusCompetitor === id;
        return `<td class="cmp-col-comp${isFocused ? ' is-focused-comp' : ''}">${renderStatusBadge(cell.status, cell.note, false)}</td>`;
      })
      .join('');

    return `
      <tr>
        <th scope="row" class="cmp-col-feature">
          <span class="cmp-feature-name">${escapeHtml(row.feature)}</span>
          <span class="cmp-feature-detail">${escapeHtml(row.detail)}</span>
        </th>
        <td class="cmp-col-helm">${renderStatusBadge(row.helm.status, row.helm.note, true)}</td>
        ${compCells}
      </tr>`;
  }).join('');

  const bannerCopy = focusCompetitor
    ? `Switch from ${COMPETITORS[focusCompetitor].name} in 3 minutes — start free forever, try Helm Pro for 30 days, or lock in Founding Member ($79/yr).`
    : 'Start free forever — or try Helm Pro free for 30 days ($9/mo annual, $12/mo monthly, or $79/yr Founding Member).';

  return `
    <div class="cmp-card scroll-reveal">
      <div
        tabindex="0"
        role="region"
        aria-labelledby="cmp-matrix-caption"
        class="cmp-table-scroll"
      >
        <table class="cmp-matrix-table" style="--cmp-label-2: &quot;Helm&quot;; ${colVarsStyle}">
          <caption id="cmp-matrix-caption" class="sr-only">
            Feature comparison between Helm and ${orderedCompetitors.map((id) => COMPETITORS[id].name).join(', ')}
          </caption>
          <thead>
            <tr>
              <th scope="col" class="cmp-col-feature cmp-corner-th">
                <span class="sr-only">Capability</span>
              </th>
              <th scope="col" class="cmp-col-helm">
                <div class="cmp-helm-head">
                  <div class="cmp-helm-brand">
                    <img src="/assets/helm-logo.svg" alt="" width="24" height="24" />
                    <span class="cmp-helm-wordmark">helm</span>
                  </div>
                  <span class="cmp-helm-price">Free / $9/mo</span>
                </div>
              </th>
              ${headerCells}
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
      </div>

      <div class="cmp-card-banner">
        <div class="cmp-banner-copy">
          <span class="cmp-banner-kicker">Calm Focus OS &middot; Mac, Windows &amp; Linux</span>
          <p>${escapeHtml(bannerCopy)}</p>
        </div>
        <div class="cmp-banner-actions">
          <a href="/#download" class="cmp-banner-btn">Download Helm Free</a>
          <a href="/pricing" class="cmp-banner-link">Compare Free vs. Pro &rarr;</a>
        </div>
      </div>
    </div>`;
}

function renderCompareHubPage(): string {
  const cardsHtml = COMPETITOR_ORDER.map((id) => {
    const comp = COMPETITORS[id];
    return `
      <a href="/compare/${comp.slug}" class="cmp-hub-card scroll-reveal">
        <div class="cmp-hub-card-top">
          <span class="cmp-comp-logo lg" style="--comp-accent: ${escapeHtml(comp.accent)}" aria-hidden="true">${escapeHtml(comp.monogram)}</span>
          <span class="cmp-price-pill">${escapeHtml(comp.priceLabel)}</span>
        </div>
        <h3>Helm vs. ${escapeHtml(comp.name)}</h3>
        <p>${escapeHtml(comp.tagline)}</p>
        <span class="cmp-hub-link">Read full breakdown &rarr;</span>
      </a>`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light" />
  <title>Compare helm — Helm vs. Sunsama, Akiflow, Motion, Reclaim.ai &amp; Todoist</title>
  <meta name="robots" content="index, follow" />
  <link rel="canonical" href="https://www.helmplanner.com/compare" />
  <meta
    name="description"
    content="See how Helm compares to Sunsama, Akiflow, Motion, Reclaim.ai, and Todoist across local-first privacy, 37 integrations, active distraction blocking, AI co-pilots, and pricing."
  />
  <link rel="icon" type="image/svg+xml" href="/assets/helm-logo.svg" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@500;600&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap" onload="this.onload=null;this.rel='stylesheet'" />
  <noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@500;600&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap" /></noscript>
  <link rel="stylesheet" href="/styles.css?v=20261203" />
</head>
<body>
  ${renderSharedHeader()}

  <main>
    <section class="cmp-hero-stage">
      <div class="container">
        <div class="cmp-hero-header">
          <span class="eyebrow"><span class="eyebrow-dot" aria-hidden="true"></span>Compare</span>
          <h1 class="editorial-display">Get more done. <span class="text-gold-fade">Skip the $20/mo tax.</span></h1>
          <p class="cmp-hero-sub">
            Compare Helm across offline-ready speed, 37 integrations, active Chrome &amp; iPhone distraction blocking, and fair pricing starting at $0 forever.
          </p>
          ${renderCompetitorSwitcher('all')}
        </div>

        ${renderComparisonMatrixSection()}
      </div>
    </section>

    <section class="section">
      <div class="container">
        <div class="section-header centered scroll-reveal">
          <span class="section-eyebrow">Why teams &amp; makers switch</span>
          <h2 class="editorial-heading">Three things you only get in Helm</h2>
          <p>Built from the ground up as an OS-native Focus workspace — not another cloud to-do tab.</p>
        </div>

        <div class="cmp-pillars-grid">
          <article class="cmp-pillar-card scroll-reveal">
            <span class="cmp-pillar-tag">Privacy &amp; Speed</span>
            <h3>100% Local Database</h3>
            <p>Your tasks, calendar blocks, and focus stats live on your machine and work offline instantly. Turn on optional AES-256-GCM encrypted Cloud Sync whenever you want cross-device sync.</p>
          </article>
          <article class="cmp-pillar-card scroll-reveal">
            <span class="cmp-pillar-tag">Active Focus Protection</span>
            <h3>Shield Mode &amp; Sad Pip Browser Guard</h3>
            <p>Planning is half the battle. Helm detects macOS app drift from your <code>#TargetApp</code> and pairs with our Chrome/Firefox/Safari extension to hide social feeds and gently steer you back.</p>
          </article>
          <article class="cmp-pillar-card scroll-reveal">
            <span class="cmp-pillar-tag">Zero Lock-In</span>
            <h3>37 Integrations &amp; Optional AI</h3>
            <p>Search tasks, 37 connected apps, Mac apps, local files, and open browser tabs from one <code>⌘K</code> bar — and connect Gemini, ChatGPT, or Claude if you want AI (or leave it off).</p>
          </article>
        </div>
      </div>
    </section>

    <section class="section" style="padding-block-start: 0.5rem">
      <div class="container">
        <div class="section-header centered scroll-reveal">
          <span class="section-eyebrow">Head-to-head breakdowns</span>
          <h2 class="editorial-heading">Dive deeper into each comparison</h2>
        </div>
        <div class="cmp-hub-grid">
          ${cardsHtml}
        </div>
      </div>
    </section>
  </main>

  ${renderSharedFooter()}
  <script type="module" src="/site.js?v=20261203" fetchpriority="low"></script>
</body>
</html>`;
}

function renderCompetitorDetailPage(comp: CompetitorProfile): string {
  const diffCardsHtml = comp.keyDifferences
    .map(
      (diff) => `
      <article class="cmp-diff-card scroll-reveal">
        <h3>${escapeHtml(diff.title)}</h3>
        <div class="cmp-diff-columns">
          <div class="cmp-diff-side is-helm">
            <span class="cmp-diff-label">
              <img src="/assets/helm-logo.svg" alt="" width="16" height="16" />
              Helm
            </span>
            <p>${escapeHtml(diff.helmPoint)}</p>
          </div>
          <div class="cmp-diff-side is-comp">
            <span class="cmp-diff-label">${escapeHtml(comp.name)}</span>
            <p>${escapeHtml(diff.competitorPoint)}</p>
          </div>
        </div>
      </article>`,
    )
    .join('');

  const migrationHtml = comp.migrationSteps
    .map(
      (step) => `
      <article class="cmp-step-card scroll-reveal">
        <span class="cmp-step-num">${escapeHtml(step.step)}</span>
        <h3>${escapeHtml(step.title)}</h3>
        <p>${escapeHtml(step.body)}</p>
      </article>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light" />
  <title>${escapeHtml(comp.heroTitle)} — Calm Local-First Alternative to ${escapeHtml(comp.name)}</title>
  <meta name="robots" content="index, follow" />
  <link rel="canonical" href="https://www.helmplanner.com/compare/${escapeHtml(comp.slug)}" />
  <meta
    name="description"
    content="${escapeHtml(comp.heroSubtitle)}"
  />
  <link rel="icon" type="image/svg+xml" href="/assets/helm-logo.svg" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@500;600&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap" onload="this.onload=null;this.rel='stylesheet'" />
  <noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@500;600&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap" /></noscript>
  <link rel="stylesheet" href="/styles.css?v=20261203" />
</head>
<body>
  ${renderSharedHeader()}

  <main>
    <section class="cmp-hero-stage">
      <div class="container">
        <div class="cmp-hero-header">
          <span class="eyebrow"><span class="eyebrow-dot" aria-hidden="true"></span>Compare &middot; ${escapeHtml(comp.heroTitle)}</span>
          <h1 class="editorial-display">Helm vs. <span class="text-gold-fade">${escapeHtml(comp.name)}.</span></h1>
          <p class="cmp-hero-sub">${escapeHtml(comp.heroSubtitle)}</p>
          <div class="cmp-hero-ctas">
            <a href="/#download" class="btn btn-primary">Download Helm Free</a>
            <a href="/pricing" class="btn btn-secondary">Start 30-Day Pro Trial</a>
          </div>
          ${renderCompetitorSwitcher(comp.slug)}
        </div>

        ${renderComparisonMatrixSection(comp.slug)}
      </div>
    </section>

    <section class="section">
      <div class="container">
        <div class="cmp-verdict-box scroll-reveal">
          <div class="cmp-verdict-copy">
            <span class="section-eyebrow">The short version</span>
            <h2 class="editorial-heading">${escapeHtml(comp.verdictTitle)}</h2>
            <p>${escapeHtml(comp.verdictBody)}</p>
          </div>
          <div class="cmp-price-compare">
            <div class="cmp-price-row is-helm">
              <div>
                <strong>Helm Free &amp; Pro</strong>
                <span>Free forever · Pro $9/mo annual (30-day trial)</span>
              </div>
              <span class="cmp-price-figure">$0–$9<small>/mo</small></span>
            </div>
            <div class="cmp-price-row">
              <div>
                <strong>${escapeHtml(comp.name)}</strong>
                <span>${escapeHtml(comp.priceSub)}</span>
              </div>
              <span class="cmp-price-figure is-muted">${escapeHtml(comp.priceLabel)}</span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="section" style="padding-block-start: 0.5rem">
      <div class="container">
        <div class="section-header centered scroll-reveal">
          <span class="section-eyebrow">Side-by-side</span>
          <h2 class="editorial-heading">Where Helm &amp; ${escapeHtml(comp.name)} differ most</h2>
        </div>

        <div class="cmp-diff-grid">
          ${diffCardsHtml}
        </div>
      </div>
    </section>

    <section class="section" style="padding-block-start: 0.5rem">
      <div class="container">
        <div class="cmp-fit-grid">
          <article class="cmp-fit-card is-helm scroll-reveal">
            <h3>Choose Helm if&hellip;</h3>
            <ul>
              ${comp.chooseHelmIf.map((point) => `<li>${escapeHtml(point)}</li>`).join('')}
            </ul>
          </article>
          <article class="cmp-fit-card scroll-reveal">
            <h3>Choose ${escapeHtml(comp.name)} if&hellip;</h3>
            <ul>
              ${comp.chooseCompetitorIf.map((point) => `<li>${escapeHtml(point)}</li>`).join('')}
            </ul>
          </article>
        </div>
      </div>
    </section>

    <section class="section" style="padding-block-start: 0.5rem">
      <div class="container">
        <div class="section-header centered scroll-reveal">
          <span class="section-eyebrow">Zero-friction switch</span>
          <h2 class="editorial-heading">Try Helm alongside ${escapeHtml(comp.name)} in 3 minutes</h2>
        </div>
        <div class="cmp-steps-grid">
          ${migrationHtml}
        </div>
      </div>
    </section>

    <section class="section" style="padding-block-start: 0.5rem">
      <div class="container">
        <div class="cta-box">
          <span data-pip-slot="cta" data-pip-mood="celebrate" data-pip-size="108"></span>
          <div>
            <h2 class="editorial-heading">Ready for calmer, protected workdays?</h2>
            <p>Start with Helm Free forever (no card required), or try Helm Pro free for 30 days across macOS, Windows, and Linux.</p>
            <div class="hero-actions">
              <a href="/#download" class="btn btn-primary">Download Helm Free</a>
              <a href="/pricing" class="btn btn-secondary">Compare Free vs. Pro</a>
            </div>
          </div>
        </div>
      </div>
    </section>
  </main>

  ${renderSharedFooter()}
  <script type="module" src="/site.js?v=20261203" fetchpriority="low"></script>
</body>
</html>`;
}

export function createCompareRouter(): Router {
  const router = Router();

  router.get('/', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.status(200).type('html').send(renderCompareHubPage());
  });

  router.get('/:slug', (req: Request, res: Response) => {
    const slug = String(req.params.slug ?? '').trim();
    const competitor = getCompetitorBySlug(slug);
    if (!competitor) {
      res.redirect(302, '/compare');
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.status(200).type('html').send(renderCompetitorDetailPage(competitor));
  });

  return router;
}
