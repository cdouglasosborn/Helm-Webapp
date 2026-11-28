import { getFreshWebIdToken } from '/firebase-web-auth.js?v=20261131';

// Progressive enhancement for Helm Website:
// 1. Responsive Navbar (modern-web-guidance: navbar)
// 2. Interactive Hero Showcase Tabs + live Rapid-Add & Mini HUD animation (modern-web-guidance: tabs)
// 3. Scroll-driven animation fallback (modern-web-guidance: scroll-entry-exit-effects)
// 4. Integrations live search & category filter
// 5. Pricing page Monthly/Annual toggle + Stripe Checkout

if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
  import('https://unpkg.com/@oddbird/popover-polyfill@latest/dist/popover.min.js').catch(() => {});
}

if (!Object.hasOwn(HTMLElement.prototype, 'focusGroup')) {
  import('https://unpkg.com/@microsoft/focusgroup-polyfill@latest/dist/index.js')
    .then((mod) => mod?.polyfill?.())
    .catch(() => {});
}

function initResponsiveNavbar() {
  const header = document.getElementById('site-header');
  if (!header) return;
  const inner = header.querySelector('.header-inner');
  const menu = document.getElementById('site-menu');
  const dropdownItem = header.querySelector('.nav-dropdown');
  const trigger = header.querySelector('.dropdown-trigger');
  const submenu = document.getElementById('integrations-submenu');
  if (!inner || !menu) return;

  let lastMeasuredHeaderWidth = 0;
  let hoverPreviewed = false;

  function syncLayout() {
    const isCurrentlyWide = header.classList.contains('is-wide');
    const currentWidth = header.clientWidth;

    if (!isCurrentlyWide && currentWidth <= lastMeasuredHeaderWidth) {
      return;
    }
    lastMeasuredHeaderWidth = currentWidth;

    const wasMenuOpen = menu.matches(':popover-open, .\\:popover-open');
    header.classList.add('is-measuring', 'is-wide');
    menu.removeAttribute('popover');

    const fitsInline = inner.scrollWidth <= inner.clientWidth;
    header.classList.toggle('is-wide', fitsInline);

    if (fitsInline) {
      menu.removeAttribute('popover');
      if (submenu && trigger) {
        submenu.setAttribute('popover', 'auto');
        submenu.hidden = false;
        trigger.setAttribute('aria-expanded', 'false');
      }
    } else {
      menu.setAttribute('popover', 'auto');
      if (submenu && trigger) {
        submenu.removeAttribute('popover');
        submenu.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
      }
      if (wasMenuOpen && typeof menu.showPopover === 'function') {
        try {
          menu.showPopover();
        } catch {
          // Ignore if already open
        }
      }
    }

    requestAnimationFrame(() => header.classList.remove('is-measuring'));
  }

  if (trigger && submenu && dropdownItem) {
    trigger.addEventListener('click', (event) => {
      const isWide = header.classList.contains('is-wide');
      if (!isWide) {
        const nextHidden = !submenu.hidden;
        submenu.hidden = nextHidden;
        trigger.setAttribute('aria-expanded', String(!nextHidden));
        return;
      }
      if (hoverPreviewed) {
        hoverPreviewed = false;
        event.preventDefault();
      }
    });

    submenu.addEventListener('toggle', (event) => {
      const isOpen = event.newState === 'open';
      trigger.setAttribute('aria-expanded', String(isOpen));
      if (!isOpen) hoverPreviewed = false;

      if (isOpen && !CSS.supports('position-area', 'block-end')) {
        const rect = trigger.getBoundingClientRect();
        const size = submenu.getBoundingClientRect();
        let top = rect.bottom + 8;
        if (top + size.height > window.innerHeight) {
          top = Math.max(8, rect.top - size.height - 8);
        }
        const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - size.width - 8));
        submenu.style.top = `${top}px`;
        submenu.style.left = `${left}px`;
      }
    });

    dropdownItem.addEventListener('pointerenter', (event) => {
      if (
        !header.classList.contains('is-wide') ||
        event.pointerType === 'touch' ||
        !window.matchMedia('(hover: hover)').matches
      ) {
        return;
      }
      if (!submenu.matches(':popover-open, .\\:popover-open') && typeof submenu.showPopover === 'function') {
        hoverPreviewed = true;
        try {
          submenu.showPopover({ source: trigger });
        } catch {
          try {
            submenu.showPopover();
          } catch {
            // Ignore
          }
        }
      }
    });

    dropdownItem.addEventListener('pointerleave', () => {
      if (hoverPreviewed && typeof submenu.hidePopover === 'function') {
        hoverPreviewed = false;
        try {
          submenu.hidePopover();
        } catch {
          // Ignore
        }
      }
    });

    dropdownItem.addEventListener('focusout', (event) => {
      if (
        header.classList.contains('is-wide') &&
        event.relatedTarget &&
        !dropdownItem.contains(event.relatedTarget) &&
        typeof submenu.hidePopover === 'function'
      ) {
        try {
          submenu.hidePopover();
        } catch {
          // Ignore
        }
      }
    });
  }

  const ro = new ResizeObserver(() => syncLayout());
  ro.observe(header);
  ro.observe(menu);
  syncLayout();
}

