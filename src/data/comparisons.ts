export type CompetitorId = 'sunsama' | 'akiflow' | 'motion' | 'reclaim' | 'todoist';

export type CellSupport = 'yes' | 'no' | 'partial';

export interface MatrixRow {
  feature: string;
  detail: string;
  helm: { status: CellSupport; note?: string };
  competitors: Record<CompetitorId, { status: CellSupport; note?: string }>;
}

export interface CompetitorProfile {
  slug: CompetitorId;
  name: string;
  shortName: string;
  tagline: string;
  priceLabel: string;
  priceSub: string;
  accent: string;
  monogram: string;
  heroTitle: string;
  heroSubtitle: string;
  verdictTitle: string;
  verdictBody: string;
  keyDifferences: Array<{
    title: string;
    helmPoint: string;
    competitorPoint: string;
  }>;
  chooseHelmIf: string[];
  chooseCompetitorIf: string[];
  migrationSteps: Array<{
    step: string;
    title: string;
    body: string;
  }>;
}

export const COMPETITOR_ORDER: CompetitorId[] = [
  'sunsama',
  'akiflow',
  'motion',
  'reclaim',
  'todoist',
];

export const COMPETITORS: Record<CompetitorId, CompetitorProfile> = {
  sunsama: {
    slug: 'sunsama',
    name: 'Sunsama',
    shortName: 'Sunsama',
    tagline: 'Guided daily planning & calm workdays',
    priceLabel: '$16/mo',
    priceSub: 'billed annually · no free plan',
    accent: '#ea580c',
    monogram: 'S',
    heroTitle: 'Helm vs. Sunsama',
    heroSubtitle:
      'Both Helm and Sunsama believe in calm, intentional workdays instead of endless to-do lists. Helm brings that ritual to a local-first desktop app with active distraction blocking, 37+ integrations, a Free Forever plan, and Pro for less than half the monthly cost.',
    verdictTitle: 'Calm daily rituals — plus active focus protection and local-first privacy',
    verdictBody:
      'Sunsama pioneered guided daily planning and shutdowns, and it does them well. Where Helm pulls ahead is what happens between planning and shutdown: an always-on-top Mini Focus HUD with 2-Minute Warm-ups, macOS Shield Mode app-drift nudges, the cross-browser Sad Pip Procrastination Guard & Calm Mode feed blocker, unified search across local files & browser tabs, and 100% local SQLite storage — starting at $0 forever.',
    keyDifferences: [
      {
        title: 'Local-First Speed & Privacy vs. Cloud-Only',
        helmPoint:
          'Stores tasks, calendar blocks, and focus stats locally in SQLite on your device. Works completely offline with optional AES-256-GCM encrypted Cloud Sync.',
        competitorPoint:
          'Cloud-hosted workspace requiring an internet connection and storing your daily plans on third-party servers.',
      },
      {
        title: 'Active Distraction Blocking Built In',
        helmPoint:
          'Includes macOS Shield Mode (detects when you drift from your #TargetApp) plus the Helm Browser Extension with Sad Pip Guard, Calm Mode feed hiding, and Daily Distraction Allowance.',
        competitorPoint:
          'Provides a passive focus timer and Pomodoro mode, but does not detect app drift or block distracting feeds in your browser.',
      },
      {
        title: '37 Native Integrations & Unified Local Search',
        helmPoint:
          'Connects 37 apps with 2-way sync, multi-account calendars, inline + Create, and a global ⌘K search that indexes tasks, apps, Mac apps, local files, and open browser tabs.',
        competitorPoint:
          'Supports around 10 core integrations (Google/Outlook Calendar, Gmail, Slack, Jira, Asana, Linear, Notion, Todoist, Trello) without local file or browser tab search.',
      },
      {
        title: 'Transparent Pricing & Free Forever Tier',
        helmPoint:
          'Helm Free is $0 forever (including 1 primary calendar, .ics feeds, 2 read-only task imports, single-task voice capture, live monetary Focus ROI, Daily Plan, Wrap Up, Mini HUD & Browser Guard). Helm Pro is $9/mo annual ($12/mo monthly, or $79/yr Founding Member) with a 30-day free trial.',
        competitorPoint:
          'Starts at $16/mo billed annually ($20/mo monthly) with a 14-day trial and no free tier.',
      },
    ],
    chooseHelmIf: [
      'You want guided Daily Planning, Wrap Up Day, and Begin Again — plus active app-drift and browser distraction blocking.',
      'You prefer a local-first desktop app that works offline with optional Pro AES-256-GCM encrypted Cloud Sync V3 & Mobile companion.',
      'You want to bring your own AI (Google Gemini, ChatGPT, or Claude) with zero AI credit caps — or use zero AI at all.',
      'You want a generous Free Forever plan or Pro at $9/mo annual instead of $16–$20/mo.',
    ],
    chooseCompetitorIf: [
      'You prefer a browser-first web app with a dedicated team-channel alignment view.',
      'You specifically want Sunsama’s built-in weekly objective sharing inside Slack channels.',
    ],
    migrationSteps: [
      {
        step: '01',
        title: 'Connect your existing calendar & task tools in 1 click',
        body: 'Link Google Calendar, Outlook, Linear, Notion, Asana, Jira, Slack, or Todoist — Helm immediately pulls your active items and colour-codes each calendar.',
      },
      {
        step: '02',
        title: 'Run your first 3-step Daily Plan (⌘ ⇧ P)',
        body: 'Review newly added items, calendar events, and carry-overs, then drag tasks onto the timeline or press Auto Add to protect your Peak Focus Window.',
      },
      {
        step: '03',
        title: 'Turn on Mini HUD & Browser Guard',
        body: 'Start any task with a frictionless 2-Minute Warm-up and let Captain Pip gently steer you back if you drift into distracting apps or feeds.',
      },
    ],
  },

  akiflow: {
    slug: 'akiflow',
    name: 'Akiflow',
    shortName: 'Akiflow',
    tagline: 'Keyboard-first command bar & time-blocking',
    priceLabel: '$19/mo',
    priceSub: 'billed annually · no free plan',
    accent: '#4f46e5',
    monogram: 'A',
    heroTitle: 'Helm vs. Akiflow',
    heroSubtitle:
      'Love Akiflow’s keyboard speed and unified inbox, but tired of $19–$34/mo subscriptions and cloud-only lock-in? Helm combines command-bar speed, 37 integrations, one-click Auto Add, and built-in distraction blocking — local-first and starting at $0.',
    verdictTitle: 'Keyboard-first command speed — with Auto Add, distraction shields, and a $0 tier',
    verdictBody:
      'Akiflow excels at quick capture and manual drag-and-drop time-blocking. Helm matches that keyboard-first velocity (global Ctrl+Space summon, ⌘K unified search, rapid-add tokens like ~45m @today !high #Figma ^launch, J/K/S/D/B triage) while adding one-click Auto Add with Undo, macOS Shield Mode, cross-browser Calm Mode, Captain Pip AI coaching, and local SQLite privacy.',
    keyDifferences: [
      {
        title: 'One-Click Auto Add & Peak Focus Protection',
        helmPoint:
          'Staggered Auto Add schedules your day around meetings while protecting your Peak Focus Window — with 1-click Undo and a daily capacity bar.',
        competitorPoint:
          'Time-blocking is manual drag-and-drop without built-in auto-scheduling around peak focus windows.',
      },
      {
        title: 'App-Drift Shield & Browser Procrastination Guard',
        helmPoint:
          'Actively detects when you wander away from your #TargetApp on macOS and pairs with the Helm Browser Extension to hide YouTube/X/LinkedIn/Reddit feeds.',
        competitorPoint:
          'Offers a focus mode view inside the app, but no OS-level app-drift detection or browser feed blocking.',
      },
      {
        title: 'Local Files, Mac Apps & Browser Tab Search',
        helmPoint:
          'Press ⌘K or / to search Tasks, Calendar, 37 Connected Apps, Mac Apps, Local Files, and Open Browser Tabs/History — and drag any result onto your calendar.',
        competitorPoint:
          'Command bar focuses on task capture and connected cloud tools without indexing local files or open browser tabs.',
      },
      {
        title: 'Dramatically Lower Cost & No Subscription Lock-In',
        helmPoint:
          'Free Forever plan, or Helm Pro at $9/mo annual ($12/mo monthly — fair billing with no 2× penalty) and a 30-day free trial.',
        competitorPoint:
          'Costs $19/mo billed annually ($34/mo billed monthly) with a 7-day trial and no free plan.',
      },
    ],
    chooseHelmIf: [
      'You love keyboard-first rapid capture and shortcuts, but also want one-click Auto Add and an "I don’t know what to do" next-step picker.',
      'You want to protect your focus with macOS Shield Mode and cross-browser Calm Mode.',
      'You want 37 native integrations and local-first SQLite storage without paying $19–$34/mo.',
    ],
    chooseCompetitorIf: [
      'You rely heavily on built-in external meeting scheduling links (Calendly-style shareable availability slots) inside your planner.',
    ],
    migrationSteps: [
      {
        step: '01',
        title: 'Keep your keyboard muscle memory',
        body: 'Use Ctrl+Space from anywhere to capture tasks with natural tokens (~30m @today !high #Linear), and press ⌘1–7, J/K, →, and Space to triage without touching your mouse.',
      },
      {
        step: '02',
        title: 'Sync all your calendars & task tools',
        body: 'Connect multiple Google/Outlook calendars with independent colour coding plus up to 37 tools with 2-way sync and Zapier webhooks.',
      },
      {
        step: '03',
        title: 'Unlock Focus ROI & Weekly Patterns',
        body: 'Track real Focus ROI, Flow Chain combos, and automatically discover your Peak Focus Window and most frequent detours each Friday.',
      },
    ],
  },

  motion: {
    slug: 'motion',
    name: 'Motion',
    shortName: 'Motion',
    tagline: 'Automated AI calendar reshuffling',
    priceLabel: '$19/mo',
    priceSub: 'billed annually · no free plan',
    accent: '#0284c7',
    monogram: 'M',
    heroTitle: 'Helm vs. Motion',
    heroSubtitle:
      'Motion takes control of your calendar with rigid AI reshuffling — and charges $19–$34/mo to do it. Helm keeps you in the captain’s seat with calm one-click Auto Add (with Undo), 37 real task integrations, active distraction blocking, and optional BYOK AI.',
    verdictTitle: 'You stay at the helm — calm human-first scheduling without AI chaos',
    verdictBody:
      'Motion’s auto-scheduler constantly moves blocks around whenever a meeting changes, which can leave your day feeling unpredictable — and it lacks deep 2-way task integrations and focus rituals. Helm gives you one-click Auto Add with choreographed placement and instant Undo, 37 native integrations so tasks stay where your team works, guided Daily Plan & Wrap Up rituals, and Captain Pip to help you actually start and finish work.',
    keyDifferences: [
      {
        title: 'Calm Auto Add with Undo vs. Constant AI Reshuffling',
        helmPoint:
          'One-click Auto Add slots your chosen tasks into your Peak Focus Windows around meetings — and never silently scrambles your schedule behind your back.',
        competitorPoint:
          'Continuously auto-reshuffles your entire calendar, which can feel jarring when you want predictable blocks.',
      },
      {
        title: '37 Two-Way Task App Integrations',
        helmPoint:
          'Natively pulls from and syncs back to Linear, Jira, GitHub, Notion, Asana, ClickUp, Todoist, Slack, Gmail, and 28 more tools.',
        competitorPoint:
          'Expects you to migrate tasks into Motion’s own PM system, with minimal native 2-way task app integrations.',
      },
      {
        title: 'Built to Help You Start & Stay Focused',
        helmPoint:
          '2-Minute Warm-up starts, floating Mini HUD with ambient Rain/Brown Noise, Flow Chain combos, macOS Shield Mode, and Sad Pip Browser Guard.',
        competitorPoint:
          'Focuses on calendar scheduling and project management rather than active distraction blocking or warm-up focus timers.',
      },
      {
        title: 'Optional BYOK AI & Local-First Privacy',
        helmPoint:
          'Use Google Gemini, ChatGPT, or Claude with your own encrypted key — or turn AI off completely. Local SQLite storage included from $0.',
        competitorPoint:
          'Proprietary cloud AI only, starting at $19/mo annual ($34/mo monthly) with no free plan.',
      },
    ],
    chooseHelmIf: [
      'You want to keep tasks in Linear, Notion, Jira, Asana, or Todoist instead of moving your whole team into a new PM tool.',
      'You want predictable daily time-blocking with optional 1-click Auto Add, Daily Rituals, and distraction blocking.',
      'You want local-first privacy, optional BYOK AI, and a Free Forever tier.',
    ],
    chooseCompetitorIf: [
      'You want a cloud project-management suite for a team that automatically reshuffles deadlines across multiple team members and includes booking links.',
    ],
    migrationSteps: [
      {
        step: '01',
        title: 'Connect your calendars & real task tools',
        body: 'Bring in Google/Outlook Calendar plus the tools your team already uses (Linear, Jira, Notion, Asana, Slack, Gmail) with 2-way sync.',
      },
      {
        step: '02',
        title: 'Let Auto Add build your day — on your terms',
        body: 'Click Auto Add to slot tasks into open focus windows, resize blocks directly on the grid, or hit Undo in one click.',
      },
      {
        step: '03',
        title: 'Beat inertia with 2-Minute Start & "Surprise me"',
        body: 'Whenever you feel stuck, open the Compass picker (⌘6) for a 2-minute win powered by Gemini, ChatGPT, Claude, or local smart planning.',
      },
    ],
  },

  reclaim: {
    slug: 'reclaim',
    name: 'Reclaim.ai',
    shortName: 'Reclaim.ai',
    tagline: 'Automated calendar defense & habits',
    priceLabel: 'Free / $10/mo',
    priceSub: 'Lite free · Starter $10/mo annual',
    accent: '#2563eb',
    monogram: 'R',
    heroTitle: 'Helm vs. Reclaim.ai',
    heroSubtitle:
      'Reclaim.ai is great at defending calendar habits in the background. Helm is a complete local-first daily workspace — uniting task planning, 37 integrations, a floating Mini Focus HUD, guided rituals, and active distraction blocking.',
    verdictTitle: 'More than calendar defense — a complete workspace for doing the work',
    verdictBody:
      'Reclaim.ai lives primarily as a background calendar layer for habits, buffers, and team 1:1s. Helm gives you the calm daily cockpit where you actually plan, search, start 2-minute warm-ups, block browser & app distractions, and review your Focus ROI at the end of the day.',
    keyDifferences: [
      {
        title: 'Full Focus Workspace vs. Background Calendar Sync',
        helmPoint:
          'Combines Task Planner, 1–7 Day Time-Blocking Calendar, Unified Search, Inbox, Mini Focus HUD, and Daily Rituals in one native desktop app.',
        competitorPoint:
          'Primarily a web-based calendar automation layer without a native desktop focus HUD, daily shutdown ritual, or distraction blocker.',
      },
      {
        title: '37 Integrations & Local Search',
        helmPoint:
          '37 OAuth apps + Zapier + local file, Mac app, and browser tab search in ⌘K.',
        competitorPoint:
          'Integrates with ~7 core tools (Asana, Jira, Linear, Todoist, ClickUp, Google Tasks, Slack).',
      },
      {
        title: 'Active Distraction Protection',
        helmPoint:
          'macOS Shield Mode + Chrome/Firefox/Safari Sad Pip Guard & Calm Mode feed hiding.',
        competitorPoint:
          'Defends time on your calendar, but does not stop you from opening distracting apps or feeds during that block.',
      },
    ],
    chooseHelmIf: [
      'You want an actual daily planning & focus execution workspace, not just background calendar blocks.',
      'You want guided Daily Planning, Wrap Up Day, Mini Focus HUD, and Browser Guard.',
      'You want local-first offline storage and 37 integrations.',
    ],
    chooseCompetitorIf: [
      'You mainly need automated smart 1:1 scheduling and external booking links for a large team inside Google Calendar.',
    ],
    migrationSteps: [
      {
        step: '01',
        title: 'Sync Google or Outlook Calendar with colour coding',
        body: 'Connect work and personal calendars and choose whether Helm timeblocks appear by task title, a custom label like "Task Focus", or stay local.',
      },
      {
        step: '02',
        title: 'Protect your Peak Focus Window',
        body: 'Weekly Patterns detects your highest-focus hours automatically so Auto Add protects them with one click.',
      },
      {
        step: '03',
        title: 'Pair calendar blocks with Mini HUD & Shield Mode',
        body: 'Turn protected calendar time into finished work with 2-minute starts, ambient rain audio, and gentle drift nudges.',
      },
    ],
  },

  todoist: {
    slug: 'todoist',
    name: 'Todoist',
    shortName: 'Todoist',
    tagline: 'Classic task manager & quick capture',
    priceLabel: 'Free / $4/mo',
    priceSub: 'Beginner free · Pro $4/mo annual',
    accent: '#dc2626',
    monogram: 'T',
    heroTitle: 'Helm vs. Todoist',
    heroSubtitle:
      'Todoist is a beloved list manager — in fact, Helm has a native 2-way Todoist integration so you don’t even have to leave it. Helm turns raw task lists into a finished workday with time-blocking, Mini Focus HUD, daily rituals, and distraction blocking.',
    verdictTitle: 'Turn your task list into a finished workday (or connect Todoist directly)',
    verdictBody:
      'Todoist makes capturing tasks effortless, but a long list of due dates still leaves you wondering what to work on right now. Helm brings time-blocking, daily capacity math, 2-Minute Warm-ups, macOS Shield Mode, and Sad Pip Browser Guard — and with native 2-way Todoist sync, you can even use both together.',
    keyDifferences: [
      {
        title: 'Time-Blocking & Daily Capacity Reality Check',
        helmPoint:
          'Drag tasks onto a 1–7 Day calendar, use 1-click Auto Add, and see Today’s load against your actual free hours with 1-click Lighten Today.',
        competitorPoint:
          'Primarily list- and board-focused; lacks deep multi-account calendar timeboxing, Auto Add, and daily capacity balancing.',
      },
      {
        title: 'Guided Rituals & "I Don’t Know What to Do" Picker',
        helmPoint:
          'Daily Plan, Wrap Up Day, Begin Again carry-over reset, and a ⌘6 Compass picker that launches a 2-minute win when you feel stuck.',
        competitorPoint:
          'No guided morning planning ritual, end-of-day shutdown, or anti-procrastination next-step picker.',
      },
      {
        title: 'Works With Todoist via Native Integration',
        helmPoint:
          'Already have years of projects in Todoist? Connect Todoist in 1 click (read-only import on Free, 2-way sync on Pro) to time-block Todoist tasks right inside Helm.',
        competitorPoint:
          'Standalone task manager without built-in focus HUD, app-drift shield, or browser feed blocker.',
      },
    ],
    chooseHelmIf: [
      'Your Todoist list keeps rolling over day after day and you want calm time-blocking, daily capacity limits, and focus protection.',
      'You want to unify Todoist alongside Slack, Gmail, Linear, Notion, and your calendars in one workspace.',
    ],
    chooseCompetitorIf: [
      'You only want a lightweight checklist app for groceries, personal reminders, and simple shared lists.',
    ],
    migrationSteps: [
      {
        step: '01',
        title: 'Connect Todoist in 1 click',
        body: 'No painful export needed — sign in with Todoist inside Helm Settings → Integrations to import tasks on Free, or enable 2-way sync on Helm Pro.',
      },
      {
        step: '02',
        title: 'Time-block Today & check your load',
        body: 'Drag key Todoist tasks onto Helm’s calendar so your day matches the hours you actually have.',
      },
      {
        step: '03',
        title: 'Focus without browser or app detours',
        body: 'Launch Mini HUD with a 2-minute warm-up and let Shield Mode and Sad Pip keep you on track until 5pm.',
      },
    ],
  },
};

