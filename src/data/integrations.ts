export type IntegrationCategoryId =
  | 'tasks'
  | 'calendar'
  | 'comms'
  | 'files'
  | 'crm'
  | 'automation';

export type IntegrationTier = 1 | 2 | 3;

export type IntegrationTier3Disposition = 'consolidate_zapier' | 'beta' | 'deprecate';

export interface IntegrationCategoryMeta {
  id: IntegrationCategoryId;
  label: string;
  description: string;
}

export interface IntegrationEntry {
  id: string;
  slug: string;
  name: string;
  category: IntegrationCategoryId;
  tier: IntegrationTier;
  capabilityBadge: string;
  capabilityTooltip: string;
  casaGated?: boolean;
  tier3Disposition?: IntegrationTier3Disposition;
  accent: string;
  monogram: string;
  slashCommand: string;
  tagline: string;
  description: string;
  capabilities: {
    search: boolean;
    import: boolean;
    inbox: boolean;
    calendar: boolean;
    create: boolean;
    twoWaySync: boolean;
    createLabel: string | null;
  };
  highlights: [string, string, string];
  sampleItem: {
    title: string;
    meta: string;
    duration: string;
    targetApp: string;
  };
}

export const INTEGRATION_CATEGORIES: readonly IntegrationCategoryMeta[] = [
  {
    id: 'tasks',
    label: 'Tasks & PM',
    description:
      'Pull assigned issues, cards, and tasks straight onto your time-blocking calendar with bulletproof 2-way sync on core trackers and reliable Search & Inbox on flexible tools.',
  },
  {
    id: 'calendar',
    label: 'Calendar & Meetings',
    description:
      'See external meetings alongside focus blocks, avoid double-booking with Auto Add, and join calls in one click.',
  },
  {
    id: 'comms',
    label: 'Comms & Inbox',
    description:
      'Turn high-signal messages and emails into time-blocked focus sessions without living in your inbox.',
  },
  {
    id: 'files',
    label: 'Docs & Files',
    description:
      'Search cloud docs, pages, and notes from Helm’s unified command bar and schedule deep work around them.',
  },
  {
    id: 'crm',
    label: 'CRM & Sales',
    description:
      'Time-block follow-ups, deals, and client activities via Zapier workflows without context-switching between tabs.',
  },
  {
    id: 'automation',
    label: 'Automation',
    description:
      'Trigger webhooks on focus sessions and task milestones, or ingest external items directly into Helm.',
  },
] as const;