function buildPipSvg(mood = 'happy', size = 64) {
  const isSad = mood === 'sad';
  const isCelebrate = mood === 'celebrate';
  const isWink = mood === 'wink';
  const isCurious = mood === 'curious';
  const isFocus = mood === 'focus';
  const isSleep = mood === 'sleep';
  const isBark = mood === 'bark';
  const isHappy = mood === 'happy' || isCelebrate || isWink;

  const animClass = isCelebrate
    ? 'helm-pip-bounce'
    : isWink
      ? 'helm-pip-wag'
      : isCurious
        ? 'helm-pip-head-tilt'
        : isFocus
          ? 'helm-pip-focus'
          : isSleep
            ? 'helm-pip-sleep'
            : isBark
              ? 'helm-pip-bark'
              : 'helm-pip-idle';

  const bgFill = isSad
    ? '#ffe4e6'
    : isCelebrate || isWink
      ? '#d1fae5'
      : isCurious
        ? '#fef3c7'
        : isSleep
          ? '#e0e7ff'
          : '#e0f2fe';

  const px = isCurious ? 1 : 0;
  const py = isCurious ? -0.6 : 0;

  let eyesMarkup = '';
  if (isSleep) {
    eyesMarkup = `
      <path d="M21.5 34 Q24.5 36.5 27.5 34" stroke="#2D1A0E" stroke-width="2.4" stroke-linecap="round" />
      <path d="M36.5 34 Q39.5 36.5 42.5 34" stroke="#2D1A0E" stroke-width="2.4" stroke-linecap="round" />
    `;
  } else if (isCelebrate) {
    eyesMarkup = `
      <path d="M21.5 34.5 Q24.5 30.8 27.5 34.5" stroke="#2D1A0E" stroke-width="2.5" stroke-linecap="round" />
      <path d="M36.5 34.5 Q39.5 30.8 42.5 34.5" stroke="#2D1A0E" stroke-width="2.5" stroke-linecap="round" />
    `;
  } else if (isWink) {
    eyesMarkup = `
      <path d="M21.5 34.2 Q24.5 31.2 27.5 34.2" stroke="#2D1A0E" stroke-width="2.5" stroke-linecap="round" />
      <circle cx="39.5" cy="33.5" r="3.5" fill="#2D1A0E" />
      <circle cx="40.7" cy="32.2" r="1.25" fill="#FFFFFF" />
      <circle cx="38.4" cy="34.7" r="0.6" fill="#FFFFFF" />
    `;
  } else {
    eyesMarkup = `
      <circle cx="24.5" cy="33.5" r="3.6" fill="#FFFFFF" />
      <circle cx="39.5" cy="33.5" r="3.6" fill="#FFFFFF" />
      <circle cx="${24.5 + px}" cy="${33.5 + py}" r="2.7" fill="#2D1A0E" />
      <circle cx="${39.5 + px}" cy="${33.5 + py}" r="2.7" fill="#2D1A0E" />
      <circle cx="${25.5 + px}" cy="${32.3 + py}" r="1.05" fill="#FFFFFF" />
      <circle cx="${40.5 + px}" cy="${32.3 + py}" r="1.05" fill="#FFFFFF" />
    `;
  }

  let browsMarkup = '';
  if (isSad) {
    browsMarkup = `
      <path d="M21 30.2 Q24.5 27.6 27.8 28.9" stroke="#6B3E16" stroke-width="2" stroke-linecap="round" />
      <path d="M43 30.2 Q39.5 27.6 36.2 28.9" stroke="#6B3E16" stroke-width="2" stroke-linecap="round" />
      <path d="M21.2 38.2 C20.2 39.8, 20.6 41.2, 21.6 41.2 C22.6 41.2, 23 39.8, 22 38.2 Z" fill="#60A5FA" />
    `;
  } else if (isCurious) {
    browsMarkup = `<path d="M36.5 27.8 Q39.8 26 43 28" stroke="#78441E" stroke-width="1.7" stroke-linecap="round" />`;
  }

  let mouthMarkup = '';
  if (isSad) {
    mouthMarkup = `<path d="M27.6 46.2 Q32 42.8 36.4 46.2" stroke="#2D1A0E" stroke-width="1.9" stroke-linecap="round" />`;
  } else if (isBark) {
    mouthMarkup = `
      <path d="M27.2 43.2 Q32 49.5 36.8 43.2 Z" fill="#991B1B" stroke="#2D1A0E" stroke-width="1.5" stroke-linejoin="round" />
      <ellipse cx="32" cy="46.4" rx="2.2" ry="1.3" fill="#FB7185" />
    `;
  } else {
    mouthMarkup = `
      <path d="M32 41.8 V44.2" stroke="#2D1A0E" stroke-width="1.5" stroke-linecap="round" />
      <path d="M27.6 43.8 Q30 46.2 32 44.2 Q34 46.2 36.4 43.8" stroke="#2D1A0E" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
      ${isHappy ? '<path d="M30 45.2 C30 48.2, 34 48.2, 34 45.2 Z" fill="#FB7185" />' : ''}
    `;
  }

  let overlayMarkup = '';
  if (isFocus) {
    overlayMarkup += `
      <rect x="12.5" y="29" width="4.5" height="9.5" rx="2.2" fill="#6d28d9" />
      <rect x="47" y="29" width="4.5" height="9.5" rx="2.2" fill="#6d28d9" />
    `;
  }
  if (isCelebrate || isWink) {
    overlayMarkup += `<path d="M52 13 L53.2 16 L56.2 17.2 L53.2 18.4 L52 21.4 L50.8 18.4 L47.8 17.2 L50.8 16 Z" fill="#10B981" />`;
  }
  if (isBark) {
    overlayMarkup += `
      <g stroke="#0284C7" stroke-width="1.9" stroke-linecap="round">
        <path d="M51 35 Q54 37.5 51 40" />
        <path d="M54.5 32.5 Q59 37.5 54.5 42.5" opacity="0.7" />
      </g>
    `;
  }
  if (isSleep) {
    overlayMarkup += `<path d="M48 13 H55 L48.5 20 H55.5" stroke="#6366F1" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" />`;
  }

  return `
    <svg width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" aria-hidden="true" class="${animClass}" style="display:block;flex-shrink:0;overflow:visible">
      <circle cx="32" cy="34" r="28" fill="${bgFill}" />
      <path d="M18 55 C21 48, 43 48, 46 55 C42 59, 22 59, 18 55 Z" fill="#E5A847" />
      <path d="M23 52 Q32 56 41 52" stroke="#1E3A8A" stroke-width="3.2" stroke-linecap="round" />
      <circle cx="32" cy="55.2" r="2.2" fill="#FBBF24" stroke="#B45309" stroke-width="0.8" />
      <g class="helm-pip-head-group">
        <path d="M17 28 C10 30, 8 42, 13 47 C16 50, 20 46, 20 39 Z" fill="#D99436" stroke="#B4721E" stroke-width="1.2" stroke-linejoin="round" class="helm-pip-ear-left" />
        <path d="M47 28 C54 30, 56 42, 51 47 C48 50, 44 46, 44 39 Z" fill="#D99436" stroke="#B4721E" stroke-width="1.2" stroke-linejoin="round" class="helm-pip-ear-right" />
        <path d="M16 34 C16 22, 23 18, 32 18 C41 18, 48 22, 48 34 C48 45, 42 51, 32 51 C22 51, 16 45, 16 34 Z" fill="#F6C36B" stroke="#D99436" stroke-width="1.2" />
        <ellipse cx="25" cy="27.5" rx="3.2" ry="1.8" fill="#FFE8BC" opacity="0.9" />
        <ellipse cx="39" cy="27.5" rx="3.2" ry="1.8" fill="#FFE8BC" opacity="0.9" />
        <ellipse cx="32" cy="41.2" rx="9.8" ry="7.4" fill="#FFF3DC" />
        <ellipse cx="32" cy="40.5" rx="8.6" ry="6.2" fill="#FFF8EB" />
        <ellipse cx="20.5" cy="39.5" rx="2.6" ry="1.6" fill="#FB7185" opacity="${isHappy ? '0.6' : '0.35'}" />
        <ellipse cx="43.5" cy="39.5" rx="2.6" ry="1.6" fill="#FB7185" opacity="${isHappy ? '0.6' : '0.35'}" />
        <g>${eyesMarkup}</g>
        ${browsMarkup}
        <g class="helm-pip-nose-twitch">
          <path d="M28.2 38.4 C28.2 36.8, 35.8 36.8, 35.8 38.4 C35.8 40.4, 33.6 41.8, 32 41.8 C30.4 41.8, 28.2 40.4, 28.2 38.4 Z" fill="#2D1A0E" />
          <ellipse cx="30.6" cy="38.2" rx="1.2" ry="0.65" fill="#FFFFFF" opacity="0.5" />
        </g>
        ${mouthMarkup}
        <g class="helm-pip-hat">
          <path d="M15 20.5 C15 11.5, 22.5 8, 32 8 C41.5 8, 49 11.5, 49 20.5 L45 23.5 L19 23.5 Z" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="1.3" stroke-linejoin="round" />
          <path d="M21 12.2 Q32 9.5 43 12.2" stroke="#F1F5F9" stroke-width="2" stroke-linecap="round" />
          <rect x="18.5" y="19.5" width="27" height="4.8" rx="1.6" fill="#1E293B" />
          <line x1="19.5" y1="22.8" x2="44.5" y2="22.8" stroke="#F59E0B" stroke-width="1.5" stroke-linecap="round" />
          <path d="M18 23.8 C22 27.6, 42 27.6, 46 23.8 C42 25.2, 22 25.2, 18 23.8 Z" fill="#0F172A" />
          <circle cx="32" cy="15.2" r="3.4" fill="#1E293B" />
          <path d="M32 13 V17.2 M30.2 14.5 H33.8 M30.1 16.2 Q32 18 33.9 16.2" stroke="#FBBF24" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" />
        </g>
      </g>
      ${overlayMarkup}
    </svg>
  `;
}

function setPipSlot(slotName, mood) {
  const el = document.querySelector(`[data-pip-slot="${slotName}"]`);
  if (!el) return;
  const size = Number(el.getAttribute('data-pip-size')) || 64;
  el.setAttribute('data-pip-mood', mood);
  el.innerHTML = buildPipSvg(mood, size);
}

function hydrateAllPipSlots() {
  document.querySelectorAll('[data-pip-slot]').forEach((el) => {
    const mood = el.getAttribute('data-pip-mood') || 'happy';
    const size = Number(el.getAttribute('data-pip-size')) || 64;
    el.innerHTML = buildPipSvg(mood, size);
  });
}

