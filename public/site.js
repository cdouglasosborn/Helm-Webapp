// Progressive enhancement for Helm Website:
// 1. Responsive Navbar (modern-web-guidance: navbar)
// 2. Interactive Hero Showcase Tabs + live Rapid-Add & Mini HUD animation (modern-web-guidance: tabs)
// 3. Scroll-driven animation fallback (modern-web-guidance: scroll-entry-exit-effects)
// 4. Integrations live search & category filter
// 5. Pricing page Monthly/Annual toggle + Stripe Checkout

if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
  import('https://unpkg.com/@oddbird/popover-polyfill@latest/dist/popover.min.js').catch(() => {});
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

function formatCapacityMinutes(totalMins) {
  const safe = Math.max(0, Math.round(totalMins));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

function initHeroDemo() {
  const form = document.getElementById('demo-rapid-form');
  const input = document.getElementById('demo-rapid-input');
  const tokensWrap = document.getElementById('demo-parsed-tokens');
  const taskList = document.getElementById('demo-task-list');
  const hudWrap = document.getElementById('demo-mini-hud');
  const hudTitle = document.getElementById('demo-hud-title');
  const hudSub = document.getElementById('demo-hud-sub');
  const hudTimer = document.getElementById('demo-hud-timer');
  const hudPause = document.getElementById('demo-hud-pause');
  const rainToggle = document.getElementById('demo-rain-toggle');
  const hudClose = document.getElementById('demo-hud-close');
  const surpriseBtn = document.getElementById('demo-surprise-btn');
  const beginAgainBtn = document.getElementById('demo-begin-again-btn');
  const stageHint = document.getElementById('demo-stage-hint');
  const timeline = document.getElementById('demo-timeline');
  const scheduledSlotsWrap = document.getElementById('demo-scheduled-slots');
  const dropZone = document.getElementById('demo-drop-zone');
  const nextSlotHourEl = document.getElementById('demo-next-slot-hour');
  const scheduledCountEl = document.getElementById('demo-scheduled-count');
  const capacityPill = document.getElementById('demo-capacity-pill');
  const capacityStatus = document.getElementById('demo-capacity-status');
  const capacityBar = document.getElementById('demo-capacity-bar');
  const loadFill = document.getElementById('demo-load-fill');
  const rolloverBanner = document.getElementById('demo-rollover-banner');
  const rolloverTitle = document.getElementById('demo-rollover-title');
  const rolloverSub = document.getElementById('demo-rollover-sub');
  const rolloverList = document.getElementById('demo-rollover-list');
  const rolloverUndoBtn = document.getElementById('demo-rollover-undo');
  const guidePills = Array.from(document.querySelectorAll('[data-demo-guide]'));

  if (!form || !input || !taskList) return;

  const BASELINE_MINS = 150; // 09:00 Daily Plan (30m) + 09:30 Deep Work (90m) + 11:00 Sync (30m)
  const DAILY_LIMIT_MINS = 360; // 6h calm daily guardrail
  const SLOT_HOURS = ['13:00', '14:00', '15:00', '16:00', '16:30'];

  const scheduledTasks = new Map();
  let rolledOverCards = [];
  let draggedTaskId = null;
  let taskCounter = 4;
  let surpriseCursor = 0;

  let timerInterval = null;
  let timerSecondsLeft = 120;
  let timerPaused = false;
  let activeHudTask = '';
  let activeHudApp = '#Helm';
  let rainCtx = null;
  let rainGain = null;
  let rainActive = false;

  const prefersReducedMotion = () =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function setStatusMessage(text) {
    if (stageHint) stageHint.textContent = text;
  }

  function pulseElement(el) {
    if (!el) return;
    el.classList.remove('is-just-updated');
    void el.offsetWidth;
    el.classList.add('is-just-updated');
    window.setTimeout(() => {
      el.classList.remove('is-just-updated');
    }, 900);
  }

  function markGuideStep(stepKey) {
    guidePills.forEach((pill) => {
      const key = pill.getAttribute('data-demo-guide');
      const isMatch = key === stepKey;
      pill.setAttribute('aria-pressed', String(isMatch));
      if (isMatch) pill.classList.add('is-completed');
    });
  }

  function getNextOpenSlotHour() {
    const used = new Set(Array.from(scheduledTasks.values()).map((item) => item.slotHour));
    return SLOT_HOURS.find((slot) => !used.has(slot)) || '16:45';
  }

  function updateCapacityUI() {
    let addedMins = 0;
    scheduledTasks.forEach((entry) => {
      addedMins += entry.mins;
    });

    const totalMins = BASELINE_MINS + addedMins;
    const ratio = Math.min(1, totalMins / DAILY_LIMIT_MINS);
    const formatted = formatCapacityMinutes(totalMins);
    const isOver = totalMins > DAILY_LIMIT_MINS;
    const isRolledOver = rolledOverCards.length > 0 && taskList.querySelectorAll('.demo-task-card:not(.is-done):not([hidden])').length === 0;

    let paceText = 'Calm pace';
    if (isRolledOver) {
      paceText = 'Clean 5pm wrap-up';
    } else if (isOver) {
      paceText = 'Near limit · try Begin Again';
    } else if (totalMins >= 240) {
      paceText = 'Focused & realistic';
    }

    if (capacityPill) {
      capacityPill.textContent = `${formatted} / 6h planned`;
      capacityPill.classList.toggle('is-warn', isOver);
    }
    if (capacityStatus) {
      capacityStatus.textContent = `${formatted} / 6h · ${paceText}`;
    }
    if (capacityBar) {
      capacityBar.setAttribute('aria-valuenow', String(Math.min(totalMins, DAILY_LIMIT_MINS)));
      capacityBar.setAttribute('aria-valuetext', `${formatted} of 6 hours planned — ${paceText}`);
    }
    if (loadFill) {
      loadFill.style.transform = `scaleX(${Math.max(0.06, ratio).toFixed(3)})`;
      loadFill.classList.toggle('is-warn', isOver);
    }
    if (scheduledCountEl) {
      const totalBlocks = 3 + scheduledTasks.size;
      scheduledCountEl.textContent = `${totalBlocks} blocks`;
    }
    if (nextSlotHourEl) {
      nextSlotHourEl.textContent = getNextOpenSlotHour();
    }
  }

  function setRainAudio(enabled) {
    rainActive = enabled;
    if (rainToggle) {
      rainToggle.setAttribute('aria-pressed', String(enabled));
    }
    if (enabled) {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (!rainCtx) {
          rainCtx = new AudioCtx();
          const bufferSize = rainCtx.sampleRate * 2;
          const buffer = rainCtx.createBuffer(1, bufferSize, rainCtx.sampleRate);
          const data = buffer.getChannelData(0);
          let lastOut = 0;
          for (let i = 0; i < bufferSize; i += 1) {
            const white = Math.random() * 2 - 1;
            data[i] = (lastOut + 0.04 * white) / 1.04;
            lastOut = data[i];
            data[i] *= 1.8;
          }
          const source = rainCtx.createBufferSource();
          source.buffer = buffer;
          source.loop = true;

          const filter = rainCtx.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.value = 680;

          rainGain = rainCtx.createGain();
          rainGain.gain.value = 0.07;

          source.connect(filter);
          filter.connect(rainGain);
          rainGain.connect(rainCtx.destination);
          source.start();
        }
        if (rainCtx.state === 'suspended') {
          rainCtx.resume().catch(() => {});
        }
        if (rainGain) {
          rainGain.gain.setTargetAtTime(0.07, rainCtx.currentTime, 0.12);
        }
      } catch {
        // AudioContext unavailable or blocked
      }
    } else if (rainCtx && rainGain) {
      try {
        rainGain.gain.setTargetAtTime(0.0001, rainCtx.currentTime, 0.1);
      } catch {
        // Ignore audio fade errors
      }
    }
  }

  function renderParsedTokens() {
    if (!tokensWrap) return;
    const parsed = parseRapidTask(input.value);
    tokensWrap.textContent = '';
    if (!parsed.tokens.length) {
      tokensWrap.hidden = true;
      return;
    }
    tokensWrap.hidden = false;
    parsed.tokens.forEach((token) => {
      const chip = document.createElement('span');
      chip.className = token.tone ? `token-chip ${token.tone}` : 'token-chip';
      chip.textContent = token.label;
      tokensWrap.appendChild(chip);
    });
  }

  function updateHudTimerDisplay() {
    if (!hudTimer) return;
    const m = String(Math.floor(timerSecondsLeft / 60)).padStart(2, '0');
    const s = String(timerSecondsLeft % 60).padStart(2, '0');
    hudTimer.textContent = `${m}:${s}`;
  }

  function runTimerLoop() {
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = setInterval(() => {
      if (timerPaused) return;
      timerSecondsLeft -= 1;
      if (timerSecondsLeft <= 0) {
        clearInterval(timerInterval);
        timerInterval = null;
        if (hudTimer) hudTimer.textContent = 'Done!';
        if (hudSub) hudSub.textContent = '2-minute win complete · Keep rolling for the full block!';
        if (hudPause) hudPause.hidden = true;
        setPipSlot('hud', 'celebrate');
        setStatusMessage(`2-minute warm-up complete on "${activeHudTask}"`);
        return;
      }
      updateHudTimerDisplay();
    }, 1000);
  }

  function startTwoMinuteFocus(title, appTag) {
    activeHudTask = title;
    activeHudApp = appTag || '#Helm';
    timerSecondsLeft = 120;
    timerPaused = false;

    if (hudWrap) {
      hudWrap.hidden = false;
      pulseElement(hudWrap);
    }
    if (hudTitle) hudTitle.textContent = `2m Warm-up: ${title}`;
    if (hudSub) {
      hudSub.textContent = `Mini Focus HUD · ${activeHudApp} · ${rainActive ? 'Soft Rain on' : 'Low-friction start'}`;
    }
    if (hudPause) {
      hudPause.hidden = false;
      hudPause.textContent = 'Pause';
    }
    updateHudTimerDisplay();
    setPipSlot('hud', 'focus');
    markGuideStep('warmup');
    setStatusMessage(`2-minute warm-up started for "${title}"`);
    runTimerLoop();
  }

  function unscheduleTask(taskId, announce = true) {
    const entry = scheduledTasks.get(taskId);
    if (!entry) return;
    entry.slotEl.remove();
    scheduledTasks.delete(taskId);

    const card = taskList.querySelector(`.demo-task-card[data-task-id="${CSS.escape(taskId)}"]`);
    if (card) {
      card.classList.remove('is-scheduled');
      const btn = card.querySelector('[data-action="timebox"]');
      if (btn) {
        btn.textContent = '+ Timebox';
        btn.classList.remove('is-scheduled-btn');
        btn.setAttribute('aria-label', `Timebox ${entry.title}`);
      }
    }

    updateCapacityUI();
    if (announce) {
      setStatusMessage(`Removed "${entry.title}" from ${entry.slotHour} — capacity updated`);
    }
  }

  function timeboxTaskCard(card) {
    if (!card || !scheduledSlotsWrap) return;
    const taskId = card.dataset.taskId;
    if (!taskId) return;

    const title = card.querySelector('.demo-task-title')?.textContent?.trim() || 'Task';
    const mins = Number(card.dataset.mins) || 30;
    const app = (card.dataset.app || '#Helm').replace(/^#/, '');

    if (scheduledTasks.has(taskId)) {
      const existing = scheduledTasks.get(taskId);
      pulseElement(existing.slotEl);
      markGuideStep('timebox');
      setStatusMessage(`"${title}" is already timeboxed at ${existing.slotHour}`);
      return;
    }

    const slotHour = getNextOpenSlotHour();
    const slotEl = document.createElement('div');
    slotEl.className = 'timeline-slot is-dynamic-slot';
    slotEl.dataset.taskId = taskId;

    const hourSpan = document.createElement('span');
    hourSpan.className = 'slot-hour';
    hourSpan.textContent = slotHour;

    const block = document.createElement('div');
    block.className = 'cal-block is-scheduled';
    if (card.classList.contains('is-done')) {
      block.classList.add('is-done');
    }

    const row = document.createElement('div');
    row.className = 'cal-block-row';

    const blockTitle = document.createElement('span');
    blockTitle.className = 'cal-block-title';
    blockTitle.textContent = title;

    const rightWrap = document.createElement('div');
    rightWrap.className = 'cal-block-right';

    const badge = document.createElement('span');
    badge.className = 'cal-block-badge';
    badge.textContent = `${mins}m · ${app}`;

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'cal-block-remove';
    removeBtn.setAttribute('aria-label', `Remove ${title} from timeline`);
    removeBtn.textContent = '×';
    removeBtn.addEventListener('click', () => unscheduleTask(taskId, true));

    rightWrap.append(badge, removeBtn);
    row.append(blockTitle, rightWrap);
    block.appendChild(row);
    slotEl.append(hourSpan, block);
    scheduledSlotsWrap.appendChild(slotEl);

    scheduledTasks.set(taskId, { title, mins, app, slotHour, slotEl });

    card.classList.add('is-scheduled');
    const timeboxBtn = card.querySelector('[data-action="timebox"]');
    if (timeboxBtn) {
      timeboxBtn.textContent = slotHour;
      timeboxBtn.classList.add('is-scheduled-btn');
      timeboxBtn.setAttribute('aria-label', `Scheduled ${title} at ${slotHour} (click to unschedule)`);
    }

    updateCapacityUI();
    markGuideStep('timebox');
    pulseElement(block);
    pulseElement(capacityPill);
    setStatusMessage(`Timeboxed "${title}" (${mins}m) at ${slotHour} · capacity updated`);
  }

  function restoreRolledOverTasks(announce = true) {
    if (!rolledOverCards.length) return;
    rolledOverCards.forEach((card) => {
      card.hidden = false;
    });
    rolledOverCards = [];
    if (rolloverBanner) rolloverBanner.hidden = true;
    if (rolloverList) rolloverList.textContent = '';
    if (beginAgainBtn) beginAgainBtn.textContent = '🌅 Begin Again';
    updateCapacityUI();
    if (announce) {
      setStatusMessage('Restored tasks to Today — ready to plan or timebox');
    }
  }

  function triggerBeginAgain() {
    const openCards = Array.from(taskList.querySelectorAll('.demo-task-card:not(.is-done):not([hidden])'));

    if (!openCards.length && rolledOverCards.length > 0) {
      pulseElement(rolloverBanner);
      markGuideStep('rollover');
      setStatusMessage('Unfinished items are calmly parked for tomorrow — click Restore to Today to reset');
      return;
    }

    if (!openCards.length) {
      if (rolloverBanner) rolloverBanner.hidden = false;
      if (rolloverTitle) rolloverTitle.textContent = 'All clear for today!';
      if (rolloverSub) {
        rolloverSub.textContent = 'Every task is already checked off — zero overdue badges, ready for 5pm.';
      }
      if (rolloverList) rolloverList.textContent = '';
      setPipSlot('rollover', 'celebrate');
      markGuideStep('rollover');
      pulseElement(rolloverBanner);
      setStatusMessage('All tasks finished — calm 5pm wrap-up complete');
      return;
    }

    rolledOverCards = openCards;
    if (rolloverList) rolloverList.textContent = '';

    openCards.forEach((card) => {
      const taskId = card.dataset.taskId;
      if (taskId && scheduledTasks.has(taskId)) {
        unscheduleTask(taskId, false);
      }
      card.hidden = true;

      if (rolloverList) {
        const title = card.querySelector('.demo-task-title')?.textContent?.trim() || 'Task';
        const mins = Number(card.dataset.mins) || 30;
        const li = document.createElement('li');
        li.className = 'demo-rollover-item';

        const nameSpan = document.createElement('span');
        nameSpan.textContent = title;

        const tagSpan = document.createElement('span');
        tagSpan.className = 'token-chip emerald';
        tagSpan.textContent = `Tomorrow · ${mins}m`;

        li.append(nameSpan, tagSpan);
        rolloverList.appendChild(li);
      }
    });

    const count = openCards.length;
    if (rolloverTitle) {
      rolloverTitle.textContent = `${count} unfinished ${count === 1 ? 'task' : 'tasks'} calmly parked for tomorrow`;
    }
    if (rolloverSub) {
      rolloverSub.textContent = 'Zero red overdue badges — close your laptop at 5pm and start fresh tomorrow.';
    }
    if (rolloverBanner) {
      rolloverBanner.hidden = false;
      pulseElement(rolloverBanner);
    }
    if (beginAgainBtn) beginAgainBtn.textContent = '🌅 Parked for Tomorrow';
    setPipSlot('rollover', 'sleep');
    updateCapacityUI();
    markGuideStep('rollover');
    setStatusMessage(`Begin Again: parked ${count} unfinished ${count === 1 ? 'task' : 'tasks'} for tomorrow with zero overdue guilt`);
  }

  function createTaskCard(parsed) {
    const taskId = `t${taskCounter}`;
    taskCounter += 1;

    const card = document.createElement('div');
    card.className = 'demo-task-card';
    card.dataset.taskId = taskId;
    card.dataset.mins = String(parsed.mins);
    card.dataset.app = parsed.app || '#Helm';
    card.draggable = true;

    const main = document.createElement('div');
    main.className = 'demo-task-main';

    const grip = document.createElement('span');
    grip.className = 'demo-drag-grip';
    grip.setAttribute('aria-hidden', 'true');
    grip.textContent = '⋮⋮';

    const checkBtn = document.createElement('button');
    checkBtn.type = 'button';
    checkBtn.className = 'demo-check-btn';
    checkBtn.setAttribute('aria-label', `Mark ${parsed.title} done`);
    checkBtn.textContent = '✓';

    const copy = document.createElement('div');
    copy.className = 'demo-task-copy';

    const titleEl = document.createElement('div');
    titleEl.className = 'demo-task-title';
    titleEl.textContent = parsed.title;

    const meta = document.createElement('div');
    meta.className = 'demo-task-meta';

    const durChip = document.createElement('span');
    durChip.className = 'token-chip violet';
    durChip.textContent = `${parsed.mins}m`;
    meta.appendChild(durChip);

    if (parsed.app) {
      const appChip = document.createElement('span');
      appChip.className = 'token-chip';
      appChip.textContent = parsed.app.replace(/^#/, '');
      meta.appendChild(appChip);
    }
    if (parsed.season) {
      const seasonChip = document.createElement('span');
      seasonChip.className = 'token-chip gold';
      seasonChip.textContent = parsed.season;
      meta.appendChild(seasonChip);
    }

    copy.append(titleEl, meta);
    main.append(grip, checkBtn, copy);

    const actions = document.createElement('div');
    actions.className = 'demo-task-actions';

    const timeboxBtn = document.createElement('button');
    timeboxBtn.type = 'button';
    timeboxBtn.className = 'mini-action-btn';
    timeboxBtn.dataset.action = 'timebox';
    timeboxBtn.setAttribute('aria-label', `Timebox ${parsed.title}`);
    timeboxBtn.textContent = '+ Timebox';

    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.className = 'mini-action-btn primary';
    startBtn.dataset.action = 'start2m';
    startBtn.setAttribute('aria-label', `2m Start: ${parsed.title}`);
    startBtn.textContent = '2m Start';

    actions.append(timeboxBtn, startBtn);
    card.append(main, actions);
    return card;
  }

  input.addEventListener('input', renderParsedTokens);
  renderParsedTokens();
  updateCapacityUI();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const parsed = parseRapidTask(input.value);
    if (!parsed.title) return;

    if (rolledOverCards.length > 0 && rolloverBanner && !rolloverBanner.hidden) {
      restoreRolledOverTasks(false);
    }

    const card = createTaskCard(parsed);
    taskList.prepend(card);
    pulseElement(card);

    input.value = '';
    renderParsedTokens();
    setStatusMessage(`Added "${parsed.title}" (${parsed.mins}m) — drag onto timeline or hit + Timebox`);
  });

  taskList.addEventListener('click', (e) => {
    const card = e.target.closest('.demo-task-card');
    if (!card) return;
    const taskId = card.dataset.taskId;
    const title = card.querySelector('.demo-task-title')?.textContent?.trim() || 'Task';
    const app = card.dataset.app || '#Helm';

    if (e.target.closest('.demo-check-btn')) {
      const done = card.classList.toggle('is-done');
      if (taskId && scheduledTasks.has(taskId)) {
        const entry = scheduledTasks.get(taskId);
        entry.slotEl.querySelector('.cal-block')?.classList.toggle('is-done', done);
      }
      setStatusMessage(done ? `Checked off "${title}" ✓` : `Reopened "${title}"`);
      return;
    }

    if (e.target.closest('[data-action="timebox"]')) {
      if (taskId && scheduledTasks.has(taskId)) {
        unscheduleTask(taskId, true);
      } else {
        timeboxTaskCard(card);
      }
      return;
    }

    if (e.target.closest('[data-action="start2m"]')) {
      startTwoMinuteFocus(title, app);
    }
  });

  taskList.addEventListener('dragstart', (e) => {
    const card = e.target.closest('.demo-task-card');
    if (!card || !card.dataset.taskId) return;
    draggedTaskId = card.dataset.taskId;
    card.classList.add('is-dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', draggedTaskId);
    }
    if (dropZone) dropZone.classList.add('is-drop-ready');
  });

  taskList.addEventListener('dragend', () => {
    taskList.querySelectorAll('.demo-task-card.is-dragging').forEach((el) => {
      el.classList.remove('is-dragging');
    });
    draggedTaskId = null;
    if (timeline) timeline.classList.remove('is-drop-active');
    if (dropZone) dropZone.classList.remove('is-drop-ready', 'is-drop-active');
  });

  if (timeline) {
    timeline.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      timeline.classList.add('is-drop-active');
      if (dropZone) dropZone.classList.add('is-drop-active');
    });

    timeline.addEventListener('dragleave', (e) => {
      if (e.relatedTarget && timeline.contains(e.relatedTarget)) return;
      timeline.classList.remove('is-drop-active');
      if (dropZone) dropZone.classList.remove('is-drop-active');
    });

    timeline.addEventListener('drop', (e) => {
      e.preventDefault();
      timeline.classList.remove('is-drop-active');
      if (dropZone) dropZone.classList.remove('is-drop-ready', 'is-drop-active');
      const taskId = e.dataTransfer?.getData('text/plain') || draggedTaskId;
      if (!taskId) return;
      const card = taskList.querySelector(`.demo-task-card[data-task-id="${CSS.escape(taskId)}"]`);
      if (card) timeboxTaskCard(card);
    });
  }

  function scheduleNextOpenTask() {
    if (rolledOverCards.length > 0) {
      restoreRolledOverTasks(false);
    }
    const openUnscheduled = Array.from(
      taskList.querySelectorAll('.demo-task-card:not(.is-done):not(.is-scheduled):not([hidden])'),
    );
    if (openUnscheduled.length > 0) {
      timeboxTaskCard(openUnscheduled[0]);
      return;
    }
    const lastScheduled = Array.from(scheduledTasks.values()).at(-1);
    if (lastScheduled) {
      pulseElement(lastScheduled.slotEl);
      markGuideStep('timebox');
      setStatusMessage('All open tasks are timeboxed — add another above or start a 2m warm-up');
      return;
    }
    const fallbackCard = taskList.querySelector('.demo-task-card:not([hidden])');
    if (fallbackCard) timeboxTaskCard(fallbackCard);
  }

  dropZone?.addEventListener('click', scheduleNextOpenTask);

  guidePills.forEach((pill) => {
    pill.addEventListener('click', () => {
      const action = pill.getAttribute('data-demo-guide');
      if (action === 'timebox') {
        scheduleNextOpenTask();
        if (timeline && window.innerWidth < 768) {
          timeline.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
        }
      } else if (action === 'warmup') {
        if (rolledOverCards.length > 0) restoreRolledOverTasks(false);
        const target =
          taskList.querySelector('.demo-task-card.is-scheduled:not(.is-done):not([hidden])') ||
          taskList.querySelector('.demo-task-card:not(.is-done):not([hidden])');
        const title = target?.querySelector('.demo-task-title')?.textContent?.trim() || 'Review Q4 roadmap spec';
        const app = target?.dataset.app || '#Notion';
        startTwoMinuteFocus(title, app);
        if (hudWrap && window.innerWidth < 768) {
          hudWrap.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
        }
      } else if (action === 'rollover') {
        triggerBeginAgain();
      }
    });
  });

  surpriseBtn?.addEventListener('click', () => {
    if (rolledOverCards.length > 0) restoreRolledOverTasks(false);
    const openCards = Array.from(taskList.querySelectorAll('.demo-task-card:not(.is-done):not([hidden])'));
    // Pick deterministically starting with shortest quick win
    const sorted = [...openCards].sort((a, b) => (Number(a.dataset.mins) || 30) - (Number(b.dataset.mins) || 30));
    const chosen = sorted.length ? sorted[surpriseCursor % sorted.length] : null;
    surpriseCursor += 1;
    const title = chosen?.querySelector('.demo-task-title')?.textContent?.trim() || 'Reply to design feedback';
    const app = chosen?.dataset.app || '#Slack';
    startTwoMinuteFocus(title, app);
  });

  beginAgainBtn?.addEventListener('click', triggerBeginAgain);
  rolloverUndoBtn?.addEventListener('click', () => restoreRolledOverTasks(true));

  hudPause?.addEventListener('click', () => {
    timerPaused = !timerPaused;
    hudPause.textContent = timerPaused ? 'Resume' : 'Pause';
    if (hudSub) {
      hudSub.textContent = timerPaused
        ? `Mini Focus HUD · Paused on "${activeHudTask}"`
        : `Mini Focus HUD · ${activeHudApp} · ${rainActive ? 'Soft Rain on' : 'Low-friction start'}`;
    }
    setStatusMessage(timerPaused ? '2-minute warm-up paused' : '2-minute warm-up resumed');
  });

  rainToggle?.addEventListener('click', () => {
    setRainAudio(!rainActive);
    if (hudSub) {
      hudSub.textContent = rainActive
        ? 'Mini Focus HUD · Soft Rain playing softly'
        : 'Mini Focus HUD · Soft Rain muted';
    }
  });

  hudClose?.addEventListener('click', () => {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    timerPaused = false;
    setRainAudio(false);
    if (hudWrap) hudWrap.hidden = true;
    setStatusMessage('Mini Focus HUD closed · drag a task or try another step');
  });
}