export const INTEGRATIONS: readonly IntegrationEntry[] = [
  {
    id: 'google_calendar',
    slug: 'google-calendar',
    name: 'Google Calendar',
    category: 'calendar',
    tier: 1,
    capabilityBadge: '2-Way Sync',
    capabilityTooltip:
      'Changes sync both ways between Helm and Google Calendar. Completing or rescheduling here updates Google Calendar automatically.',
    accent: '#4285F4',
    monogram: 'GC',
    slashCommand: '/gcal',
    tagline: 'Two-way calendar sync with Auto Add conflict awareness.',
    description:
      'Overlay your Google Calendar meetings directly on Helm’s 1-, 3-, 5-, and 7-day timeline. Helm’s Auto Add scheduler routes tasks around external meetings, protects your Peak Focus Windows, and syncs focus blocks back with 2-way updates.',
    capabilities: {
      search: true,
      import: false,
      inbox: false,
      calendar: true,
      create: true,
      twoWaySync: true,
      createLabel: 'Event',
    },
    highlights: [
      'Real-time 2-way sync between Google Calendar events and Helm focus blocks',
      'One-click Google Meet join links directly inside calendar blocks',
      'Auto Add automatically avoids external meetings and respects Peak Focus Windows',
    ],
    sampleItem: {
      title: 'Q4 Product Review with Design',
      meta: 'Google Calendar · 10:00 – 10:45 · Meet link ready',
      duration: '45m',
      targetApp: '#Chrome',
    },
  },
  {
    id: 'outlook_calendar',
    slug: 'outlook-calendar',
    name: 'Outlook Calendar',
    category: 'calendar',
    tier: 1,
    capabilityBadge: '2-Way Sync',
    capabilityTooltip:
      'Changes sync both ways between Helm and Outlook Calendar. Completing or rescheduling here updates Outlook Calendar automatically.',
    accent: '#0078D4',
    monogram: 'OC',
    slashCommand: '/outlook',
    tagline: 'Unify Microsoft 365 meetings with local-first time-blocking.',
    description:
      'Bring your Outlook Calendar into Helm so work meetings and deep-work timeblocks live in one keyboard-first grid. Create events inline, sync changes both ways, and keep tokens encrypted in your OS keychain.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: true,
      createLabel: 'Event',
    },
    highlights: [
      'Two-way Outlook Calendar sync across 1-, 3-, 5-, and 7-day views',
      'Search and create Outlook events without leaving Helm’s top bar',
      'Automatic conflict detection when running one-click Auto Add',
    ],
    sampleItem: {
      title: 'Quarterly Forecast Sync',
      meta: 'Outlook Calendar · 14:00 – 15:00 · Teams link',
      duration: '60m',
      targetApp: '#Microsoft Teams',
    },
  },
  {
    id: 'zoom',
    slug: 'zoom',
    name: 'Zoom',
    category: 'calendar',
    tier: 2,
    capabilityBadge: 'Search · Calendar (Read)',
    capabilityTooltip:
      'Shows dated Zoom items on your calendar and in Search. Edit dates directly in Zoom (⌘ Enter to open).',
    accent: '#2D8CFF',
    monogram: 'ZM',
    slashCommand: '/zoom',
    tagline: 'See upcoming Zoom meetings on your timeline and schedule prep blocks.',
    description:
      'Pull upcoming Zoom meetings straight into Helm’s Search, Inbox, and Calendar timeline with 1-click join. Create new Zoom meetings inline and block dedicated prep or follow-up focus sessions right beside them.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: false,
      createLabel: 'Meeting',
    },
    highlights: [
      'Automatic read-only display of scheduled Zoom meetings on Helm’s timeline',
      'Inline + Create to spin up a new Zoom meeting from Helm',
      'Turn meeting prep and post-call action items into instant focus blocks',
    ],
    sampleItem: {
      title: 'Customer Discovery Call — Acme',
      meta: 'Zoom · 11:30 – 12:00 · Instant join',
      duration: '30m',
      targetApp: '#zoom.us',
    },
  },
  {
    id: 'linear',
    slug: 'linear',
    name: 'Linear',
    category: 'tasks',
    tier: 1,
    capabilityBadge: '2-Way Sync',
    capabilityTooltip:
      'Changes sync both ways between Helm and Linear. Completing or rescheduling here updates Linear automatically.',
    accent: '#5E6AD2',
    monogram: 'LN',
    slashCommand: '/linear',
    tagline: 'Drag assigned Linear issues onto your calendar with full 2-way sync.',
    description:
      'Pull your assigned Linear issues into Helm’s Universal Inbox, search any ticket with /linear, drag issues straight onto your calendar, and mark them Done in Helm to sync status straight back to Linear.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: true,
      createLabel: 'Issue',
    },
    highlights: [
      'Filter & search Linear issues instantly with /linear in the unified command bar',
      '2-Way Sync updates Linear issue status when you complete a focus block in Helm',
      'Inline + Create lets you file a new Linear issue without breaking flow',
    ],
    sampleItem: {
      title: 'ENG-412 · Harden Ed25519 offline license lease',
      meta: 'Linear · In Progress · High Priority',
      duration: '90m',
      targetApp: '#Cursor',
    },
  },
  {
    id: 'todoist',
    slug: 'todoist',
    name: 'Todoist',
    category: 'tasks',
    tier: 1,
    capabilityBadge: '2-Way Sync',
    capabilityTooltip:
      'Changes sync both ways between Helm and Todoist. Completing or rescheduling here updates Todoist automatically.',
    accent: '#E44332',
    monogram: 'TD',
    slashCommand: '/todoist',
    tagline: 'Turn Todoist tasks into realistic, time-blocked deep work.',
    description:
      'Keep capturing quick thoughts in Todoist on mobile, then time-block and execute them in Helm on desktop. Due dates appear on your calendar automatically and completions sync two ways.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: true,
      createLabel: 'Task',
    },
    highlights: [
      'Automatic Calendar display for Todoist tasks with due dates & times',
      '2-Way Sync keeps completions and edits aligned between Helm and Todoist',
      'Drag Todoist tasks into Mini + PIP for 2-Minute Start warm-ups',
    ],
    sampleItem: {
      title: 'Renew SSL certs & verify Cloud Run healthz',
      meta: 'Todoist · Ops · Due Today',
      duration: '30m',
      targetApp: '#Terminal',
    },
  },
  {
    id: 'asana',
    slug: 'asana',
    name: 'Asana',
    category: 'tasks',
    tier: 1,
    capabilityBadge: '2-Way Sync',
    capabilityTooltip:
      'Changes sync both ways between Helm and Asana. Completing or rescheduling here updates Asana automatically.',
    accent: '#F06A6A',
    monogram: 'AS',
    slashCommand: '/asana',
    tagline: 'Schedule team Asana tasks into protected personal focus blocks.',
    description:
      'Import your assigned Asana tasks into Helm’s Inbox, inspect due dates right on your calendar, and complete work inside Shield Mode with 2-way completion sync back to your team’s Asana project.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: true,
      createLabel: 'Task',
    },
    highlights: [
      'Pull assigned Asana tasks directly into Helm’s Daily Plan & Inbox',
      '2-Way Sync marks Asana tasks complete when you finish them in Helm',
      'Create new Asana tasks inline from Helm’s Inbox or command bar',
    ],
    sampleItem: {
      title: 'Finalize Q1 launch checklist with Marketing',
      meta: 'Asana · Launch Project · Due Thu',
      duration: '45m',
      targetApp: '#Chrome',
    },
  },
  {
    id: 'jira',
    slug: 'jira',
    name: 'Jira',
    category: 'tasks',
    tier: 1,
    capabilityBadge: '2-Way Sync',
    capabilityTooltip:
      'Changes sync both ways between Helm and Jira. Completing or rescheduling here updates Jira automatically.',
    accent: '#0052CC',
    monogram: 'JR',
    slashCommand: '/jira',
    tagline: 'Execute sprint tickets in deep focus without drowning in Jira tabs.',
    description:
      'Search sprint tickets with /jira, pull assigned issues into Today, break large stories down with your chosen AI agent, and sync completions back to Jira automatically.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: true,
      createLabel: 'Issue',
    },
    highlights: [
      'Instant /jira search and Universal Inbox triage for assigned sprint tickets',
      '2-Way Sync keeps Jira ticket status up to date as you finish focus blocks',
      'Pair Jira tickets with #IDE target apps so Shield Mode keeps you in code',
    ],
    sampleItem: {
      title: 'CORE-889 · Optimize Local Database checkpointing',
      meta: 'Jira · Sprint 24 · 3 pts',
      duration: '60m',
      targetApp: '#VS Code',
    },
  },
  {
    id: 'github',
    slug: 'github',
    name: 'GitHub',
    category: 'tasks',
    tier: 1,
    capabilityBadge: '2-Way Sync',
    capabilityTooltip:
      'Changes sync both ways between Helm and GitHub. Completing or rescheduling here updates GitHub automatically.',
    accent: '#E6EDF3',
    monogram: 'GH',
    slashCommand: '/github',
    tagline: 'Time-block GitHub Issues and PR reviews right beside your coding blocks.',
    description:
      'Bring assigned GitHub Issues into Helm’s Inbox and search across repositories with /github. Schedule dedicated review and bug-fix blocks, and close or create issues without switching browser tabs.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: false,
      create: true,
      twoWaySync: true,
      createLabel: 'Issue',
    },
    highlights: [
      'Live /github search across repositories and assigned issues',
      '2-Way Sync closes issues when completed in Helm’s Task Planner',
      'Inline + Create to log new GitHub Issues straight from your desktop workspace',
    ],
    sampleItem: {
      title: '#318 · Fix drag-and-drop snap offset on Retina displays',
      meta: 'GitHub · helm-app · bug',
      duration: '45m',
      targetApp: '#Cursor',
    },
  },
  {
    id: 'clickup',
    slug: 'clickup',
    name: 'ClickUp',
    category: 'tasks',
    tier: 2,
    capabilityBadge: 'Search · Calendar (Read)',
    capabilityTooltip:
      'Shows dated ClickUp items on your calendar and in Search. Edit dates directly in ClickUp (⌘ Enter to open).',
    accent: '#7B68EE',
    monogram: 'CU',
    slashCommand: '/clickup',
    tagline: 'Search ClickUp tasks, triage in Inbox, and time-block safely.',
    description:
      'Replace tab overload with a focused daily execution plan. Search ClickUp tasks with /clickup, view dated items on your calendar, drag them into Today, and quick-create tasks — while keeping your ClickUp custom statuses safe from silent overwrites.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: false,
      createLabel: 'Task',
    },
    highlights: [
      'Search & Inbox read for assigned ClickUp tasks across Spaces and Lists',
      'Read-only Calendar display for due ClickUp items with ⌘ Enter source jump',
      'Quick-create new ClickUp tasks inline without overwriting custom statuses',
    ],
    sampleItem: {
      title: 'Audit onboarding funnel drop-off metrics',
      meta: 'ClickUp · Growth Sprint · High',
      duration: '60m',
      targetApp: '#Chrome',
    },
  },
  {
    id: 'trello',
    slug: 'trello',
    name: 'Trello',
    category: 'tasks',
    tier: 2,
    capabilityBadge: 'Search · Calendar (Read)',
    capabilityTooltip:
      'Shows dated Trello items on your calendar and in Search. Edit dates directly in Trello (⌘ Enter to open).',
    accent: '#0079BF',
    monogram: 'TR',
    slashCommand: '/trello',
    tagline: 'Search Trello cards and drag them onto your time-blocking grid.',
    description:
      'Turn Kanban cards into concrete calendar commitments. Helm pulls your assigned Trello cards into Inbox and read-only Calendar views, lets you quick-create cards inline, and links directly back to Trello.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: false,
      createLabel: 'Card',
    },
    highlights: [
      'Due Trello cards appear read-only on Helm’s time-blocking calendar',
      'Search boards with /trello and drag cards directly onto open slots',
      'Inline + Create adds new Trello cards without risking brittle list-ID syncs',
    ],
    sampleItem: {
      title: 'Design social launch graphics for v2.0',
      meta: 'Trello · Marketing Board · In Progress',
      duration: '45m',
      targetApp: '#Figma',
    },
  },
  {
    id: 'monday',
    slug: 'monday',
    name: 'Monday.com',
    category: 'tasks',
    tier: 2,
    capabilityBadge: 'Search & Inbox',
    capabilityTooltip:
      'Search Monday.com, drag items onto your calendar, and quick-create from Helm. Edits made in Helm stay local so nothing overwrites your Monday.com workspace.',
    accent: '#FF3D57',
    monogram: 'MN',
    slashCommand: '/monday',
    tagline: 'Search Monday.com items and time-block work without schema drift.',
    description:
      'Pull assigned Monday.com items into Helm’s Inbox, slot them into realistic daily capacity, and quick-create new items — without risking silent failures on dynamic board column schemas.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: false,
      createLabel: 'Item',
    },
    highlights: [
      'Import and search Monday.com board items from Helm’s unified command bar',
      'Drag assigned items onto your calendar with source deep-links back to Monday.com',
      'Inline + Create adds new board items in seconds',
    ],
    sampleItem: {
      title: 'Prepare vendor security questionnaire',
      meta: 'Monday.com · Operations · Due Fri',
      duration: '60m',
      targetApp: '#Notion',
    },
  },
  {
    id: 'airtable',
    slug: 'airtable',
    name: 'Airtable',
    category: 'tasks',
    tier: 3,
    capabilityBadge: 'Retiring Mar 31',
    capabilityTooltip:
      'Native Airtable OAuth is retiring on Mar 31. Your local Helm tasks stay intact—switch to Zapier to keep importing items.',
    tier3Disposition: 'consolidate_zapier',
    accent: '#FCB400',
    monogram: 'AT',
    slashCommand: '/airtable',
    tagline: 'Route Airtable views into Helm via Zapier webhook ingest.',
    description:
      'Because Airtable bases vary widely per team, Helm consolidates Airtable workflows into our Zapier webhook bridge (127.0.0.1:13792/zapier/ingest) so filtered views land cleanly in your Inbox.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: false,
      createLabel: 'Record',
    },
    highlights: [
      'Route filtered Airtable views straight into Helm Inbox via Zapier',
      'Existing imported Helm tasks stay safely in your Local Database',
      'Zero schema-drift failures across custom Airtable tables',
    ],
    sampleItem: {
      title: 'Publish customer case study: Northstar Labs',
      meta: 'Airtable · Content Calendar · Review',
      duration: '45m',
      targetApp: '#Chrome',
    },
  },
  {
    id: 'basecamp',
    slug: 'basecamp',
    name: 'Basecamp',
    category: 'tasks',
    tier: 3,
    capabilityBadge: 'Beta · Read-Only',
    capabilityTooltip:
      'Experimental read-only connector. Best-effort Search and Inbox; no 2-way sync.',
    tier3Disposition: 'beta',
    accent: '#1D2D35',
    monogram: 'BC',
    slashCommand: '/basecamp',
    tagline: 'Experimental read-only Search and Inbox for Basecamp to-dos.',
    description:
      'Pull Basecamp to-dos into Helm’s Inbox and Search under an explicit read-only Beta connector, keeping your Basecamp workspace untouched.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: false,
      createLabel: 'To-do',
    },
    highlights: [
      'Best-effort read-only Search and Inbox for Basecamp to-dos',
      'Drag to-dos onto your calendar as local Helm focus blocks',
      'Explicit Beta connector with zero silent write-backs',
    ],
    sampleItem: {
      title: 'Review copy deck for partner announcement',
      meta: 'Basecamp · Website Refresh · Assigned to you',
      duration: '30m',
      targetApp: '#Safari',
    },
  },
  {
    id: 'google_tasks',
    slug: 'google-tasks',
    name: 'Google Tasks',
    category: 'tasks',
    tier: 1,
    capabilityBadge: '2-Way Sync',
    capabilityTooltip:
      'Changes sync both ways between Helm and Google Tasks. Completing or rescheduling here updates Google Tasks automatically.',
    accent: '#4285F4',
    monogram: 'GT',
    slashCommand: '/gtasks',
    tagline: 'Turn quick Google Tasks into scheduled, tracked focus blocks.',
    description:
      'Sync your Google Tasks lists directly with Helm using native PKCE OAuth. Drag tasks onto your calendar, create new tasks inline, and keep completions synchronized both ways.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: true,
      createLabel: 'Task',
    },
    highlights: [
      'Fast PKCE OAuth connection with encrypted OS keychain storage',
      '2-Way Sync and Calendar support for Google Tasks due dates',
      'Search instantly with /gtasks from anywhere via Ctrl+Space',
    ],
    sampleItem: {
      title: 'Send revised statement of work to legal',
      meta: 'Google Tasks · My Tasks · Today',
      duration: '20m',
      targetApp: '#Mail',
    },
  },
  {
    id: 'microsoft_planner',
    slug: 'microsoft-planner',
    name: 'Microsoft Planner',
    category: 'tasks',
    tier: 2,
    capabilityBadge: 'Search & Inbox',
    capabilityTooltip:
      'Search Microsoft Planner, drag items onto your calendar, and quick-create from Helm. Edits made in Helm stay local so nothing overwrites your Microsoft Planner workspace.',
    accent: '#217346',
    monogram: 'MP',
    slashCommand: '/planner',
    tagline: 'Search & Inbox triage for Microsoft Planner tasks.',
    description:
      'Aggregate assigned Microsoft Planner tasks alongside your Outlook Calendar in Helm. Schedule blocks, quick-create tasks, and track Focus ROI locally without ETag concurrency conflicts.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: false,
      createLabel: 'Task',
    },
    highlights: [
      'Pull assigned Microsoft Planner tasks into Helm’s Universal Inbox',
      'Drag tasks onto your calendar with source deep-links',
      'Inline + Create to add Planner tasks from Helm',
    ],
    sampleItem: {
      title: 'Compile Q3 compliance audit evidence',
      meta: 'Microsoft Planner · Security Plan · Due Wed',
      duration: '60m',
      targetApp: '#Microsoft Excel',
    },
  },
  {
    id: 'microsoft_to_do',
    slug: 'microsoft-to-do',
    name: 'Microsoft To Do',
    category: 'tasks',
    tier: 1,
    capabilityBadge: '2-Way Sync',
    capabilityTooltip:
      'Changes sync both ways between Helm and Microsoft To Do. Completing or rescheduling here updates Microsoft To Do automatically.',
    accent: '#3B82F6',
    monogram: 'MT',
    slashCommand: '/todo',
    tagline: 'Upgrade Microsoft To Do lists with visual time-blocking & Mini HUD.',
    description:
      'Import your Microsoft To Do items into Helm’s Task Planner, drag them onto your daily grid, and keep everything in sync with 2-way updates.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: true,
      createLabel: 'Task',
    },
    highlights: [
      '2-Way Sync between Microsoft To Do lists and Helm tasks',
      'Automatic Calendar placement for dated To Do items',
      'Launch 2-Minute Start warm-ups on any Microsoft To Do task',
    ],
    sampleItem: {
      title: 'Book flights for team offsite',
      meta: 'Microsoft To Do · Personal · Today',
      duration: '15m',
      targetApp: '#Safari',
    },
  },
  {
    id: 'shortcut',
    slug: 'shortcut',
    name: 'Shortcut',
    category: 'tasks',
    tier: 2,
    capabilityBadge: 'Search & Inbox',
    capabilityTooltip:
      'Search Shortcut, drag items onto your calendar, and quick-create from Helm. Edits made in Helm stay local so nothing overwrites your Shortcut workspace.',
    accent: '#5850EC',
    monogram: 'SC',
    slashCommand: '/shortcut',
    tagline: 'Search Shortcut stories and schedule them onto your calendar.',
    description:
      'Pull assigned Shortcut stories into Helm’s Inbox, search epics with /shortcut, time-block deep engineering work, and quick-create new stories inline.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: false,
      createLabel: 'Story',
    },
    highlights: [
      'Import Shortcut stories directly into Helm’s Today and Backlog tabs',
      'Live /shortcut search with deep-links back to Shortcut',
      'Inline + Create lets you capture new stories without leaving Helm',
    ],
    sampleItem: {
      title: 'SC-1024 · Add keyboard shortcut for Weekly Review',
      meta: 'Shortcut · Feature · Iteration 18',
      duration: '75m',
      targetApp: '#Cursor',
    },
  },
  {
    id: 'toggl',
    slug: 'toggl',
    name: 'Toggl',
    category: 'tasks',
    tier: 3,
    capabilityBadge: 'Retiring Mar 31',
    capabilityTooltip:
      'Native Toggl OAuth is retiring on Mar 31. Your local Helm tasks stay intact—switch to Zapier to keep logging Focus Blocks.',
    tier3Disposition: 'consolidate_zapier',
    accent: '#E57CD8',
    monogram: 'TG',
    slashCommand: '/toggl',
    tagline: 'Log Helm Focus Blocks to Toggl automatically via Zapier.',
    description:
      'Helm’s built-in Focus Timer and Focus ROI replace manual time trackers, and our Zapier focus_completed catch-hook lets you push finished sessions straight to Toggl.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: false,
      createLabel: 'Time Entry',
    },
    highlights: [
      '1-click Zapier recipe on Helm’s focus_completed catch-hook',
      'Built-in Focus Timer & monetary Focus ROI inside Helm',
      'Local Helm session history remains intact',
    ],
    sampleItem: {
      title: 'Client Architecture Sprint — Northstar',
      meta: 'Toggl · Billable · 1h 30m',
      duration: '90m',
      targetApp: '#Cursor',
    },
  },
  {
    id: 'gmail',
    slug: 'gmail',
    name: 'Gmail',
    category: 'comms',
    tier: 1,
    capabilityBadge: '2-Way Sync',
    capabilityTooltip:
      'Changes sync both ways between Helm and Gmail. Completing or archiving here updates Gmail automatically.',
    casaGated: true,
    accent: '#EA4335',
    monogram: 'GM',
    slashCommand: '/gmail',
    tagline: 'Turn important emails into time-blocked tasks — and draft replies in flow.',
    description:
      'Stop using your inbox as a to-do list. Helm pulls high-priority Gmail threads into your Universal Inbox so you can drag them onto your calendar, compose drafts inline, and archive with 2-way sync once done.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: false,
      create: true,
      twoWaySync: true,
      createLabel: 'Draft',
    },
    highlights: [
      'Search Gmail threads instantly via /gmail from Helm’s unified top bar',
      'Drag emails onto your calendar to batch replies in a dedicated block',
      '2-Way Sync archives or completes threads when you check them off in Helm',
    ],
    sampleItem: {
      title: 'Re: Enterprise pilot pricing & security review',
      meta: 'Gmail · Starred · Sarah Chen',
      duration: '20m',
      targetApp: '#Chrome',
    },
  },
  {
    id: 'slack',
    slug: 'slack',
    name: 'Slack',
    category: 'comms',
    tier: 1,
    capabilityBadge: 'Live Sync',
    capabilityTooltip:
      'Updates your Slack status during Focus Blocks and syncs saved items to Inbox.',
    accent: '#E01E5A',
    monogram: 'SL',
    slashCommand: '/slack',
    tagline: 'Auto-sync your Slack focus status and turn saved messages into tasks.',
    description:
      'Helm protects your deep work on Slack automatically: starting a focus block sets your Slack status to “In a Focus Block until HH:MM” and clears it when you finish. Plus, search Slack with /slack, import starred messages, and create reminders inline.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: false,
      create: true,
      twoWaySync: true,
      createLabel: 'Reminder',
    },
    highlights: [
      'Automatic Slack Focus Status Sync (“In a Focus Block until HH:MM”) on timer start/stop',
      'Pull saved/starred Slack messages into Helm’s Inbox with Live Sync',
      'Inline + Create to set Slack reminders without opening Slack and getting distracted',
    ],
    sampleItem: {
      title: 'Reply to #product-launch thread on trial copy',
      meta: 'Slack · Saved item · #product-launch',
      duration: '15m',
      targetApp: '#Slack',
    },
  },
  {
    id: 'microsoft_teams',
    slug: 'microsoft-teams',
    name: 'Microsoft Teams',
    category: 'comms',
    tier: 2,
    capabilityBadge: 'Search & Inbox',
    capabilityTooltip:
      'Search Microsoft Teams, drag items onto your calendar, and quick-create from Helm. Edits made in Helm stay local so nothing overwrites your Microsoft Teams workspace.',
    accent: '#6264A7',
    monogram: 'TM',
    slashCommand: '/teams',
    tagline: 'Triage Teams messages into scheduled focus blocks instead of reacting live.',
    description:
      'Search Microsoft Teams messages with /teams, pull action items into Helm’s Inbox, and send quick replies inline without getting sucked into channel noise.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: false,
      create: true,
      twoWaySync: false,
      createLabel: 'Message',
    },
    highlights: [
      'Search and import actionable Microsoft Teams threads into Helm',
      'Inline + Create to send a focused message without opening the full Teams UI',
      'Batch Teams responses into a dedicated afternoon comms block',
    ],
    sampleItem: {
      title: 'Share release notes in Engineering channel',
      meta: 'Microsoft Teams · Engineering · Mention',
      duration: '15m',
      targetApp: '#Microsoft Teams',
    },
  },
  {
    id: 'outlook_contacts',
    slug: 'outlook-contacts',
    name: 'Outlook Contacts',
    category: 'comms',
    tier: 3,
    capabilityBadge: 'Retiring Mar 31',
    capabilityTooltip:
      'Native Outlook Contacts OAuth is retiring on Mar 31. Your local Helm tasks stay intact.',
    tier3Disposition: 'deprecate',
    accent: '#0078D4',
    monogram: 'CO',
    slashCommand: '/contacts',
    tagline: 'Attendee details are folding directly into Outlook Calendar.',
    description:
      'Helm is retiring standalone Outlook Contacts OAuth on Mar 31 and folding attendee context directly into Outlook Calendar blocks. Any imported tasks stay in your local workspace.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: false,
      create: true,
      twoWaySync: false,
      createLabel: 'Contact',
    },
    highlights: [
      'Attendee context integrated directly with Outlook Calendar',
      'Imported follow-up tasks stay preserved in your Local Database',
      'Zero workspace disruption when retiring standalone Contacts sync',
    ],
    sampleItem: {
      title: 'Follow up with Alex Rivera (VP Ops)',
      meta: 'Outlook Contacts · Partner Directory',
      duration: '15m',
      targetApp: '#Microsoft Outlook',
    },
  },
  {
    id: 'notion',
    slug: 'notion',
    name: 'Notion',
    category: 'files',
    tier: 2,
    capabilityBadge: 'Search · Calendar (Read)',
    capabilityTooltip:
      'Shows dated Notion items on your calendar and in Search. Edit dates directly in Notion (⌘ Enter to open).',
    accent: '#F8FAFC',
    monogram: 'NT',
    slashCommand: '/notion',
    tagline: 'Search Notion pages, view dated items on Calendar, and quick-create safely.',
    description:
      'Connect your Notion workspace to search pages with /notion, pull database tasks into Helm’s Inbox, view dated items read-only on your calendar, and create new pages inline — without overwriting custom Notion database properties.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: false,
      createLabel: 'Page',
    },
    highlights: [
      'Live /notion Search and Inbox triage across your Notion workspace',
      'Read-only Calendar display for dated Notion items (⌘ Enter to open in Notion)',
      'Inline + Create spins up new Notion pages without property schema drift',
    ],
    sampleItem: {
      title: 'Write Q2 Architecture RFC',
      meta: 'Notion · Engineering Docs · In Progress',
      duration: '60m',
      targetApp: '#Notion',
    },
  },
  {
    id: 'google_drive',
    slug: 'google-drive',
    name: 'Google Drive',
    category: 'files',
    tier: 2,
    capabilityBadge: 'Search & Inbox',
    capabilityTooltip:
      'Search Google Drive, drag items onto your calendar, and quick-create from Helm. Edits made in Helm stay local so nothing overwrites your Google Drive workspace.',
    casaGated: true,
    accent: '#34A853',
    monogram: 'GD',
    slashCommand: '/drive',
    tagline: 'Find any Google Doc, Sheet, or Slide via Ctrl+Space and drag it onto your calendar.',
    description:
      'Search across Google Drive directly alongside local Mac files and installed apps in Helm’s unified Search panel. Drag any document straight onto your calendar to schedule focused writing or review time.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: false,
      create: false,
      twoWaySync: false,
      createLabel: null,
    },
    highlights: [
      'Instant /drive search across Docs, Sheets, and Slides with hover previews',
      'Drag any Google Drive file directly onto a calendar slot to schedule work',
      'Read-only PKCE OAuth with tokens encrypted in your OS keychain',
    ],
    sampleItem: {
      title: 'Series A Board Deck — Draft v4.gslides',
      meta: 'Google Drive · Modified 2h ago',
      duration: '60m',
      targetApp: '#Chrome',
    },
  },
  {
    id: 'coda',
    slug: 'coda',
    name: 'Coda',
    category: 'files',
    tier: 3,
    capabilityBadge: 'Retiring Mar 31',
    capabilityTooltip:
      'Native Coda OAuth is retiring on Mar 31. Your local Helm tasks stay intact—switch to Zapier to keep importing items.',
    tier3Disposition: 'consolidate_zapier',
    accent: '#F46A54',
    monogram: 'CD',
    slashCommand: '/coda',
    tagline: 'Consolidating Coda doc triggers into Helm’s Zapier bridge.',
    description:
      'Helm is consolidating Coda into our Zapier webhook bridge so doc tasks and table updates can be pushed straight into Helm Inbox without schema conflicts.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: false,
      create: true,
      twoWaySync: false,
      createLabel: 'Doc',
    },
    highlights: [
      'Push Coda table rows to Helm Inbox via Zapier webhook ingest',
      'All existing Helm tasks remain intact in your Local Database',
      'Reliable event-driven automation without per-doc schema drift',
    ],
    sampleItem: {
      title: 'Customer Feedback Synthesis Hub',
      meta: 'Coda · Product Ops',
      duration: '45m',
      targetApp: '#Chrome',
    },
  },
  {
    id: 'dropbox',
    slug: 'dropbox',
    name: 'Dropbox',
    category: 'files',
    tier: 2,
    capabilityBadge: 'Search & Inbox',
    capabilityTooltip:
      'Search Dropbox, drag items onto your calendar, and quick-create from Helm. Edits made in Helm stay local so nothing overwrites your Dropbox workspace.',
    accent: '#0061FF',
    monogram: 'DB',
    slashCommand: '/dropbox',
    tagline: 'Search Dropbox files right beside local files and time-block deliverables.',
    description:
      'Query your Dropbox metadata directly from Helm’s unified Search panel and drag key assets onto your calendar without hunting through browser folders.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: false,
      create: false,
      twoWaySync: false,
      createLabel: null,
    },
    highlights: [
      'Fast /dropbox file search with hover preview details',
      'Drag Dropbox assets straight onto your time-blocking timeline',
      'Read-only metadata scope stored securely in OS keychain',
    ],
    sampleItem: {
      title: 'Brand Guidelines 2026.pdf',
      meta: 'Dropbox · /Design/Brand',
      duration: '30m',
      targetApp: '#Preview',
    },
  },
  {
    id: 'box',
    slug: 'box',
    name: 'Box',
    category: 'files',
    tier: 3,
    capabilityBadge: 'Beta · Read-Only',
    capabilityTooltip:
      'Experimental read-only connector. Best-effort Search and Inbox; no 2-way sync.',
    tier3Disposition: 'beta',
    accent: '#0061D5',
    monogram: 'BX',
    slashCommand: '/box',
    tagline: 'Experimental read-only Search and Inbox for enterprise Box files.',
    description:
      'Search Box folders and documents from Helm’s top bar under an explicit read-only Beta connector, and drag key documents onto your calendar.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: false,
      create: false,
      twoWaySync: false,
      createLabel: null,
    },
    highlights: [
      'Unified /box read-only search alongside tasks and local files',
      'One-drag scheduling from Search results onto your timeline',
      'Zero-persistence OAuth handoff — files never touch Helm servers',
    ],
    sampleItem: {
      title: 'MSA_Template_2026.docx',
      meta: 'Box · Legal / Contracts',
      duration: '45m',
      targetApp: '#Microsoft Word',
    },
  },
  {
    id: 'onedrive',
    slug: 'onedrive',
    name: 'OneDrive',
    category: 'files',
    tier: 2,
    capabilityBadge: 'Search & Inbox',
    capabilityTooltip:
      'Search OneDrive, drag items onto your calendar, and quick-create from Helm. Edits made in Helm stay local so nothing overwrites your OneDrive workspace.',
    accent: '#0078D4',
    monogram: 'OD',
    slashCommand: '/onedrive',
    tagline: 'Find OneDrive documents in milliseconds and schedule deep work around them.',
    description:
      'Search your OneDrive files directly from Helm’s unified search bar, preview paths and metadata on hover, and drag any document onto your timeline.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: false,
      create: false,
      twoWaySync: false,
      createLabel: null,
    },
    highlights: [
      'Instant /onedrive search integrated with Helm’s hover preview cards',
      'Drag OneDrive files straight into calendar timeblocks',
      'Encrypted OS keychain token storage with offline Local Database cache',
    ],
    sampleItem: {
      title: 'FY26 Operating Plan.xlsx',
      meta: 'OneDrive · Finance',
      duration: '60m',
      targetApp: '#Microsoft Excel',
    },
  },
  {
    id: 'onenote',
    slug: 'onenote',
    name: 'OneNote',
    category: 'files',
    tier: 3,
    capabilityBadge: 'Retiring Mar 31',
    capabilityTooltip:
      'Native OneNote OAuth is retiring on Mar 31. Your local Helm tasks stay intact.',
    tier3Disposition: 'deprecate',
    accent: '#7719AA',
    monogram: 'ON',
    slashCommand: '/onenote',
    tagline: 'Retiring native OneNote OAuth in favor of OneDrive + Browser Search.',
    description:
      'Helm is retiring native OneNote OAuth on Mar 31 so engineering focus stays on deterministic sync. OneDrive search and Helm’s browser history search cover fast note lookup.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: false,
      create: true,
      twoWaySync: false,
      createLabel: 'Page',
    },
    highlights: [
      'Use OneDrive and Extension history search for fast notebook lookup',
      'Existing Helm tasks remain untouched in your Local Database',
      'Simpler, faster Microsoft Graph surface',
    ],
    sampleItem: {
      title: 'Weekly 1:1 Notes — Engineering Leads',
      meta: 'OneNote · Leadership Notebook',
      duration: '30m',
      targetApp: '#Microsoft OneNote',
    },
  },
  {
    id: 'pcloud',
    slug: 'pcloud',
    name: 'pCloud',
    category: 'files',
    tier: 3,
    capabilityBadge: 'Retiring Mar 31',
    capabilityTooltip:
      'Native pCloud OAuth is retiring on Mar 31. Your local Helm tasks stay intact.',
    tier3Disposition: 'deprecate',
    accent: '#17B9E7',
    monogram: 'PC',
    slashCommand: '/pcloud',
    tagline: 'Retiring native pCloud OAuth while keeping your local tasks safe.',
    description:
      'Helm is retiring native pCloud OAuth on Mar 31 to focus on core workspace integrations. Any tasks you already brought into Helm stay in your local workspace.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: false,
      create: false,
      twoWaySync: false,
      createLabel: null,
    },
    highlights: [
      'All imported tasks stay safely in your Local Database',
      'Local file search continues to work offline',
      'Clean one-click disconnect in Settings → Integrations',
    ],
    sampleItem: {
      title: 'Podcast Episode 14 Raw Audio.wav',
      meta: 'pCloud · /Media/Podcast',
      duration: '60m',
      targetApp: '#Logic Pro',
    },
  },
  {
    id: 'quip',
    slug: 'quip',
    name: 'Quip',
    category: 'files',
    tier: 3,
    capabilityBadge: 'Retiring Mar 31',
    capabilityTooltip:
      'Native Quip OAuth is retiring on Mar 31. Your local Helm tasks stay intact.',
    tier3Disposition: 'deprecate',
    accent: '#3B99FC',
    monogram: 'QP',
    slashCommand: '/quip',
    tagline: 'Retiring native Quip OAuth while keeping your local workspace intact.',
    description:
      'Helm is retiring native Quip OAuth on Mar 31. Any tasks or blocks you created in Helm stay untouched in your Local Database.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: false,
      create: true,
      twoWaySync: false,
      createLabel: 'Doc',
    },
    highlights: [
      'Imported tasks stay untouched in your Local Database',
      'Use Slack + Zapier for team doc notifications',
      'Zero disruption to your existing calendar blocks',
    ],
    sampleItem: {
      title: 'Q4 Account Expansion Playbook',
      meta: 'Quip · Sales Enablement',
      duration: '45m',
      targetApp: '#Chrome',
    },
  },
  {
    id: 'sharepoint',
    slug: 'sharepoint',
    name: 'SharePoint',
    category: 'files',
    tier: 2,
    capabilityBadge: 'Search & Inbox',
    capabilityTooltip:
      'Search SharePoint, drag items onto your calendar, and quick-create from Helm. Edits made in Helm stay local so nothing overwrites your SharePoint workspace.',
    accent: '#038387',
    monogram: 'SP',
    slashCommand: '/sharepoint',
    tagline: 'Search SharePoint team sites and schedule document reviews in one drag.',
    description:
      'Cut through SharePoint navigation menus. Search team documents directly via /sharepoint in Helm, preview details on hover, and drag items onto your timeline.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: false,
      create: false,
      twoWaySync: false,
      createLabel: null,
    },
    highlights: [
      'Fast /sharepoint search across team sites and libraries',
      'Drag SharePoint docs directly onto your time-blocking grid',
      'OAuth tokens stay encrypted in your OS keychain',
    ],
    sampleItem: {
      title: 'ISO 27001 Policy Handbook v3.pdf',
      meta: 'SharePoint · Compliance Site',
      duration: '45m',
      targetApp: '#Chrome',
    },
  },
  {
    id: 'hubspot',
    slug: 'hubspot',
    name: 'HubSpot',
    category: 'crm',
    tier: 3,
    capabilityBadge: 'Retiring Mar 31',
    capabilityTooltip:
      'Native HubSpot OAuth is retiring on Mar 31. Your local Helm tasks stay intact—switch to Zapier to keep importing items.',
    tier3Disposition: 'consolidate_zapier',
    accent: '#FF7A59',
    monogram: 'HS',
    slashCommand: '/hubspot',
    tagline: 'Route HubSpot follow-ups into Helm Inbox via Zapier.',
    description:
      'Helm is consolidating HubSpot into our Zapier webhook bridge (127.0.0.1:13792/zapier/ingest) so deal follow-ups land cleanly in your Inbox without heavy CRM scopes.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: false,
      createLabel: 'Task',
    },
    highlights: [
      '1-click Zapier template sends HubSpot follow-ups to Helm Inbox',
      'Existing imported tasks remain safe in your local workspace',
      'Fire outgoing Helm Zaps back to HubSpot when blocks complete',
    ],
    sampleItem: {
      title: 'Send annual renewal proposal — Horizon Corp',
      meta: 'HubSpot · Deal · $24k ARR',
      duration: '30m',
      targetApp: '#Chrome',
    },
  },
  {
    id: 'pipedrive',
    slug: 'pipedrive',
    name: 'Pipedrive',
    category: 'crm',
    tier: 3,
    capabilityBadge: 'Retiring Mar 31',
    capabilityTooltip:
      'Native Pipedrive OAuth is retiring on Mar 31. Your local Helm tasks stay intact—switch to Zapier to keep importing items.',
    tier3Disposition: 'consolidate_zapier',
    accent: '#28A745',
    monogram: 'PD',
    slashCommand: '/pipedrive',
    tagline: 'Route Pipedrive activities into Helm Inbox via Zapier.',
    description:
      'Helm is consolidating Pipedrive into our Zapier webhook bridge so deal activities flow into your Inbox cleanly while keeping core calendar & task syncs rock-solid.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: false,
      createLabel: 'Activity',
    },
    highlights: [
      'Send new Pipedrive activities directly into Helm Inbox via Zapier',
      'Existing imported tasks stay intact in your Local Database',
      'Trigger outgoing Zapier webhooks on focus completions',
    ],
    sampleItem: {
      title: 'Discovery follow-up call with Marcus',
      meta: 'Pipedrive · Activity · Proposal stage',
      duration: '30m',
      targetApp: '#Chrome',
    },
  },
  {
    id: 'salesforce',
    slug: 'salesforce',
    name: 'Salesforce',
    category: 'crm',
    tier: 3,
    capabilityBadge: 'Retiring Mar 31',
    capabilityTooltip:
      'Native Salesforce OAuth is retiring on Mar 31. Your local Helm tasks stay intact—switch to Zapier to keep importing items.',
    tier3Disposition: 'consolidate_zapier',
    accent: '#00A1E0',
    monogram: 'SF',
    slashCommand: '/salesforce',
    tagline: 'Connect Salesforce tasks into Helm Inbox via Zapier automation.',
    description:
      'Helm is consolidating Salesforce into our Zapier webhook bridge so follow-up tasks import cleanly into your Inbox without per-org instance complexity.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: true,
      create: true,
      twoWaySync: false,
      createLabel: 'Task',
    },
    highlights: [
      'Route Salesforce follow-up tasks to Helm Inbox via Zapier',
      'All existing Helm tasks stay preserved locally',
      'Trigger outgoing Zapier actions on completed focus blocks',
    ],
    sampleItem: {
      title: 'Prepare executive QBR deck — GlobalTech',
      meta: 'Salesforce · Enterprise Account · Due Thu',
      duration: '60m',
      targetApp: '#Keynote',
    },
  },
  {
    id: 'seismic',
    slug: 'seismic',
    name: 'Seismic',
    category: 'crm',
    tier: 3,
    capabilityBadge: 'Retiring Mar 31',
    capabilityTooltip:
      'Native Seismic OAuth is retiring on Mar 31. Your local Helm tasks stay intact.',
    tier3Disposition: 'deprecate',
    accent: '#1E40AF',
    monogram: 'SM',
    slashCommand: '/seismic',
    tagline: 'Retiring native Seismic OAuth while preserving local Helm tasks.',
    description:
      'Helm is retiring native Seismic OAuth on Mar 31 to focus engineering effort on core calendars and task tools. Any tasks you already brought into Helm stay in your local workspace.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: false,
      create: false,
      twoWaySync: false,
      createLabel: null,
    },
    highlights: [
      'Existing Helm tasks remain untouched in your Local Database',
      'Use browser search or Zapier for sales enablement follow-ups',
      'Simple one-click disconnect in Settings → Integrations',
    ],
    sampleItem: {
      title: 'Enterprise Security One-Pager (2026)',
      meta: 'Seismic · Sales Collateral',
      duration: '20m',
      targetApp: '#Chrome',
    },
  },
  {
    id: 'zapier',
    slug: 'zapier',
    name: 'Zapier',
    category: 'automation',
    tier: 2,
    capabilityBadge: 'Webhook Bridge',
    capabilityTooltip:
      "Send tasks and Focus Block completions to Zapier, or push external items into Helm's Inbox locally.",
    accent: '#FF4F00',
    monogram: 'ZP',
    slashCommand: '/zapier',
    tagline: 'Connect 7,000+ apps with outgoing triggers and local webhook ingest.',
    description:
      'Automate Helm in both directions. Configure named outgoing Zapier catch-hook actions that fire manually or automatically on task created, task completed, focus started, and focus completed — and enable Helm’s token-authenticated local HTTP ingest endpoint to push items from any Zap straight into your Inbox and Today list.',
    capabilities: {
      search: true,
      import: true,
      inbox: true,
      calendar: false,
      create: true,
      twoWaySync: false,
      createLabel: 'Action',
    },
    highlights: [
      'Outgoing catch-hooks on task_created, task_completed, focus_started, & focus_completed',
      'Token-authenticated local webhook ingest (127.0.0.1:13792/zapier/ingest) into Inbox & Today',
      'Fire custom named Zapier actions manually from Helm at any time',
    ],
    sampleItem: {
      title: 'Log completed Deep Work session to Notion & Slack',
      meta: 'Zapier · Trigger: focus_completed · Active',
      duration: 'Auto',
      targetApp: '#Helm',
    },
  },
] as const;

export function getIntegrationBySlug(slug: string): IntegrationEntry | undefined {
  const normalized = slug.trim().toLowerCase();
  return INTEGRATIONS.find((item) => item.slug === normalized || item.id === normalized);
}

export function getCategoryMeta(id: IntegrationCategoryId): IntegrationCategoryMeta {
  return (
    INTEGRATION_CATEGORIES.find((cat) => cat.id === id) ?? INTEGRATION_CATEGORIES[0]!
  );
}