function parseRapidTask(raw) {
  const tokens = [];
  let mins = 30;
  let app = '';
  let season = '';
  let title = raw;

  const durMatch = title.match(/~(\d+(?:\.\d+)?)(m|h)?\b/i);
  if (durMatch) {
    const val = parseFloat(durMatch[1]);
    mins = durMatch[2]?.toLowerCase() === 'h' ? Math.round(val * 60) : Math.round(val);
    mins = Math.max(15, Math.min(240, mins));
    tokens.push({ label: `${mins}m`, tone: 'violet' });
    title = title.replace(durMatch[0], '');
  }

  const appMatch = title.match(/#([A-Za-z0-9_-]+)/);
  if (appMatch) {
    app = `#${appMatch[1]}`;
    tokens.push({ label: app, tone: '' });
    title = title.replace(appMatch[0], '');
  }

  const seasonMatch = title.match(/\^([A-Za-z0-9_-]+)/);
  if (seasonMatch) {
    season = `^${seasonMatch[1]}`;
    tokens.push({ label: season, tone: 'gold' });
    title = title.replace(seasonMatch[0], '');
  }

  if (/!high\b/i.test(title)) {
    tokens.push({ label: 'High priority', tone: 'gold' });
    title = title.replace(/!high\b/i, '');
  }

  return { title: title.replace(/\s+/g, ' ').trim(), mins, app, season, tokens };
}

function initHeroDemo() {
  const form = document.getElementById('demo-rapid-form');
  const input = document.getElementById('demo-rapid-input');
  const tokensWrap = document.getElementById('demo-parsed-tokens');
  const taskList = document.getElementById('demo-task-list');
  const timeline = document.getElementById('demo-timeline');
  const roiPill = document.getElementById('demo-roi-pill');
  const capPill = document.getElementById('demo-capacity-pill');
  const countBadge = document.getElementById('demo-task-count');
  const hudTitle = document.getElementById('demo-hud-title');
  const hudSub = document.getElementById('demo-hud-sub');
  const hudTimer = document.getElementById('demo-hud-timer');
  const comboPill = document.getElementById('demo-combo-pill');
  const heroSpeech = document.getElementById('hero-pip-speech');
  const heroMoodLabel = document.getElementById('hero-pip-mood-label');
  const heroPipTrigger = document.getElementById('hero-pip-trigger');
  const surpriseBtn = document.getElementById('demo-surprise-btn');
  const driftBtn = document.getElementById('demo-drift-btn');

  if (!form || !input || !taskList) return;

  let savedMinutes = 105;
  let loadHours = 3.0;
  let nextSlotHour = 12;
  let timerInterval = null;
  let petCount = 0;

  function updateHeroPip(mood, htmlMessage, label) {
    setPipSlot('hero', mood);
    if (heroSpeech) heroSpeech.innerHTML = htmlMessage;
    if (heroMoodLabel && label) heroMoodLabel.textContent = label;
  }

  function updateStats() {
    const hrs = Math.floor(savedMinutes / 60);
    const mins = savedMinutes % 60;
    if (roiPill) roiPill.textContent = `Time Saved: ${hrs}h ${mins}m`;
    if (capPill) capPill.textContent = `${loadHours.toFixed(1)}h / 6h load`;
    if (countBadge) {
      const openTasks = taskList.querySelectorAll('.demo-task-card:not(.is-done)').length;
      countBadge.textContent = String(openTasks);
    }
  }

  function renderParsedTokens() {
    if (!tokensWrap) return;
    const parsed = parseRapidTask(input.value);
    if (!parsed.tokens.length) {
      tokensWrap.innerHTML = '<span class="token-chip">Tip: try ~30m, #Figma, or ^launch</span>';
      return;
    }
    tokensWrap.innerHTML = parsed.tokens
      .map((t) => `<span class="token-chip ${t.tone}">${t.label}</span>`)
      .join('');
  }

  function startTwoMinuteFocus(title, appTag) {
    if (timerInterval) clearInterval(timerInterval);
    let secs = 120;
    if (hudTitle) hudTitle.textContent = `2m Warm-up: ${title}`;
    if (hudSub) hudSub.textContent = `Shield Mode watching ${appTag || '#Helm'} · Soft Rain active`;
    if (comboPill) comboPill.textContent = '1.5× Flow';
    if (hudTimer) hudTimer.textContent = '02:00';
    setPipSlot('hud', 'focus');
    updateHeroPip(
      'focus',
      `“Headphones on! Just 2 minutes on <strong>${title}</strong> — you’ve got this.”`,
      'Deep focus',
    );

    timerInterval = setInterval(() => {
      secs -= 1;
      if (secs <= 0) {
        clearInterval(timerInterval);
        timerInterval = null;
        savedMinutes += 5;
        updateStats();
        if (hudTimer) hudTimer.textContent = 'Done!';
        if (comboPill) comboPill.textContent = '2.0× Flow';
        setPipSlot('hud', 'celebrate');
        updateHeroPip('celebrate', '“+5m saved! Want to keep rolling for the rest of the block?”', 'Celebrating');
        return;
      }
      const m = String(Math.floor(secs / 60)).padStart(2, '0');
      const s = String(secs % 60).padStart(2, '0');
      if (hudTimer) hudTimer.textContent = `${m}:${s}`;
    }, 1000);
  }

  function scheduleToTimeline(title, mins) {
    if (!timeline) return;
    const slot = document.createElement('div');
    slot.className = 'timeline-slot';
    const hourStr = `${String(nextSlotHour).padStart(2, '0')}:00`;
    nextSlotHour = nextSlotHour >= 16 ? 12 : nextSlotHour + 1;
    slot.innerHTML = `
      <span class="slot-hour">${hourStr}</span>
      <div class="cal-block is-focus">
        <div class="cal-block-title">${title}</div>
        <div class="cal-block-sub">Auto-scheduled · ${mins}m · +5m Focus ROI</div>
      </div>
    `;
    timeline.appendChild(slot);
    savedMinutes += 5;
    updateStats();
    updateHeroPip('wink', `“Slotted <strong>${title}</strong> at ${hourStr} — +5m saved!”`, 'Scheduled');
  }

  input.addEventListener('input', renderParsedTokens);
  renderParsedTokens();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const parsed = parseRapidTask(input.value);
    if (!parsed.title) return;

    const card = document.createElement('div');
    card.className = 'demo-task-card';
    card.dataset.mins = String(parsed.mins);
    card.dataset.app = parsed.app || '#Helm';

    const metaChips = [`<span class="token-chip violet">${parsed.mins}m</span>`];
    if (parsed.app) metaChips.push(`<span class="token-chip">${parsed.app}</span>`);
    if (parsed.season) metaChips.push(`<span class="token-chip gold">${parsed.season}</span>`);

    card.innerHTML = `
      <div class="demo-task-main">
        <button type="button" class="demo-check-btn" aria-label="Mark task done">✓</button>
        <div>
          <div class="demo-task-title"></div>
          <div class="demo-task-meta">${metaChips.join('')}</div>
        </div>
      </div>
      <div class="demo-task-actions">
        <button type="button" class="mini-action-btn" data-action="schedule">Schedule</button>
        <button type="button" class="mini-action-btn primary" data-action="start2m">2m Start</button>
      </div>
    `;
    card.querySelector('.demo-task-title').textContent = parsed.title;
    taskList.prepend(card);

    loadHours = Math.min(8, loadHours + parsed.mins / 60);
    updateStats();
    input.value = '';
    renderParsedTokens();
    updateHeroPip('bark', `“Added <strong>${parsed.title}</strong>! Hit <em>2m Start</em> or <em>Schedule</em> whenever you’re ready.”`, 'Ready');
  });

  taskList.addEventListener('click', (e) => {
    const card = e.target.closest('.demo-task-card');
    if (!card) return;
    const title = card.querySelector('.demo-task-title')?.textContent || 'Task';
    const mins = Number(card.dataset.mins) || 30;
    const app = card.dataset.app || '#Helm';

    if (e.target.closest('.demo-check-btn')) {
      const done = card.classList.toggle('is-done');
      if (done) {
        savedMinutes += 5;
        updateHeroPip('celebrate', `“Nice work finishing <strong>${title}</strong>! +5m Focus ROI logged.”`, 'Celebrating');
      }
      updateStats();
      return;
    }

    const actionBtn = e.target.closest('[data-action]');
    if (!actionBtn) return;
    const action = actionBtn.getAttribute('data-action');
    if (action === 'start2m') {
      startTwoMinuteFocus(title, app);
    } else if (action === 'schedule') {
      scheduleToTimeline(title, mins);
      actionBtn.textContent = 'Scheduled ✓';
      actionBtn.disabled = true;
    }
  });

  surpriseBtn?.addEventListener('click', () => {
    const firstOpen = taskList.querySelector('.demo-task-card:not(.is-done)');
    const title = firstOpen?.querySelector('.demo-task-title')?.textContent || 'Share Friday demo clip with team';
    const app = firstOpen?.dataset.app || '#Slack';
    startTwoMinuteFocus(title, app);
  });

  driftBtn?.addEventListener('click', () => {
    setPipSlot('hud', 'sad');
    if (hudTitle) hudTitle.textContent = 'Shield Mode: Drifted to YouTube (15s)';
    if (hudSub) hudSub.textContent = 'Sad Pip nudge · Click “2m Start” to jump right back';
    updateHeroPip(
      'sad',
      '“Aww, you drifted onto YouTube! No judgment — ready to hop back to your block?”',
      'Sad Pip nudge',
    );
  });

  heroPipTrigger?.addEventListener('click', () => {
    const reactions = [
      { mood: 'wink', msg: '“Tail wagging! Ready to knock out one small win together?”', label: 'Winking' },
      { mood: 'celebrate', msg: '“Woof! That’s the spirit. Every 2-minute start builds momentum.”', label: 'Happy bounce' },
      { mood: 'curious', msg: '“Try typing <code>Write notes ~20m #Notion</code> in the box below!”', label: 'Curious' },
    ];
    const next = reactions[petCount % reactions.length];
    petCount += 1;
    updateHeroPip(next.mood, next.msg, next.label);
  });
}

