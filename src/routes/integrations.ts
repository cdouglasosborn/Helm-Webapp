import { Router, type Request, type Response } from 'express';
import { config, renderEnvBadgeHtml } from '../config.js';
import {
  INTEGRATIONS,
  INTEGRATION_CATEGORIES,
  getCategoryMeta,
  getIntegrationBySlug,
  type IntegrationEntry,
} from '../data/integrations.js';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderSharedHeader(activePath: 'home' | 'integrations' | 'pricing'): string {
  const featuredIntegrations = [
    { slug: 'google-calendar', name: 'Google Calendar', badge: '2-Way' },
    { slug: 'outlook-calendar', name: 'Outlook Calendar', badge: '2-Way' },
    { slug: 'linear', name: 'Linear', badge: '2-Way' },
    { slug: 'slack', name: 'Slack', badge: 'Live Sync' },
    { slug: 'notion', name: 'Notion', badge: 'Search & Inbox' },
    { slug: 'todoist', name: 'Todoist', badge: '2-Way' },
    ...(config.enableRestrictedGoogleScopes
      ? [{ slug: 'gmail', name: 'Gmail', badge: '2-Way' }]
      : [{ slug: 'github', name: 'GitHub', badge: '2-Way' }]),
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
          <li><a href="/#meet-pip"${activePath === 'home' ? ' aria-current="page"' : ''}>Meet Pip</a></li>
          <li class="nav-dropdown">
            <button
              class="dropdown-trigger"
              type="button"
              aria-expanded="false"
              aria-controls="integrations-submenu"
              popovertarget="integrations-submenu"
              ${activePath === 'integrations' ? 'data-active="true"' : ''}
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
          <li><a href="/pricing"${activePath === 'pricing' ? ' aria-current="page"' : ''}>Pricing</a></li>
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

function renderIntegrationsIndexPage(): string {
  const categoryTabs = INTEGRATION_CATEGORIES.map(
    (cat) => `
      <button type="button" class="filter-chip" data-filter="${escapeHtml(cat.id)}">
        ${escapeHtml(cat.label)}
        <span class="chip-count">${INTEGRATIONS.filter((i) => i.category === cat.id).length}</span>
      </button>`,
  ).join('');

  const cardsHtml = INTEGRATIONS.map((item) => {
    const catMeta = getCategoryMeta(item.category);
    const isCasaGatedDisabled = Boolean(item.casaGated && !config.enableRestrictedGoogleScopes);
    const primaryBadge = isCasaGatedDisabled ? 'v1.1 (CASA-gated)' : item.capabilityBadge;
    const badges: string[] = [primaryBadge];
    if (item.capabilities.calendar && !primaryBadge.includes('Calendar')) badges.push('Calendar');
    if (item.capabilities.inbox && !primaryBadge.includes('Inbox')) badges.push('Inbox');
    if (item.capabilities.createLabel && badges.length < 3) {
      badges.push(`+ ${item.capabilities.createLabel}`);
    }

    return `
      <a
        href="/integrations/${escapeHtml(item.slug)}"
        class="int-card scroll-reveal"
        data-category="${escapeHtml(item.category)}"
        data-tier="${item.tier}"
        title="${escapeHtml(item.capabilityTooltip)}"
        data-search="${escapeHtml(`${item.name} ${item.tagline} ${catMeta.label} ${item.slashCommand} ${primaryBadge}`.toLowerCase())}"
      >
        <div class="int-card-top">
          <span class="int-monogram" style="--int-accent: ${escapeHtml(item.accent)}" aria-hidden="true">${escapeHtml(item.monogram)}</span>
          <span class="int-slash">${escapeHtml(item.slashCommand)}</span>
        </div>
        <h3>${escapeHtml(item.name)}</h3>
        <p>${escapeHtml(item.tagline)}</p>
        <div class="int-tags">
          ${badges.slice(0, 3).map((b) => `<span class="int-tag">${escapeHtml(b)}</span>`).join('')}
        </div>
      </a>`;
  }).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light" />
  <title>Integrations — Connect All 37 Tools to helm</title>
  <meta name="robots" content="index, follow" />
  <link rel="canonical" href="https://www.helmplanner.com/integrations" />
  <meta
    name="description"
    content="Explore all 37 official Helm integrations across Tasks & PM, Calendars, Comms, Docs & Files, CRM, and Zapier — with 2-way sync, unified search, and local or Cloud Sync."
  />
  <link rel="icon" type="image/svg+xml" href="/assets/helm-logo.svg" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@500;600&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap" onload="this.onload=null;this.rel='stylesheet'" />
  <noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@500;600&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap" /></noscript>
  <link rel="stylesheet" href="/styles.css?v=20261203" />
</head>
<body>
  ${renderSharedHeader('integrations')}

  <main>
    <section class="sub-hero">
      <div class="container">
        <div class="eyebrow">
          <span class="eyebrow-dot" aria-hidden="true"></span>
          ${config.enableRestrictedGoogleScopes ? '11' : '10'} Live 2-Way Integrations &middot; Search &amp; Inbox &middot; Zapier
        </div>
        <h1>All your tools. <span class="text-gold-fade">One clear plan.</span></h1>
        <p class="hero-sub">
          Pull tasks, emails, files, and meetings straight into one fast, offline-ready timeline across desktop, web, and mobile.
        </p>

        <div class="int-controls">
          <label class="int-search-wrap" for="integration-search">
            <span class="sr-only">Search 37 integrations</span>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <circle cx="11" cy="11" r="8"></circle>
              <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
            </svg>
            <input
              id="integration-search"
              type="search"
              placeholder="Search integrations (e.g. Linear, Slack, /gmail, CRM)..."
              autocomplete="off"
            />
          </label>
          <div class="filter-bar" role="group" aria-label="Filter integrations by category">
            <button type="button" class="filter-chip is-active" data-filter="all">
              All <span class="chip-count">${INTEGRATIONS.length}</span>
            </button>
            ${categoryTabs}
          </div>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="container">
        <div class="int-grid" id="integrations-grid">
          ${cardsHtml}
        </div>
        <p id="int-empty" class="int-empty" hidden>No integrations matched your search. Try another keyword or clear the filter.</p>
      </div>
    </section>

    <section class="section">
      <div class="container">
        <div class="cta-box centered">
          <h2>Bulletproof 2-way sync where it matters — Search &amp; Inbox across the rest</h2>
          <p>Start with Helm Free forever (no card required &mdash; 1 primary calendar + up to 2 read-only task imports), or try Helm Pro free for 30 days with all 37 integrations, 2-Way Sync on Tier 1 apps, inline + Create, Shield Mode, Cloud Sync V3, and Zapier automation.</p>
          <div class="hero-actions">
            <a href="/pricing" class="btn btn-primary">Compare Free vs. Pro</a>
            <a href="/#download" class="btn btn-secondary">Download Helm</a>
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

function renderIntegrationDetailPage(item: IntegrationEntry): string {
  const catMeta = getCategoryMeta(item.category);
  const isCasaGatedDisabled = Boolean(item.casaGated && !config.enableRestrictedGoogleScopes);
  const displayBadge = isCasaGatedDisabled ? 'v1.1 (CASA-gated)' : item.capabilityBadge;
  const related = INTEGRATIONS.filter(
    (other) => other.category === item.category && other.slug !== item.slug,
  ).slice(0, 4);

  const capabilityRows = [
    {
      label: 'Live Unified Search',
      supported: item.capabilities.search,
      detail: `Type ${item.slashCommand} in Ctrl+Space or ⌘K to search ${item.name} with hover previews.`,
    },
    {
      label: 'Universal Inbox Triage',
      supported: item.capabilities.inbox,
      detail: `Pull assigned or starred ${item.name} items into Helm’s Inbox and drag them onto Today.`,
    },
    {
      label: 'Calendar Timeline Sync',
      supported: item.capabilities.calendar,
      detail: item.capabilities.twoWaySync
        ? `Dated ${item.name} items display automatically on Helm’s 1-, 3-, 5-, and 7-day time-blocking grid.`
        : `Shows dated ${item.name} items read-only on Helm’s timeline. Edit dates directly in ${item.name}.`,
    },
    {
      label: '2-Way Completion Sync',
      supported: item.capabilities.twoWaySync,
      detail: item.capabilities.twoWaySync
        ? `Checking off a task in Helm syncs status back to ${item.name} automatically.`
        : `Edits made in Helm stay local so nothing overwrites your ${item.name} workspace.`,
    },
    {
      label: item.capabilities.createLabel ? `Inline + Create ${item.capabilities.createLabel}` : 'Inline Create',
      supported: item.capabilities.create,
      detail: item.capabilities.createLabel
        ? `Create a new ${item.name} ${item.capabilities.createLabel} directly from Helm’s Inbox without opening a browser tab.`
        : `Read-only integration focused on instant search and scheduling.`,
    },
  ];

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light" />
  <title>${escapeHtml(item.name)} + helm — Time-Blocking &amp; Focus Integration</title>
  <meta name="robots" content="index, follow" />
  <link rel="canonical" href="https://www.helmplanner.com/integrations/${escapeHtml(item.slug)}" />
  <meta
    name="description"
    content="${escapeHtml(item.tagline)} Connect ${escapeHtml(item.name)} to Helm — private on your computer or synced across devices with Cloud Sync."
  />
  <link rel="icon" type="image/svg+xml" href="/assets/helm-logo.svg" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@500;600&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap" onload="this.onload=null;this.rel='stylesheet'" />
  <noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@500;600&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap" /></noscript>
  <link rel="stylesheet" href="/styles.css?v=20261203" />
</head>
<body>
  ${renderSharedHeader('integrations')}

  <main>
    <section class="sub-hero int-detail-hero">
      <div class="container">
        <nav class="breadcrumb" aria-label="Breadcrumb">
          <a href="/integrations">All 37 Integrations</a>
          <span aria-hidden="true">/</span>
          <span>${escapeHtml(catMeta.label)}</span>
          <span aria-hidden="true">/</span>
          <span aria-current="page">${escapeHtml(item.name)}</span>
        </nav>

        <div class="int-detail-grid">
          <div class="int-detail-copy">
            <div class="int-pair-badges">
              <span class="pair-chip">
                <img src="/assets/helm-logo.svg" alt="" width="24" height="24" />
                <span>Helm</span>
              </span>
              <span class="pair-plus" aria-hidden="true">+</span>
              <span class="pair-chip">
                <span class="int-monogram sm" style="--int-accent: ${escapeHtml(item.accent)}" aria-hidden="true">${escapeHtml(item.monogram)}</span>
                <span>${escapeHtml(item.name)}</span>
              </span>
              <span class="int-tag" title="${escapeHtml(item.capabilityTooltip)}">${escapeHtml(displayBadge)}</span>
            </div>

            <h1>${escapeHtml(item.name)} <span class="text-gold-fade">for Helm.</span></h1>
            ${
              isCasaGatedDisabled
                ? `<p class="hero-sub left"><strong>v1.1 (CASA-gated):</strong> ${escapeHtml(item.name)} launches in Helm v1.1 after Google CASA verification so v1.0 stays fast and verified.</p>`
                : ''
            }
            <p class="hero-sub left">${escapeHtml(item.description)}</p>

            <ul class="detail-highlights">
              ${item.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}
            </ul>

            <div class="hero-actions left">
              <a href="/pricing" class="btn btn-primary">Start 30-Day Pro Trial</a>
              <a href="/#download" class="btn btn-secondary">Download Helm Free</a>
            </div>
            <p class="hero-meta left">
              Slash command: <code>${escapeHtml(item.slashCommand)} &lt;query&gt;</code> &middot; Private &amp; encrypted &middot; Works offline
            </p>
          </div>

          <div class="int-preview-card" aria-label="${escapeHtml(item.name)} workflow preview inside Helm">
            <div class="window-bar">
              <div class="traffic-lights" aria-hidden="true"><span></span><span></span><span></span></div>
              <div>Helm &middot; ${escapeHtml(item.name)} Connected</div>
              <div class="sync-pill" title="${escapeHtml(item.capabilityTooltip)}">${escapeHtml(displayBadge)}</div>
            </div>
            <div class="int-preview-body">
              <div class="cmd-bar-mock">
                <span class="cmd-kbd">⌘K</span>
                <span class="cmd-typed">${escapeHtml(item.slashCommand)} <span>${escapeHtml(item.sampleItem.title.split(' ').slice(0, 3).join(' '))}</span></span>
              </div>

              <div class="int-flow-step">
                <span class="flow-label">1. Pulled into Helm Inbox</span>
                <div class="mock-task-row active">
                  <span class="int-monogram xs" style="--int-accent: ${escapeHtml(item.accent)}" aria-hidden="true">${escapeHtml(item.monogram)}</span>
                  <div class="mock-task-text">
                    <strong>${escapeHtml(item.sampleItem.title)}</strong>
                    <span>${escapeHtml(item.sampleItem.meta)}</span>
                  </div>
                  <span class="mock-dur">${escapeHtml(item.sampleItem.duration)}</span>
                </div>
              </div>

              <div class="int-flow-arrow" aria-hidden="true">&darr; Drag onto Calendar or press S to Auto-Schedule</div>

              <div class="int-flow-step">
                <span class="flow-label">2. Time-Blocked &amp; Protected in Mini HUD</span>
                <div class="mock-block-focus">
                  <div class="mock-block-head">
                    <strong>${escapeHtml(item.sampleItem.title)}</strong>
                    <span class="shield-badge">Shield: ${escapeHtml(item.sampleItem.targetApp)}</span>
                  </div>
                  <div class="mock-block-sub">Mini Timer with Pip &middot; Focus ROI &middot; ${item.capabilities.twoWaySync ? `Auto-completes in ${escapeHtml(item.name)}` : 'Works offline'}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="container">
        <div class="section-header">
          <h2>What’s supported with ${escapeHtml(item.name)}</h2>
          <p>Fast, private, and ready offline — with optional Cloud Sync across your computers.</p>
        </div>

        <div class="cap-grid">
          ${capabilityRows
            .map(
              (cap) => `
            <article class="cap-card ${cap.supported ? 'is-supported' : 'is-na'} scroll-reveal">
              <div class="cap-status">${cap.supported ? 'Included' : 'Not applicable'}</div>
              <h3>${escapeHtml(cap.label)}</h3>
              <p>${escapeHtml(cap.detail)}</p>
            </article>`,
            )
            .join('')}
        </div>
      </div>
    </section>

    <section class="section">
      <div class="container">
        <div class="security-strip">
          <div>
            <h2>Private on your computer — or synced across devices.</h2>
            <p>
              Connect ${escapeHtml(item.name)} in one click from <strong>Settings &rarr; Integrations</strong>. Your account credentials stay encrypted, and you choose whether to keep everything local on your computer or turn on encrypted Cloud Sync across your Macs and PCs.
            </p>
          </div>
          <div class="security-meta">
            <div class="sec-pill"><strong>Free plan:</strong> 1 primary calendar + up to 2 read-only task imports</div>
            <div class="sec-pill pro"><strong>Helm Pro:</strong> All 37 apps + 2-Way Sync on Tier 1 &amp; Inline Create</div>
          </div>
        </div>
      </div>
    </section>

    ${
      related.length > 0
        ? `
    <section class="section">
      <div class="container">
        <div class="section-header">
          <h2>More ${escapeHtml(catMeta.label)} integrations</h2>
          <p>Combine ${escapeHtml(item.name)} with the rest of your stack in one calm workspace.</p>
        </div>
        <div class="int-grid related-grid">
          ${related
            .map(
              (rel) => `
            <a href="/integrations/${escapeHtml(rel.slug)}" class="int-card">
              <div class="int-card-top">
                <span class="int-monogram" style="--int-accent: ${escapeHtml(rel.accent)}" aria-hidden="true">${escapeHtml(rel.monogram)}</span>
                <span class="int-slash">${escapeHtml(rel.slashCommand)}</span>
              </div>
              <h3>${escapeHtml(rel.name)}</h3>
              <p>${escapeHtml(rel.tagline)}</p>
            </a>`,
            )
            .join('')}
        </div>
      </div>
    </section>`
        : ''
    }
  </main>

  ${renderSharedFooter()}
  <script type="module" src="/site.js?v=20261203" fetchpriority="low"></script>
</body>
</html>`;
}

export function createIntegrationsRouter(): Router {
  const router = Router();

  router.get('/', (_req: Request, res: Response) => {
    res.status(200).type('html').send(renderIntegrationsIndexPage());
  });

  router.get('/:slug', (req: Request, res: Response) => {
    const rawSlug = req.params['slug'];
    const slug = typeof rawSlug === 'string' ? rawSlug : '';
    const item = getIntegrationBySlug(slug);
    if (!item) {
      res.status(404).type('html').send(renderIntegrationsIndexPage());
      return;
    }
    res.status(200).type('html').send(renderIntegrationDetailPage(item));
  });

  return router;
}