function initPipPlayground() {
  const buttons = Array.from(document.querySelectorAll('[data-pip-scene]'));
  const badge = document.getElementById('playground-badge');
  const bubble = document.getElementById('playground-bubble');
  const mechTitle = document.getElementById('playground-mech-title');
  const note = document.getElementById('playground-note');
  if (!buttons.length || !bubble) return;

  const scenes = {
    stuck: {
      mood: 'curious',
      badge: '2-Minute Win',
      speech: '“Not sure where to start? Click ‘I don’t know what to do’ and let’s spend 2 minutes on one small, concrete step.”',
      mechTitle: 'How "I don’t know what to do" works',
      note: 'Pip scans your open tasks and calendar gaps to suggest a low-friction 2-minute entry point—no nagging, no mandatory virtual pet.',
    },
    split: {
      mood: 'happy',
      badge: 'BYO AI or Local Rules',
      speech: '“Want to split this spec into three 20-minute steps? Outline goals, draft trade-offs, and post for review.”',
      mechTitle: 'Bring your own key—or run 100% locally',
      note: 'Split overwhelming tasks into manageable steps using your own AI key (Gemini, Claude, or ChatGPT) or built-in local heuristics with zero cloud calls.',
    },
    flow: {
      mood: 'focus',
      badge: 'Full · Minimal · Quiet (Off)',
      speech: '“You’re in a focus block—stay in flow with zero interruptions. Adjust me anytime or turn me off in Settings.”',
      mechTitle: 'Configurable to match your workday',
      note: 'Switch between Full, Minimal, or Quiet (Off) in Settings. Optional drift nudges gently point you back to your focus block without harsh site locks.',
    },
    wrapup: {
      mood: 'sleep',
      badge: '5pm Wrap-Up',
      speech: '“It’s 4:55 PM—you finished 4h 20m across 3 deep-work blocks. Ready to summarize your day and park leftovers for tomorrow?”',
      mechTitle: 'Calm end-of-day summary',
      note: 'At 5pm, Pip summarizes what you completed and rolls unfinished tasks to tomorrow in one click so you can close your laptop cleanly.',
    },
  };

  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-pip-scene');
      const scene = scenes[key];
      if (!scene) return;
      buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      setPipSlot('playground', scene.mood);
      if (badge) badge.textContent = scene.badge;
      bubble.textContent = scene.speech;
      if (mechTitle) mechTitle.textContent = scene.mechTitle;
      if (note) note.textContent = scene.note;
    });
  });
}