function initPipPlayground() {
  const buttons = Array.from(document.querySelectorAll('[data-pip-scene]'));
  const bubble = document.getElementById('playground-bubble');
  const note = document.getElementById('playground-note');
  if (!buttons.length || !bubble) return;

  const scenes = {
    stuck: {
      mood: 'curious',
      speech: '“Staring at a huge list? Let’s just do 2 minutes on one small thing. You can stop right after if you want.”',
      note: 'Captain Pip tilts his head when helping you pick your next step.',
    },
    drift: {
      mood: 'sad',
      speech: '“Hey captain… I noticed YouTube opened for 15 seconds. Ready to jump back to #Figma?”',
      note: 'Shield Mode & the Helm Chrome Extension use Sad Pip instead of harsh site locks.',
    },
    streak: {
      mood: 'celebrate',
      speech: '“15 minutes locked in! Flow Chain is at 2.0× — +5m saved added to your Focus ROI!”',
      note: 'Uninterrupted focus streaks escalate your multiplier from 1.0× up to 2.0×.',
    },
    wrapup: {
      mood: 'sleep',
      speech: '“It’s 4:55 PM. You put in 4h 20m of real deep work — let’s park the rest for tomorrow and log off.”',
      note: 'Customizable Wrap Up Day prompts help you close your laptop cleanly.',
    },
  };

  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-pip-scene');
      const scene = scenes[key];
      if (!scene) return;
      buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      setPipSlot('playground', scene.mood);
      bubble.textContent = scene.speech;
      if (note) note.textContent = scene.note;
    });
  });
}

function initRoleSwitcher() {
  const tabs = Array.from(document.querySelectorAll('[data-role]'));
  const content = document.getElementById('role-content');
  if (!tabs.length || !content) return;

  const roles = {
    founders: [
      {
        time: 'Morning',
        title: 'Protect your 3 big goals',
        body: 'Tag tasks with <code>^launch</code> so busywork doesn’t swallow your biggest priorities.',
      },
      {
        time: 'Midday',
        title: 'Gmail, Linear & Notion in one view',
        body: 'Drag work from all your tools onto one timeline with 2-way sync.',
      },
      {
        time: '5:00 PM',
        title: 'Close your laptop cleanly',
        body: 'See hours invested per goal and roll leftovers over without guilt.',
      },
    ],
    makers: [
      {
        time: 'Morning',
        title: 'Find anything in one keystroke',
        body: 'Hit <code>Ctrl+Space</code> to search apps, files, Linear, GitHub, and browser tabs.',
      },
      {
        time: 'Midday',
        title: 'Shield Mode + Slack Focus Sync',
        body: 'Start a block to set Slack to “In a Focus Block”, play Brown Noise, and catch drift.',
      },
      {
        time: '5:00 PM',
        title: 'Protect your peak hours',
        body: 'Weekly Patterns finds your best focus hours and saves them automatically in Auto Add.',
      },
    ],
    leads: [
      {
        time: 'Morning',
        title: 'Plan around your meetings',
        body: 'Auto Add slots your real priorities cleanly between 1:1s — with 1-click Undo.',
      },
      {
        time: 'Midday',
        title: 'Triage requests in one Inbox',
        body: 'Pull starred Slack messages, emails, and tickets onto your calendar instead of reacting all day.',
      },
      {
        time: '5:00 PM',
        title: 'Begin Again without guilt',
        body: 'Park unfinished tasks in one click and start tomorrow with a realistic load.',
      },
    ],
  };

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const key = tab.getAttribute('data-role');
      const items = roles[key];
      if (!items) return;
      tabs.forEach((t) => t.setAttribute('aria-selected', String(t === tab)));
      content.innerHTML = items
        .map(
          (item) => `
        <article class="role-pillar">
          <span class="role-pillar-time">${item.time}</span>
          <h3>${item.title}</h3>
          <p>${item.body}</p>
        </article>`,
        )
        .join('');
    });
  });
}

function initSavingsCalculator() {
  const checks = Array.from(document.querySelectorAll('.calc-check'));
  const savingsEl = document.getElementById('calc-savings');
  const breakdownEl = document.getElementById('calc-breakdown');
  const hoursEl = document.getElementById('calc-hours');
  if (!checks.length || !savingsEl) return;

  function recalc() {
    let monthlyTotal = 0;
    let weeklyHours = 0;
    let selectedCount = 0;
    for (const box of checks) {
      if (box.checked) {
        monthlyTotal += Number(box.dataset.cost) || 0;
        weeklyHours += Number(box.dataset.hours) || 0;
        selectedCount += 1;
      }
    }
    const annualSavings = Math.max(0, (monthlyTotal - 12) * 12);
    savingsEl.textContent = `$${annualSavings} / yr`;
    if (breakdownEl) {
      breakdownEl.textContent =
        selectedCount > 0
          ? `You’d spend $${monthlyTotal}/mo across ${selectedCount} ${selectedCount === 1 ? 'tool' : 'tools'} vs. $12/mo for Helm Pro (or $0 on Helm Free).`
          : 'Check any tools you use to compare against Helm Pro ($12/mo) or Helm Free ($0).';
    }
    if (hoursEl) {
      hoursEl.textContent = `${Math.max(1.5, weeklyHours).toFixed(1)} hrs / wk`;
    }
  }

  checks.forEach((box) => box.addEventListener('change', recalc));
  recalc();
}

function initPipCornerWidget() {
  const trigger = document.getElementById('pip-corner-trigger');
  const panel = document.getElementById('pip-corner-panel');
  const closeBtn = document.getElementById('pip-corner-close');
  const replyEl = document.getElementById('pip-corner-reply');
  if (!trigger || !panel) return;

  const answers = {
    free: {
      mood: 'happy',
      text: 'Helm Free is free forever — no card needed! You get Task Planning, 1 & 3-Day Calendar, Mini Timer with me (Pip!), 2-Minute Starts, focus audio, and up to 3 integrations with 2-way sync.',
    },
    sync: {
      mood: 'wink',
      text: 'Your choice! Keep everything private on your own computer (with full offline support), or sign in and turn on encrypted Cloud Sync to stay in sync across your Macs and PCs.',
    },
    chrome: {
      mood: 'sad',
      text: 'Pair Helm with the Chrome Extension and I’ll gently pop up with puppy-dog eyes whenever you wander onto a procrastination site during a focus block.',
    },
    price: {
      mood: 'celebrate',
      text: 'Helm is a lightweight native desktop app, so we keep overhead low and pass the savings on — $12/mo billed annually (with a 30-day free trial) instead of $22–$34/mo.',
    },
  };

  function setOpen(open) {
    panel.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (open) {
      setPipSlot('corner-head', 'bark');
    }
  }

  trigger.addEventListener('click', () => setOpen(panel.hidden));
  closeBtn?.addEventListener('click', () => {
    setOpen(false);
    trigger.focus();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) {
      setOpen(false);
      trigger.focus();
    }
  });

  panel.querySelectorAll('[data-pip-q]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-pip-q');
      const ans = answers[key];
      if (!ans || !replyEl) return;
      replyEl.textContent = ans.text;
      setPipSlot('corner-head', ans.mood);
    });
  });
}