export const COMPARISON_MATRIX: MatrixRow[] = [
  {
    feature: 'Free Forever plan',
    detail: 'Local workspace + 1 primary calendar + .ics + 2 read-only task imports at $0',
    helm: { status: 'yes', note: 'Free forever' },
    competitors: {
      sunsama: { status: 'no' },
      akiflow: { status: 'no' },
      motion: { status: 'no' },
      reclaim: { status: 'yes', note: 'Lite tier' },
      todoist: { status: 'yes', note: 'Basic tier' },
    },
  },
  {
    feature: 'Local-first SQLite & offline mode',
    detail: 'Data stays on your device; optional AES-256-GCM Cloud Sync',
    helm: { status: 'yes' },
    competitors: {
      sunsama: { status: 'no' },
      akiflow: { status: 'no' },
      motion: { status: 'no' },
      reclaim: { status: 'no' },
      todoist: { status: 'no' },
    },
  },
  {
    feature: 'Multi-account calendar time-blocking',
    detail: '1–7 Day grid with per-calendar colours & Google timeblocking',
    helm: { status: 'yes' },
    competitors: {
      sunsama: { status: 'yes' },
      akiflow: { status: 'yes' },
      motion: { status: 'yes' },
      reclaim: { status: 'yes' },
      todoist: { status: 'no' },
    },
  },
  {
    feature: 'One-click Auto-Scheduling with Undo',
    detail: 'Auto Add around meetings while protecting Peak Focus Windows',
    helm: { status: 'yes' },
    competitors: {
      sunsama: { status: 'yes' },
      akiflow: { status: 'no' },
      motion: { status: 'yes' },
      reclaim: { status: 'yes' },
      todoist: { status: 'no' },
    },
  },
  {
    feature: '37+ native 2-way app integrations',
    detail: 'Linear, Jira, Notion, Slack, Gmail, Asana, GitHub, Todoist & more',
    helm: { status: 'yes', note: '37 apps' },
    competitors: {
      sunsama: { status: 'yes', note: '~10 apps' },
      akiflow: { status: 'yes', note: '~15 apps' },
      motion: { status: 'no' },
      reclaim: { status: 'yes', note: '~7 apps' },
      todoist: { status: 'no' },
    },
  },
  {
    feature: 'Zapier & local webhook automation',
    detail: 'Outgoing focus/task triggers + local HTTP webhook ingest',
    helm: { status: 'yes' },
    competitors: {
      sunsama: { status: 'yes' },
      akiflow: { status: 'yes' },
      motion: { status: 'yes' },
      reclaim: { status: 'yes' },
      todoist: { status: 'yes' },
    },
  },
  {
    feature: 'Guided Daily Plan, Wrap Up & Begin Again',
    detail: '3-step morning plan, EOD shutdown & guilt-free carry-over reset',
    helm: { status: 'yes' },
    competitors: {
      sunsama: { status: 'yes' },
      akiflow: { status: 'yes' },
      motion: { status: 'no' },
      reclaim: { status: 'no' },
      todoist: { status: 'no' },
    },
  },
  {
    feature: 'Floating Mini Focus HUD & 2-Minute Start',
    detail: 'Always-on-top timer, Flow Chain 2.0× combo & Rain/Brown Noise',
    helm: { status: 'yes' },
    competitors: {
      sunsama: { status: 'yes' },
      akiflow: { status: 'yes' },
      motion: { status: 'no' },
      reclaim: { status: 'no' },
      todoist: { status: 'no' },
    },
  },
  {
    feature: 'Active App-Drift Shield & Browser Guard',
    detail: 'macOS #TargetApp drift nudges + Sad Pip & Calm Mode feed blocker',
    helm: { status: 'yes' },
    competitors: {
      sunsama: { status: 'no' },
      akiflow: { status: 'no' },
      motion: { status: 'no' },
      reclaim: { status: 'no' },
      todoist: { status: 'no' },
    },
  },
  {
    feature: 'Unified Search (Apps, Local Files & Browser Tabs)',
    detail: '⌘K across Tasks, 37 Apps, Mac Apps, Local Files & Chrome/Firefox tabs',
    helm: { status: 'yes' },
    competitors: {
      sunsama: { status: 'no' },
      akiflow: { status: 'no' },
      motion: { status: 'no' },
      reclaim: { status: 'no' },
      todoist: { status: 'no' },
    },
  },
  {
    feature: 'Optional BYOK AI Co-Pilot (Gemini, ChatGPT, Claude)',
    detail: 'Captain Pip chat, "I don’t know what to do" picker & subtask splitting',
    helm: { status: 'yes' },
    competitors: {
      sunsama: { status: 'no' },
      akiflow: { status: 'no' },
      motion: { status: 'no' },
      reclaim: { status: 'no' },
      todoist: { status: 'no' },
    },
  },
  {
    feature: 'Focus ROI, Circle Calendar & Weekly Patterns',
    detail: 'Time Saved & monetary ROI, Ghost Best streaks & Detour insights',
    helm: { status: 'yes' },
    competitors: {
      sunsama: { status: 'yes' },
      akiflow: { status: 'yes' },
      motion: { status: 'no' },
      reclaim: { status: 'yes' },
      todoist: { status: 'no' },
    },
  },
  {
    feature: 'External meeting booking links',
    detail: 'Calendly-style public scheduling pages (Helm stays focused on deep work)',
    helm: { status: 'no' },
    competitors: {
      sunsama: { status: 'no' },
      akiflow: { status: 'yes' },
      motion: { status: 'yes' },
      reclaim: { status: 'yes' },
      todoist: { status: 'no' },
    },
  },
];

export function getCompetitorBySlug(slug: string): CompetitorProfile | undefined {
  const normalized = slug.toLowerCase() as CompetitorId;
  return COMPETITORS[normalized];
}