function initRoleSwitcher() {
  const tabs = Array.from(document.querySelectorAll('.role-tab[role="tab"]'));
  if (!tabs.length) return;

  const panels = tabs
    .map((tab) => document.getElementById(`panel-${tab.getAttribute('data-role')}`))
    .filter(Boolean);

  function syncTabStops(selectedTab) {
    tabs.forEach((tab) => {
      tab.setAttribute('tabindex', tab === selectedTab ? '0' : '-1');
    });
  }

  function selectTab(selectedTab) {
    const selectedKey = selectedTab.getAttribute('data-role');
    tabs.forEach((tab) => {
      const isSelected = tab === selectedTab;
      tab.setAttribute('aria-selected', String(isSelected));
      tab.toggleAttribute('focusgroupstart', isSelected);
    });
    syncTabStops(selectedTab);
    panels.forEach((panel) => {
      const isActive = panel.id === `panel-${selectedKey}`;
      if (isActive) {
        panel.hidden = false;
        panel.setAttribute('tabindex', '0');
      } else {
        panel.hidden = 'until-found';
        panel.removeAttribute('tabindex');
      }
    });
    selectedTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  const initialSelected = tabs.find((tab) => tab.getAttribute('aria-selected') === 'true') || tabs[0];
  syncTabStops(initialSelected);

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('focus', () => selectTab(tab));
    tab.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      let nextIndex = -1;
      if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') nextIndex = 0;
      else if (event.key === 'End') nextIndex = tabs.length - 1;
      if (nextIndex !== -1) {
        event.preventDefault();
        tabs[nextIndex].focus();
      }
    });
  });

  panels.forEach((panel) => {
    panel.addEventListener('beforematch', () => {
      const key = panel.id.replace(/^panel-/, '');
      const matchingTab = tabs.find((t) => t.getAttribute('data-role') === key);
      if (matchingTab) selectTab(matchingTab);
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
    const annualSavings = Math.max(0, (monthlyTotal - 9) * 12);
    savingsEl.textContent = `$${annualSavings} / yr`;
    if (breakdownEl) {
      breakdownEl.textContent =
        selectedCount > 0
          ? `You’d spend $${monthlyTotal}/mo across ${selectedCount} ${selectedCount === 1 ? 'tool' : 'tools'} vs. $9/mo for Helm Pro (or $0 on Helm Free).`
          : 'Check any tools you use to compare against Helm Pro ($9/mo) or Helm Free ($0).';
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
      text: 'Helm Free is free forever — no card needed! You get Task Planning, 1 & 3-Day Calendar, Mini Timer with me (Pip!), 2-Minute Starts, single-task voice capture, live Monetary Focus ROI, Free Browser Guard, 1 primary calendar + .ics feeds, and up to 2 read-only task imports.',
    },
    sync: {
      mood: 'wink',
      text: 'Helm Free runs 100% locally on your computer with full offline support. Upgrade to Helm Pro to unlock AES-256-GCM Encrypted Cloud Sync V3 and the Helm Mobile companion across up to 5 devices.',
    },
    chrome: {
      mood: 'curious',
      text: 'Pair Helm with the Browser Extension for quiet, non-punitive drift reminders if you open an off-track site during a focus block.',
    },
    price: {
      mood: 'celebrate',
      text: 'Helm Pro is $9/mo billed annually ($12/mo monthly, or $79/yr Founding Member locked for life) — starting with a 30-day no-card free trial, instead of $16–$34/mo.',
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
  const promoLinkEl = document.getElementById('pricing-promo-link');
  const fairBillingNoteEl = document.getElementById('fair-billing-note');
  const foundingBannerEl = document.getElementById('founding-offer-banner');
  const foundingHeadlineEl = document.getElementById('founding-price-headline');
  const foundingMonthlyEquivEl = document.getElementById('founding-monthly-equiv');
  const foundingLinkEl = document.getElementById('founding-checkout-link');
  const breakEvenCopyEl = document.getElementById('break-even-copy');
  const stackReplaceProEl = document.getElementById('stack-replace-pro');

  if (!toggleBtns.length && !homeProPriceEl) return;

  let catalog = {
    defaultCurrency: 'USD',
    trialDays: 30,
    foundingOfferEnabled: true,
    foundingMemberCap: 500,
    currencies: {
      USD: { code: 'USD', symbol: '$', monthly: 12, annual: 108, annualMonthly: 9, foundingAnnual: 79, foundingMonthly: 6.58, vatIncluded: false, savePercent: 25 },
      GBP: { code: 'GBP', symbol: '£', monthly: 9, annual: 84, annualMonthly: 7, foundingAnnual: 64, foundingMonthly: 5.33, vatIncluded: true, savePercent: 22 },
      EUR: { code: 'EUR', symbol: '€', monthly: 10, annual: 96, annualMonthly: 8, foundingAnnual: 72, foundingMonthly: 6, vatIncluded: false, savePercent: 20 },
    },
  };

  let selectedInterval = 'annual';
  let isAlreadyUpgraded = false;

  const urlParams = new URLSearchParams(window.location.search);
  const queryInterval = (urlParams.get('interval') || '').trim().toLowerCase();
  if (queryInterval === 'monthly' || queryInterval === 'annual') {
    selectedInterval = queryInterval;
  }
  const queryCurrency = normalizeCurrency(urlParams.get('currency'));
  const queryPromo = (urlParams.get('promo') || '').trim().toUpperCase();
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

  function buildBillingUrl() {
    const billingParams = new URLSearchParams();
    billingParams.set('interval', selectedInterval);
    billingParams.set('currency', selectedCurrency);
    if (queryPromo) {
      billingParams.set('promo', queryPromo);
    }
    return `/billing?${billingParams.toString()}`;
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

    if (priceEl && noteEl) {
      if (originalPriceEl) originalPriceEl.hidden = true;
      priceEl.textContent = formattedPrice;
      const vatSuffix = tier.vatIncluded ? ' (inc. VAT)' : '';
      if (periodEl) periodEl.textContent = `/ month${vatSuffix}`;
      if (selectedInterval === 'annual') {
        const savePart = tier.savePercent > 0 ? ` · Save ${tier.savePercent}%` : '';
        noteEl.textContent = `Billed ${formattedAnnualTotal}/year${vatSuffix}${savePart} · ${trialDays}-day free trial included`;
      } else {
        noteEl.textContent = `Billed monthly${vatSuffix} · Cancel anytime · ${trialDays}-day free trial included`;
      }
      if (checkoutBtn) {
        checkoutBtn.textContent = isAlreadyUpgraded
          ? 'Manage Your Billing'
          : `Start ${trialDays}-Day Free Trial`;
      }
    }

    if (fairBillingNoteEl) {
      const vatNote = tier.vatIncluded ? ' All GBP prices include UK VAT.' : '';
      fairBillingNoteEl.textContent =
        `Fair monthly billing: no 2× lock-in penalty. Try Pro free for ${trialDays} days, pay monthly if you prefer flexibility, or save ${tier.savePercent}% annually.${vatNote}`;
    }

    if (foundingBannerEl) {
      foundingBannerEl.hidden = catalog.foundingOfferEnabled === false;
      const formattedFoundingAnnual = formatMoney(tier.foundingAnnual || 79, tier.symbol);
      const foundingMonthlyVal = tier.foundingMonthly || Math.round(((tier.foundingAnnual || 79) / 12) * 100) / 100;
      const formattedFoundingMonthly = formatMoney(foundingMonthlyVal, tier.symbol);
      const vatTag = tier.vatIncluded ? ' inc. VAT' : '';
      if (foundingHeadlineEl) {
        foundingHeadlineEl.textContent = `${formattedFoundingAnnual}/yr${vatTag}`;
      }
      if (foundingMonthlyEquivEl) {
        foundingMonthlyEquivEl.textContent = `${formattedFoundingMonthly}/mo`;
      }
      if (foundingLinkEl) {
        const foundingParams = new URLSearchParams();
        foundingParams.set('interval', 'founding');
        foundingParams.set('currency', selectedCurrency);
        foundingLinkEl.setAttribute('href', `/billing?${foundingParams.toString()}`);
      }
    }

    if (breakEvenCopyEl) {
      const assumedRate = selectedCurrency === 'GBP' ? 40 : selectedCurrency === 'EUR' ? 45 : 50;
      const breakEvenMins = Math.max(1, Math.round((tier.annualMonthly / assumedRate) * 60));
      breakEvenCopyEl.innerHTML =
        `At ${tier.symbol}${assumedRate}/hr, Helm Pro (${formattedAnnualMonthly}/mo) pays for the entire month if it saves you <strong>${breakEvenMins} minutes</strong> &mdash; one rescued tab rabbit hole.`;
    }

    if (stackReplaceProEl) {
      stackReplaceProEl.textContent = `${formattedAnnualMonthly}/mo`;
    }

    if (promoLinkEl) {
      promoLinkEl.setAttribute('href', buildBillingUrl());
    }

    if (compareFreeEl) {
      compareFreeEl.textContent = `Helm Free (${formattedZero})`;
    }
    if (compareProEl) {
      compareProEl.textContent = `Helm Pro (${formattedPrice}/mo)`;
    }
  }

  toggleBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedInterval = btn.getAttribute('data-billing-interval') || 'annual';
      renderPricing();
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
          selectedCurrency = serverDetected;
        } else if (!clientGeoCurrency) {
          selectedCurrency = serverDetected || serverDefault || selectedCurrency;
        }
      }
      renderPricing();
    })
    .catch(() => {});

  checkoutBtn?.addEventListener('click', () => {
    window.location.href = buildBillingUrl();
  });

  // Check if visitor is already signed in and already on Helm Pro (lazy-loaded on /pricing only)
  if (checkoutBtn) {
    import('/firebase-web-auth.js?v=20261131')
      .then(({ getFreshWebIdToken }) => getFreshWebIdToken())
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
            }
          }
        } catch {
          // Non-fatal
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

  function openEmailLinkDialog(e) {
    if (!dialog || typeof dialog.showModal !== 'function') return;
    e.preventDefault();
    if (statusEl) {
      statusEl.textContent = '';
      statusEl.classList.remove('is-success', 'is-error');
    }
    if (fallbackWrap) fallbackWrap.hidden = true;
    setPipSlot('email-dialog', 'wink');
    dialog.showModal();
  }

  const mobile = isMobileVisitor();
  if (mobile) {
    document.body.classList.add('is-mobile-device');
    document.querySelectorAll('[data-mobile-email-cta]').forEach((cta) => {
      cta.textContent = 'Email me a link';
      cta.addEventListener('click', openEmailLinkDialog);
    });
  }

  document.querySelectorAll('[data-open-email-dialog]').forEach((trigger) => {
    trigger.addEventListener('click', openEmailLinkDialog);
  });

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
  const mobile = isMobileVisitor();
  const primaryBtn = document.getElementById('download-primary-btn');
  const heroBtn = document.getElementById('hero-download-btn');
  const heroOsBtns = Array.from(document.querySelectorAll('[data-hero-os]'));
  const macBtn = document.getElementById('download-mac-btn');
  const winBtn = document.getElementById('download-win-btn');
  const linuxBtn = document.getElementById('download-linux-btn');
  const metaEl = document.getElementById('download-release-meta');

  if (!primaryBtn && !heroBtn && !macBtn && !winBtn && !linuxBtn) return;

  const detectedOs = detectVisitorOs();
  const osLabels = {
    mac: { name: 'macOS', label: 'Download Helm for macOS', href: '/downloads/latest/mac' },
    win: { name: 'Windows', label: 'Download Helm for Windows', href: '/downloads/latest/win' },
    linux: { name: 'Linux', label: 'Download Helm for Linux', href: '/downloads/latest/linux' },
  };
  let selectedHeroOs = osLabels[detectedOs] ? detectedOs : 'mac';
  let latestDownloads = null;

  function resolveHeroAssetUrl(os) {
    const fallback = (osLabels[os] || osLabels.mac).href;
    if (!latestDownloads) return fallback;
    const asset =
      os === 'win'
        ? latestDownloads.win
        : os === 'linux'
          ? latestDownloads.linux
          : latestDownloads.mac || latestDownloads.macArm64 || latestDownloads.macX64;
    return asset?.url || fallback;
  }

  function applyHeroOs(os) {
    selectedHeroOs = osLabels[os] ? os : 'mac';
    const meta = osLabels[selectedHeroOs];
    if (heroBtn) {
      heroBtn.setAttribute('href', resolveHeroAssetUrl(selectedHeroOs));
      heroBtn.setAttribute('aria-label', `Download Helm for Free (${meta.name})`);
      heroBtn.title = `Download for ${meta.name}`;
    }
    heroOsBtns.forEach((btn) => {
      const isSelected = btn.dataset.heroOs === selectedHeroOs;
      btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    });
  }

  applyHeroOs(selectedHeroOs);
  heroOsBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      applyHeroOs(btn.dataset.heroOs || 'mac');
    });
  });

  if (mobile) return;

  const chosen = osLabels[selectedHeroOs] || osLabels.mac;

  if (primaryBtn) {
    primaryBtn.textContent = chosen.label;
    primaryBtn.setAttribute('href', chosen.href);
  }

  fetch('/api/releases/latest')
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (!data || !data.downloads) return;
      const versionLabel = data.version ? `v${data.version}` : '';
      const downloads = data.downloads;
      latestDownloads = downloads;
      applyHeroOs(selectedHeroOs);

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