function initIntegrationsFilter() {
  const grid = document.getElementById('integrations-grid');
  if (!grid) return;

  const searchInput = document.getElementById('integration-search');
  const chips = Array.from(document.querySelectorAll('.filter-chip'));
  const cards = Array.from(grid.querySelectorAll('.int-card'));
  const emptyMsg = document.getElementById('int-empty');

  let activeCategory = 'all';

  function applyFilter() {
    const query = (searchInput?.value ?? '').trim().toLowerCase();
    let visible = 0;

    cards.forEach((card) => {
      const cat = card.getAttribute('data-category') || '';
      const haystack = card.getAttribute('data-search') || '';
      const matchesCat = activeCategory === 'all' || cat === activeCategory;
      const matchesQuery = !query || haystack.includes(query);
      const show = matchesCat && matchesQuery;
      card.hidden = !show;
      if (show) visible += 1;
    });

    if (emptyMsg) emptyMsg.hidden = visible > 0;
  }

  chips.forEach((chip) => {
    chip.addEventListener('click', () => {
      activeCategory = chip.getAttribute('data-filter') || 'all';
      chips.forEach((c) => c.classList.toggle('is-active', c === chip));
      applyFilter();
    });
  });

  searchInput?.addEventListener('input', applyFilter);
}

const SUPPORTED_CURRENCIES = ['USD', 'GBP', 'EUR'];

const GBP_TIMEZONES = new Set([
  'Europe/London',
  'Europe/Belfast',
  'Europe/Guernsey',
  'Europe/Jersey',
  'Europe/Isle_of_Man',
  'Europe/Gibraltar',
]);

const EUR_TIMEZONES = new Set([
  'Europe/Amsterdam',
  'Europe/Andorra',
  'Europe/Athens',
  'Europe/Berlin',
  'Europe/Bratislava',
  'Europe/Brussels',
  'Europe/Busingen',
  'Europe/Dublin',
  'Europe/Helsinki',
  'Europe/Lisbon',
  'Europe/Ljubljana',
  'Europe/Luxembourg',
  'Europe/Madrid',
  'Europe/Malta',
  'Europe/Mariehamn',
  'Europe/Monaco',
  'Europe/Nicosia',
  'Europe/Paris',
  'Europe/Podgorica',
  'Europe/Riga',
  'Europe/Rome',
  'Europe/San_Marino',
  'Europe/Sofia',
  'Europe/Tallinn',
  'Europe/Vatican',
  'Europe/Vienna',
  'Europe/Vilnius',
  'Europe/Zagreb',
  'Asia/Nicosia',
  'Atlantic/Azores',
  'Atlantic/Canary',
  'Atlantic/Madeira',
]);

const GBP_REGIONS = new Set(['GB', 'UK', 'GG', 'JE', 'IM', 'GI']);
const EUR_REGIONS = new Set([
  'AT',
  'BE',
  'BG',
  'CY',
  'DE',
  'EE',
  'ES',
  'FI',
  'FR',
  'GR',
  'HR',
  'IE',
  'IT',
  'LT',
  'LU',
  'LV',
  'MT',
  'NL',
  'PT',
  'SI',
  'SK',
  'AD',
  'MC',
  'SM',
  'VA',
  'ME',
  'XK',
]);

function normalizeCurrency(raw) {
  const code = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return SUPPORTED_CURRENCIES.includes(code) ? code : null;
}

function formatMoney(amount, symbol) {
  const rounded = Math.round(Number(amount) * 100) / 100;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
  return `${symbol}${text}`;
}

function detectClientGeoCurrency() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) {
      if (GBP_TIMEZONES.has(tz)) return 'GBP';
      if (EUR_TIMEZONES.has(tz)) return 'EUR';
      if (tz.startsWith('America/') || tz.startsWith('US/') || tz === 'Pacific/Honolulu') {
        return 'USD';
      }
    }
  } catch {
    // Ignore Intl errors
  }

  const locales = Array.isArray(navigator.languages) && navigator.languages.length
    ? navigator.languages
    : [navigator.language].filter(Boolean);

  for (const locale of locales) {
    const parts = String(locale).split(/[-_]/);
    for (let i = 1; i < parts.length; i += 1) {
      const region = parts[i].toUpperCase();
      if (/^[A-Z]{2}$/.test(region)) {
        if (GBP_REGIONS.has(region)) return 'GBP';
        if (EUR_REGIONS.has(region)) return 'EUR';
        if (region === 'US') return 'USD';
      }
    }
  }

  return null;
}

function initPricingPage() {
  const toggleBtns = Array.from(document.querySelectorAll('[data-billing-interval]'));
  const currencyBtns = Array.from(document.querySelectorAll('[data-currency]'));
  const freePriceEl = document.getElementById('free-price-amount');
  const priceEl = document.getElementById('pro-price-amount');
  const originalPriceEl = document.getElementById('pro-price-original');
  const periodEl = document.getElementById('pro-price-period');
  const noteEl = document.getElementById('pro-price-note');
  const saveBadgeEl = document.getElementById('annual-save-badge');
  const compareFreeEl = document.getElementById('compare-free-heading');
  const compareProEl = document.getElementById('compare-pro-heading');
  const homeProPriceEl = document.getElementById('home-pro-price');
  const checkoutBtn = document.getElementById('start-stripe-checkout');
  const feedbackEl = document.getElementById('checkout-feedback');

  const promoForm = document.getElementById('promo-apply-form');
  const promoInput = document.getElementById('promo-code-input');
  const applyPromoBtn = document.getElementById('apply-promo-btn');
  const promoAppliedBanner = document.getElementById('promo-applied-banner');
  const promoAppliedCodeEl = document.getElementById('promo-applied-code');
  const promoAppliedSummaryEl = document.getElementById('promo-applied-summary');
  const removePromoBtn = document.getElementById('remove-promo-btn');
  const promoStatusEl = document.getElementById('promo-status');

  const freePromoForm = document.getElementById('free-promo-redeem-form');
  const promoEmailInput = document.getElementById('promo-email-input');
  const redeemFreePromoBtn = document.getElementById('redeem-free-promo-btn');
  const promoLicenseResult = document.getElementById('promo-license-result');
  const promoLicenseKeyText = document.getElementById('promo-license-key-text');
  const copyPromoLicenseBtn = document.getElementById('copy-promo-license-btn');
  const promoLicenseMeta = document.getElementById('promo-license-meta');

  if (!toggleBtns.length && !homeProPriceEl) return;

  let catalog = {
    defaultCurrency: 'USD',
    trialDays: 30,
    currencies: {
      USD: { code: 'USD', symbol: '$', monthly: 15, annual: 144, annualMonthly: 12, savePercent: 20 },
      GBP: { code: 'GBP', symbol: '£', monthly: 12, annual: 120, annualMonthly: 10, savePercent: 17 },
      EUR: { code: 'EUR', symbol: '€', monthly: 14, annual: 132, annualMonthly: 11, savePercent: 21 },
    },
  };

  let selectedInterval = 'annual';
  let activePromo = null;
  let redeemedLicense = null;
  let isAlreadyUpgraded = false;

  const urlParams = new URLSearchParams(window.location.search);
  const queryInterval = (urlParams.get('interval') || '').trim().toLowerCase();
  if (queryInterval === 'monthly' || queryInterval === 'annual') {
    selectedInterval = queryInterval;
  }
  const queryCurrency = normalizeCurrency(urlParams.get('currency'));
  const queryPromo = (urlParams.get('promo') || '').trim().toUpperCase();
  const autoCheckoutRequested = urlParams.get('auto_checkout') === '1';
  let storedCurrency = null;
  try {
    storedCurrency = normalizeCurrency(window.localStorage.getItem('helm_currency'));
  } catch {
    // Ignore storage access errors
  }
  const clientGeoCurrency = detectClientGeoCurrency();
  let userManuallySelected = Boolean(queryCurrency || storedCurrency);
  let selectedCurrency =
    queryCurrency || storedCurrency || clientGeoCurrency || catalog.defaultCurrency;

  function setPromoStatus(message, tone = '') {
    if (!promoStatusEl) return;
    promoStatusEl.textContent = message;
    promoStatusEl.classList.toggle('is-error', tone === 'error');
    promoStatusEl.classList.toggle('is-success', tone === 'success');
  }

  function syncEmailAria(el) {
    if (!el) return;
    const errorId = el.dataset.error;
    const invalid = el.matches(':user-invalid') || el.classList.contains('user-invalid-fallback');
    el.setAttribute('aria-invalid', invalid ? 'true' : 'false');
    if (errorId) {
      const ids = (el.getAttribute('aria-describedby') || '')
        .split(/\s+/)
        .filter((id) => id && id !== errorId);
      if (invalid) ids.push(errorId);
      if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
      else el.removeAttribute('aria-describedby');
    }
  }

  if (promoEmailInput) {
    const supportsUserInvalid = CSS.supports('selector(:user-invalid)');
    promoEmailInput.addEventListener('blur', () => {
      if (!supportsUserInvalid && promoEmailInput.value.trim()) {
        promoEmailInput.classList.toggle('user-invalid-fallback', !promoEmailInput.validity.valid);
      }
      syncEmailAria(promoEmailInput);
    });
    promoEmailInput.addEventListener('input', () => {
      promoEmailInput.setCustomValidity('');
      if (!supportsUserInvalid) {
        promoEmailInput.classList.remove('user-invalid-fallback');
      }
      syncEmailAria(promoEmailInput);
    });
    promoEmailInput.addEventListener('invalid', () => {
      if (!supportsUserInvalid) {
        promoEmailInput.classList.add('user-invalid-fallback');
      }
      syncEmailAria(promoEmailInput);
    });
  }

  function renderPricing() {
    const tier = catalog.currencies[selectedCurrency] || catalog.currencies.USD;
    const trialDays = catalog.trialDays || 30;
    const displayMonthly = selectedInterval === 'annual' ? tier.annualMonthly : tier.monthly;
    const formattedPrice = formatMoney(displayMonthly, tier.symbol);
    const formattedAnnualMonthly = formatMoney(tier.annualMonthly, tier.symbol);
    const formattedAnnualTotal = formatMoney(tier.annual, tier.symbol);
    const formattedZero = formatMoney(0, tier.symbol);

    if (homeProPriceEl) {
      homeProPriceEl.textContent = `${formattedAnnualMonthly}/mo`;
    }

    toggleBtns.forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.getAttribute('data-billing-interval') === selectedInterval));
    });

    currencyBtns.forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.getAttribute('data-currency') === selectedCurrency));
    });

    if (saveBadgeEl) {
      if (tier.savePercent > 0) {
        saveBadgeEl.textContent = `Save ${tier.savePercent}%`;
        saveBadgeEl.hidden = false;
      } else {
        saveBadgeEl.hidden = true;
      }
    }

    if (freePriceEl) {
      freePriceEl.textContent = formattedZero;
    }

    const isFreePromo = activePromo && activePromo.kind === 'free_pro';
    const isDiscountPromo = activePromo && activePromo.kind === 'discount' && activePromo.preview;

    if (promoAppliedBanner && promoForm) {
      promoAppliedBanner.hidden = !activePromo;
      promoForm.hidden = Boolean(activePromo);
      if (activePromo) {
        if (promoAppliedCodeEl) promoAppliedCodeEl.textContent = activePromo.code;
        if (promoAppliedSummaryEl) {
          promoAppliedSummaryEl.textContent = activePromo.description || activePromo.summary;
        }
      }
    }

    if (freePromoForm && checkoutBtn && promoLicenseResult) {
      if (redeemedLicense) {
        freePromoForm.hidden = true;
        checkoutBtn.hidden = true;
        promoLicenseResult.hidden = false;
      } else if (isFreePromo) {
        freePromoForm.hidden = false;
        checkoutBtn.hidden = true;
        promoLicenseResult.hidden = true;
      } else {
        freePromoForm.hidden = true;
        checkoutBtn.hidden = false;
        promoLicenseResult.hidden = true;
      }
    }

    if (priceEl && noteEl) {
      if (isFreePromo) {
        if (originalPriceEl) {
          originalPriceEl.textContent = formattedPrice;
          originalPriceEl.hidden = false;
        }
        priceEl.textContent = formattedZero;
        if (periodEl) {
          periodEl.textContent = activePromo.duration === 'forever' ? 'forever' : 'free promo';
        }
        noteEl.textContent = activePromo.summary;
      } else if (isDiscountPromo) {
        const preview = activePromo.preview;
        const discountedMonthlyText = formatMoney(preview.discountedMonthlyEquivalent, tier.symbol);
        const discountedTotalText = formatMoney(preview.discountedTotal, tier.symbol);

        if (originalPriceEl) {
          originalPriceEl.textContent = formattedPrice;
          originalPriceEl.hidden = preview.savingsAmount <= 0;
        }
        priceEl.textContent = discountedMonthlyText;
        if (periodEl) periodEl.textContent = '/ month';

        const trialPart = activePromo.skipTrial ? '' : ` · ${trialDays}-day free trial included`;
        if (selectedInterval === 'annual') {
          const durationSuffix =
            activePromo.duration === 'forever'
              ? 'forever'
              : `first year (then ${formattedAnnualTotal}/yr)`;
          noteEl.textContent = `Billed ${discountedTotalText} ${durationSuffix}${trialPart}`;
        } else {
          const durationSuffix =
            activePromo.duration === 'forever'
              ? 'forever'
              : activePromo.duration === 'repeating' && activePromo.durationInMonths
                ? `for ${activePromo.durationInMonths} months`
                : `first month (then ${formattedPrice}/mo)`;
          noteEl.textContent = `Billed ${discountedTotalText}/mo ${durationSuffix}${trialPart}`;
        }

        if (checkoutBtn) {
          checkoutBtn.textContent = isAlreadyUpgraded
            ? 'Manage Your Subscription'
            : activePromo.skipTrial
              ? `Continue with ${activePromo.code} via Stripe`
              : `Start ${trialDays}-Day Trial with ${activePromo.code}`;
        }
      } else {
        if (originalPriceEl) originalPriceEl.hidden = true;
        priceEl.textContent = formattedPrice;
        if (periodEl) periodEl.textContent = '/ month';
        if (selectedInterval === 'annual') {
          const savePart = tier.savePercent > 0 ? ` · Save ${tier.savePercent}%` : '';
          noteEl.textContent = `Billed ${formattedAnnualTotal}/year${savePart} · ${trialDays}-day free trial included`;
        } else {
          noteEl.textContent = `Billed monthly · Cancel anytime · ${trialDays}-day free trial included`;
        }
        if (checkoutBtn) {
          checkoutBtn.textContent = isAlreadyUpgraded
            ? 'Manage Your Subscription'
            : `Start ${trialDays}-Day Free Trial via Stripe`;
        }
      }
    }

    if (compareFreeEl) {
      compareFreeEl.textContent = `Helm Free (${formattedZero})`;
    }
    if (compareProEl) {
      compareProEl.textContent = `Helm Pro (${formattedPrice}/mo)`;
    }
  }

  async function validateAndApplyPromo(rawCode, { silentOnFail = false } = {}) {
    const code = (rawCode || '').trim().toUpperCase();
    if (!code) {
      setPromoStatus('Please enter a promo code.', 'error');
      promoInput?.focus();
      return;
    }

    if (applyPromoBtn) {
      applyPromoBtn.disabled = true;
      applyPromoBtn.textContent = 'Checking...';
    }
    setPromoStatus('');
    if (feedbackEl) feedbackEl.textContent = '';

    try {
      const res = await fetch('/api/billing/promo/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          interval: selectedInterval,
          currency: selectedCurrency,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.valid) {
        throw new Error(data.message || 'Invalid promo code.');
      }

      activePromo = data;
      redeemedLicense = null;
      if (promoInput) promoInput.value = data.code;
      setPromoStatus(
        data.kind === 'free_pro'
          ? 'No credit card required — enter your email below to get your instant license key.'
          : 'Promo code applied! Discount will be included automatically at Stripe Checkout.',
        'success',
      );
      renderPricing();
      if (data.kind === 'free_pro') {
        promoEmailInput?.focus();
      }
    } catch (err) {
      activePromo = null;
      renderPricing();
      if (!silentOnFail) {
        setPromoStatus(err instanceof Error ? err.message : 'Could not apply promo code.', 'error');
      }
    } finally {
      if (applyPromoBtn) {
        applyPromoBtn.disabled = false;
        applyPromoBtn.textContent = 'Apply';
      }
    }
  }

  promoForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    validateAndApplyPromo(promoInput?.value || '');
  });

  removePromoBtn?.addEventListener('click', () => {
    activePromo = null;
    redeemedLicense = null;
    if (promoInput) promoInput.value = '';
    setPromoStatus('');
    if (feedbackEl) feedbackEl.textContent = '';
    renderPricing();
    promoInput?.focus();
  });

  freePromoForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activePromo || activePromo.kind !== 'free_pro') return;
    if (feedbackEl) feedbackEl.textContent = '';

    if (promoEmailInput && !promoEmailInput.checkValidity()) {
      promoEmailInput.focus();
      return;
    }

    const email = (promoEmailInput?.value || '').trim();
    if (redeemFreePromoBtn) {
      redeemFreePromoBtn.disabled = true;
      redeemFreePromoBtn.textContent = 'Generating license...';
    }

    try {
      const res = await fetch('/api/billing/promo/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: activePromo.code,
          email,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.licenseKey) {
        throw new Error(data.message || 'Could not redeem promo code.');
      }

      redeemedLicense = data;
      if (promoLicenseKeyText) promoLicenseKeyText.textContent = data.licenseKey;
      if (promoLicenseMeta) {
        const expiryText = data.promoExpiresAt
          ? `Active until ${new Date(data.promoExpiresAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}`
          : 'Active forever';
        promoLicenseMeta.textContent = `Licensed to ${data.email} · ${expiryText}`;
      }
      setPromoStatus('Your free Helm Pro license is ready!', 'success');
      renderPricing();
    } catch (err) {
      if (feedbackEl) {
        feedbackEl.textContent =
          err instanceof Error ? err.message : 'Unable to redeem promo code right now.';
      }
    } finally {
      if (redeemFreePromoBtn) {
        redeemFreePromoBtn.disabled = false;
        redeemFreePromoBtn.textContent = 'Claim Free Helm Pro (No Card Required)';
      }
    }
  });

  copyPromoLicenseBtn?.addEventListener('click', async () => {
    if (!redeemedLicense?.licenseKey) return;
    try {
      await navigator.clipboard.writeText(redeemedLicense.licenseKey);
      copyPromoLicenseBtn.textContent = 'Copied!';
      setTimeout(() => {
        copyPromoLicenseBtn.textContent = 'Copy Key';
      }, 2000);
    } catch {
      // Ignore clipboard permission failure
    }
  });

  toggleBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedInterval = btn.getAttribute('data-billing-interval') || 'annual';
      renderPricing();
      if (activePromo && activePromo.kind === 'discount') {
        validateAndApplyPromo(activePromo.code);
      }
    });
  });

  currencyBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = normalizeCurrency(btn.getAttribute('data-currency'));
      if (!next) return;
      userManuallySelected = true;
      selectedCurrency = next;
      try {
        window.localStorage.setItem('helm_currency', next);
      } catch {
        // Ignore storage access errors
      }
      renderPricing();
      if (activePromo && activePromo.kind === 'discount') {
        validateAndApplyPromo(activePromo.code);
      }
    });
  });

  renderPricing();

  fetch('/api/billing/pricing')
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (!data || !data.currencies) return;
      catalog = data;
      if (!userManuallySelected) {
        const serverDetected = normalizeCurrency(data.detectedCurrency);
        const serverDefault = normalizeCurrency(data.defaultCurrency);
        if (data.detectionSource === 'geo_header' && serverDetected) {
          // Trust IP/CDN geolocation header over browser timezone/locale
          selectedCurrency = serverDetected;
        } else if (!clientGeoCurrency) {
          selectedCurrency = serverDetected || serverDefault || selectedCurrency;
        }
      }
      renderPricing();
      if (queryPromo && promoInput) {
        promoInput.value = queryPromo;
        validateAndApplyPromo(queryPromo);
      }
    })
    .catch(() => {
      if (queryPromo && promoInput) {
        promoInput.value = queryPromo;
        validateAndApplyPromo(queryPromo);
      }
    });

  async function startStripeCheckout() {
    if (!checkoutBtn) return;
    if (feedbackEl) feedbackEl.textContent = '';

    if (isAlreadyUpgraded) {
      window.location.href = '/login';
      return;
    }

    checkoutBtn.disabled = true;
    const originalText = checkoutBtn.textContent;
    checkoutBtn.textContent = 'Checking account...';

    let webIdToken = null;
    try {
      const authState = await getFreshWebIdToken();
      if (authState.enabled && !authState.token) {
        const returnParams = new URLSearchParams();
        returnParams.set('interval', selectedInterval);
        returnParams.set('currency', selectedCurrency);
        if (activePromo && activePromo.kind === 'discount') {
          returnParams.set('promo', activePromo.code);
        }
        returnParams.set('auto_checkout', '1');
        const redirectPath = `/pricing?${returnParams.toString()}`;
        window.location.href = `/login?redirect=${encodeURIComponent(redirectPath)}`;
        return;
      }
      webIdToken = authState.token;
    } catch {
      // Fall through to guest checkout if Firebase auth init fails
    }

    checkoutBtn.textContent = 'Connecting to Stripe...';

    try {
      const headers = { 'Content-Type': 'application/json' };
      if (webIdToken) {
        headers.Authorization = `Bearer ${webIdToken}`;
      }
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          interval: selectedInterval,
          currency: selectedCurrency,
          includeTrial: true,
          cancelPath: '/pricing',
          ...(activePromo && activePromo.kind === 'discount'
            ? { promoCode: activePromo.code }
            : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.url) {
        throw new Error(data.message || 'Could not start checkout.');
      }
      window.location.href = data.url;
    } catch (err) {
      if (feedbackEl) {
        feedbackEl.textContent =
          err instanceof Error ? err.message : 'Unable to start Stripe Checkout right now.';
      }
      checkoutBtn.disabled = false;
      checkoutBtn.textContent = originalText;
    }
  }

  checkoutBtn?.addEventListener('click', () => {
    void startStripeCheckout();
  });

  // Check if visitor is already signed in (and whether they already have Helm Pro)
  if (checkoutBtn) {
    getFreshWebIdToken()
      .then(async (authState) => {
        if (!authState.token) return;
        try {
          const meRes = await fetch('/api/auth/me', {
            headers: { Authorization: `Bearer ${authState.token}` },
          });
          if (meRes.ok) {
            const me = await meRes.json();
            const lic = me?.license;
            const paidPlans = new Set(['pro_monthly', 'pro_annual', 'pro_lifetime']);
            const activeStatuses = new Set(['active', 'trialing', 'past_due']);
            if (lic && paidPlans.has(lic.plan) && activeStatuses.has(lic.status)) {
              isAlreadyUpgraded = true;
              renderPricing();
              return;
            }
          }
        } catch {
          // Non-fatal: still allow checkout
        }

        if (autoCheckoutRequested) {
          try {
            const cleanUrl = new URL(window.location.href);
            cleanUrl.searchParams.delete('auto_checkout');
            window.history.replaceState({}, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
          } catch {
            // Ignore history errors
          }
          void startStripeCheckout();
        }
      })
      .catch(() => {});
  }
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

function detectVisitorOs() {
  const ua = (navigator.userAgent || '').toLowerCase();
  const platform = (navigator.userAgentData?.platform || navigator.platform || '').toLowerCase();
  if (platform.includes('win') || ua.includes('windows')) return 'win';
  if (platform.includes('linux') || ua.includes('linux')) return 'linux';
  if (platform.includes('mac') || ua.includes('mac os')) return 'mac';
  return 'mac';
}

function isMobileVisitor() {
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
    return true;
  }
  return Boolean(
    window.matchMedia('(pointer: coarse)').matches &&
      window.matchMedia('(max-width: 820px)').matches,
  );
}

function initMobileEmailLinkDialog() {
  const dialog = document.getElementById('email-link-dialog');
  const form = document.getElementById('email-link-form');
  const input = document.getElementById('email-link-input');
  const submitBtn = document.getElementById('email-link-submit');
  const statusEl = document.getElementById('email-link-status');
  const fallbackWrap = document.getElementById('email-link-fallback-actions');
  const mailtoBtn = document.getElementById('email-link-mailto');
  const copyBtn = document.getElementById('email-link-copy');

  // Light-dismiss fallback for browsers without native closedby="any" (modern-web-guidance: dialog)
  if (dialog && !('closedBy' in HTMLDialogElement.prototype)) {
    const isOutside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = isOutside(e);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    });
  }

  const mobile = isMobileVisitor();
  if (mobile) {
    document.body.classList.add('is-mobile-device');
    document.querySelectorAll('[data-mobile-email-cta]').forEach((cta) => {
      cta.textContent = 'Email me a link';
      cta.addEventListener('click', (e) => {
        if (!dialog || typeof dialog.showModal !== 'function') return;
        e.preventDefault();
        if (statusEl) {
          statusEl.textContent = '';
          statusEl.classList.remove('is-success', 'is-error');
        }
        if (fallbackWrap) fallbackWrap.hidden = true;
        setPipSlot('email-dialog', 'wink');
        dialog.showModal();
      });
    });
  }

  if (!form || !input) return;

  const supportsUserInvalid = CSS.supports('selector(:user-invalid)');
  function syncInputAria() {
    const errorId = input.dataset.error;
    const invalid =
      input.matches(':user-invalid') || input.classList.contains('user-invalid-fallback');
    input.setAttribute('aria-invalid', invalid ? 'true' : 'false');
    if (errorId) {
      const ids = (input.getAttribute('aria-describedby') || '')
        .split(/\s+/)
        .filter((id) => id && id !== errorId);
      if (invalid) ids.push(errorId);
      if (ids.length) input.setAttribute('aria-describedby', ids.join(' '));
      else input.removeAttribute('aria-describedby');
    }
  }

  input.addEventListener('blur', () => {
    if (!supportsUserInvalid && input.value.trim()) {
      input.classList.toggle('user-invalid-fallback', !input.validity.valid);
    }
    syncInputAria();
  });

  input.addEventListener('input', () => {
    if (!supportsUserInvalid) input.classList.remove('user-invalid-fallback');
    syncInputAria();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!input.checkValidity()) {
      if (!supportsUserInvalid) input.classList.add('user-invalid-fallback');
      syncInputAria();
      input.focus();
      return;
    }

    const email = input.value.trim();
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Sending...';
    }
    if (statusEl) {
      statusEl.textContent = '';
      statusEl.classList.remove('is-success', 'is-error');
    }
    if (fallbackWrap) fallbackWrap.hidden = true;

    try {
      const res = await fetch('/api/downloads/email-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.message || 'Could not send link right now.');
      }

      setPipSlot('email-dialog', 'celebrate');
      if (statusEl) {
        statusEl.textContent = data.message || `Sent! Check ${email} when you’re back at your computer.`;
        statusEl.classList.add('is-success');
      }

      if (!data.delivered && fallbackWrap) {
        const linkUrl = data.downloadUrl || `${window.location.origin}/#download`;
        const subject = encodeURIComponent('Download Helm on my computer');
        const body = encodeURIComponent(`Grab Helm when I'm back at my desk:\n${linkUrl}`);
        if (mailtoBtn) mailtoBtn.href = `mailto:${encodeURIComponent(email)}?subject=${subject}&body=${body}`;
        if (copyBtn) {
          copyBtn.onclick = async () => {
            try {
              await navigator.clipboard.writeText(linkUrl);
              copyBtn.textContent = 'Copied!';
              setTimeout(() => {
                copyBtn.textContent = 'Copy link';
              }, 2000);
            } catch {
              // Ignore clipboard errors
            }
          };
        }
        fallbackWrap.hidden = false;
      }
    } catch (err) {
      if (statusEl) {
        statusEl.textContent =
          err instanceof Error ? err.message : 'Something went wrong. Please try again.';
        statusEl.classList.add('is-error');
      }
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Send me the link';
      }
    }
  });
}

function initDownloadLinks() {
  if (isMobileVisitor()) return;
  const primaryBtn = document.getElementById('download-primary-btn');
  const heroBtn = document.getElementById('hero-download-btn');
  const macBtn = document.getElementById('download-mac-btn');
  const winBtn = document.getElementById('download-win-btn');
  const linuxBtn = document.getElementById('download-linux-btn');
  const metaEl = document.getElementById('download-release-meta');

  if (!primaryBtn && !macBtn && !winBtn && !linuxBtn) return;

  const detectedOs = detectVisitorOs();
  const osLabels = {
    mac: { label: 'Download Helm for macOS', href: '/downloads/latest/mac' },
    win: { label: 'Download Helm for Windows', href: '/downloads/latest/win' },
    linux: { label: 'Download Helm for Linux', href: '/downloads/latest/linux' },
  };
  const chosen = osLabels[detectedOs] || osLabels.mac;

  if (primaryBtn) {
    primaryBtn.textContent = chosen.label;
    primaryBtn.setAttribute('href', chosen.href);
  }
  if (heroBtn) {
    heroBtn.textContent = `${chosen.label} — Free`;
  }

  fetch('/api/releases/latest')
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (!data || !data.downloads) return;
      const versionLabel = data.version ? `v${data.version}` : '';
      const downloads = data.downloads;

      if (macBtn) {
        const macAsset = downloads.mac || downloads.macArm64 || downloads.macX64;
        if (macAsset) {
          macBtn.setAttribute('href', macAsset.url || '/downloads/latest/mac');
          macBtn.textContent = `macOS (${versionLabel || '.dmg'})`;
          macBtn.title = `${macAsset.filename}${macAsset.sizeBytes ? ` · ${formatBytes(macAsset.sizeBytes)}` : ''}`;
        }
      }

      if (winBtn && downloads.win) {
        winBtn.setAttribute('href', downloads.win.url || '/downloads/latest/win');
        winBtn.textContent = `Windows (${versionLabel || '.exe'})`;
        winBtn.title = `${downloads.win.filename}${downloads.win.sizeBytes ? ` · ${formatBytes(downloads.win.sizeBytes)}` : ''}`;
      }

      if (linuxBtn && downloads.linux) {
        linuxBtn.setAttribute('href', downloads.linux.url || '/downloads/latest/linux');
        linuxBtn.textContent = `Linux (${versionLabel || '.AppImage'})`;
        linuxBtn.title = `${downloads.linux.filename}${downloads.linux.sizeBytes ? ` · ${formatBytes(downloads.linux.sizeBytes)}` : ''}`;
      }

      if (primaryBtn) {
        const activeAsset =
          detectedOs === 'win'
            ? downloads.win
            : detectedOs === 'linux'
              ? downloads.linux
              : downloads.mac || downloads.macArm64 || downloads.macX64;
        if (activeAsset) {
          primaryBtn.setAttribute('href', activeAsset.url || chosen.href);
          if (versionLabel) primaryBtn.textContent = `${chosen.label} (${versionLabel})`;
        }
      }

      if (metaEl && downloads.macX64 && downloads.macArm64) {
        const intelLink = document.createElement('a');
        intelLink.href = '/downloads/latest/mac-x64';
        intelLink.textContent = 'Intel Mac (.dmg)';
        metaEl.appendChild(document.createTextNode(' · '));
        metaEl.appendChild(intelLink);
      }
    })
    .catch(() => {
      // Keep default links if API is unavailable
    });
}

hydrateAllPipSlots();
initResponsiveNavbar();
initHeroDemo();
initPipPlayground();
initRoleSwitcher();
initSavingsCalculator();
initPipCornerWidget();
initIntegrationsFilter();
initPricingPage();
initMobileEmailLinkDialog();
initDownloadLinks();
