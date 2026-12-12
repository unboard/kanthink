import type Anthropic from '@anthropic-ai/sdk'
import { VOICE_TOOLS } from '@/lib/voice/tools'
import { runVoiceAction } from '@/lib/voice/runAction'
import { gatherNow } from './now'
import { pastTense, type EmailDraft } from './events'

/**
 * Everything the Kan agent can do, as Claude tools.
 *
 * Most of it already existed: voice mode's ~20 actions (cards, tasks, apps, Kanwatch,
 * Mixpanel, channels, builds), run through runVoiceAction. Those are converted from
 * their Gemini declarations rather than rewritten, so voice and the agent can't drift.
 * Added on top: the Studio's money moves, handing a big build to Claude Code, what
 * needs you now, web search, and `suggest` — the proactive part, which offers a next
 * step as a tap instead of taking it.
 *
 * Every tool says what it is doing in plain words (`running`) and what it did
 * (`done`); those are the lines of the trace the user watches.
 */

export interface ToolContext {
  userId: string
  isAdmin: boolean
  name?: string | null
  readable: string[]
  /** A channel bot's own channel: voice actions can't reach past it. */
  scope?: string[]
  /** Cards this conversation made, so a second mention folds into the first. */
  sessionCardIds: string[]
  recentTurns: { role: 'user' | 'kan'; text: string }[]
}

export interface ToolOutcome {
  /** What the model reads back. */
  content: string
  /** What the trace line says now that it's done. */
  label?: string
  isError?: boolean
  /** Where the result lives, so the trace line can link to it. */
  href?: string
  cardId?: string
  /** For `suggest`: the taps to offer under the reply. */
  suggestions?: { label: string; prompt: string }[]
  /** An email drafted for the person to send, shown as its own card. */
  email?: EmailDraft
  /** What the tool itself spent on AI (an app build), so a bot's budget can count it. */
  costMillicents?: number
}

export interface AgentTool {
  name: string
  description: string
  input_schema: Anthropic.Tool.InputSchema
  /** Read tools run freely. Write tools change something the user owns. */
  kind: 'read' | 'write'
  running: (input: Record<string, unknown>) => string
  run: (input: Record<string, unknown>, ctx: ToolContext) => Promise<ToolOutcome>
}

export const WORK_CHANNEL_ID = '64eQst0Zx_iYYN4QJLWw3'

// --- Gemini declarations → JSON Schema -----------------------------------------

type GeminiSchema = { type?: string; description?: string; properties?: Record<string, GeminiSchema>; items?: GeminiSchema; required?: string[] }

export function toJsonSchema(s: GeminiSchema): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (s.type) out.type = s.type.toLowerCase()
  if (s.description) out.description = s.description
  if (s.properties) out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toJsonSchema(v)]))
  if (s.items) out.items = toJsonSchema(s.items)
  if (s.required?.length) out.required = s.required
  return out
}

const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const quote = (v: unknown, max = 48) => {
  const t = str(v).trim()
  return t ? `“${t.length > max ? `${t.slice(0, max - 1)}…` : t}”` : ''
}

/** How each voice action reads in the trace while it runs. */
const VOICE_LABELS: Record<string, [kind: 'read' | 'write', running: (i: Record<string, unknown>) => string]> = {
  search_cards: ['read', (i) => `Searching ${str(i.channelId) || 'a channel'}${i.query ? ` for ${quote(i.query)}` : ''}`],
  show_card: ['read', (i) => `Reading ${quote(i.cardId) || 'the card'}`],
  show_app: ['read', (i) => (i.appName ? `Looking at ${quote(i.appName)}` : 'Looking over your apps')],
  app_audience: ['read', (i) => (i.appName ? `Checking who uses ${quote(i.appName)}` : 'Checking who uses your apps')],
  query_mixpanel: ['read', (i) => `Asking Mixpanel ${quote(i.question, 60)}`],
  kanwatch_lookup: ['read', (i) => (i.query ? `Looking through your reading for ${quote(i.query)}` : `Reading your browsing for ${str(i.date) || 'today'}`)],
  create_card: ['write', (i) => `Making a card ${quote(i.title)}`],
  add_note: ['write', () => 'Adding a note to the card'],
  create_task: ['write', (i) => `Adding the task ${quote(i.title)}`],
  complete_task: ['write', () => 'Checking off the task'],
  update_task_status: ['write', (i) => `Marking the task ${str(i.status).replace('_', ' ')}`],
  update_task: ['write', () => 'Editing the task'],
  move_card: ['write', (i) => `Moving ${quote(i.cardId)} to ${str(i.columnName)}`],
  archive_card: ['write', (i) => `Archiving ${quote(i.cardId)}`],
  unarchive_card: ['write', (i) => `Bringing back ${quote(i.cardId)}`],
  create_channel: ['write', (i) => `Setting up the channel ${quote(i.name)}`],
  update_channel: ['write', () => 'Updating the channel'],
  build_app: ['write', (i) => `Starting a build from ${quote(i.cardId)}`],
  kanwatch_set_priority: ['write', (i) => `Setting today to ${quote(i.priority)}`],
  kanwatch_build_app: ['write', (i) => `Building from what you read about ${quote(i.query)}`],
}

/** Voice mode reads these aloud or draws them on its own screen; the agent leaves them out. */
const VOICE_ONLY = new Set(['draft_email', 'generate_image'])

type ActionResponse = { result?: string; modelResult?: string; cardId?: string; channelId?: string; error?: string; costUsd?: number; appPreview?: { id: string; title: string } }

export async function callAction(action: string, args: Record<string, unknown>, ctx: ToolContext, scope = ctx.scope): Promise<ActionResponse> {
  // Voice actions take strings, except where a declaration says array.
  const flat: Record<string, string> = {}
  for (const [k, v] of Object.entries(args)) flat[k] = (Array.isArray(v) ? v.map(str) : str(v)) as string
  const res = await runVoiceAction(
    { id: ctx.userId, isAdmin: ctx.isAdmin, name: ctx.name, scope },
    { action, args: flat, sessionCardIds: ctx.sessionCardIds, recentTurns: ctx.recentTurns },
  )
  const data = (await res.json().catch(() => ({}))) as ActionResponse
  if (!res.ok) return { result: data.error || `That didn't work (${res.status}).`, error: data.error || String(res.status) }
  return data
}

/** The model passes ids; the trace should say which card or channel in words. */
async function titledLabel(running: string, input: Record<string, unknown>, cardId?: string): Promise<string | undefined> {
  const { db } = await import('@/lib/db')
  const { cards, channels } = await import('@/lib/db/schema')
  const { eq } = await import('drizzle-orm')
  let label = pastTense(running)
  let named = false
  const cardRef = str(input.cardId)
  if (cardRef) {
    const card = await db.query.cards.findFirst({ where: eq(cards.id, cardId || cardRef), columns: { title: true } })
    if (card) { label = label.replace(quote(cardRef), quote(card.title)); named = true }
  }
  const channelRef = str(input.channelId)
  if (channelRef && label.includes(channelRef)) {
    const channel = await db.query.channels.findFirst({ where: eq(channels.id, channelRef), columns: { name: true } })
    if (channel) { label = label.replace(channelRef, channel.name); named = true }
  }
  return named ? label : undefined
}

/** The owner's view of an app's newest build (the draft), published or not. */
export const appPreviewHref = (appId: string) => `/play/preview/${appId}`

const cardHref = (channelId?: string, cardId?: string) => (channelId && cardId ? `/channel/${channelId}/card/${cardId}` : channelId ? `/channel/${channelId}` : undefined)

export function voiceTools(): AgentTool[] {
  const declarations = (VOICE_TOOLS[0] as unknown as { functionDeclarations: { name: string; description: string; parameters: GeminiSchema }[] }).functionDeclarations
  return declarations
    .filter((d) => !VOICE_ONLY.has(d.name))
    .map((d): AgentTool => {
      const [kind, running] = VOICE_LABELS[d.name] ?? ['write', () => d.name.replace(/_/g, ' ')]
      return {
        name: d.name,
        // Voice-specific phrasing ("read aloud") is harmless here; the rest of each
        // description is exactly the guidance a typed agent needs too.
        description: d.description,
        input_schema: { type: 'object', ...toJsonSchema(d.parameters) } as Anthropic.Tool.InputSchema,
        kind,
        running,
        async run(input, ctx) {
          const data = await callAction(d.name, input, ctx)
          const text = data.modelResult || data.result || 'Done.'
          return {
            content: text.slice(0, 24_000),
            label: await titledLabel(running(input), input, data.cardId),
            isError: Boolean(data.error),
            cardId: data.cardId,
            // One app looked at: the line opens its newest build, the same one the
            // answer is about, rather than the card.
            href: data.appPreview ? appPreviewHref(data.appPreview.id) : cardHref(data.channelId, data.cardId),
            costMillicents: typeof data.costUsd === 'number' ? Math.ceil(data.costUsd * 100_000) : undefined,
          }
        },
      }
    })
}

// --- Added for the agent -------------------------------------------------------

const nowTool: AgentTool = {
  name: 'whats_waiting',
  description: 'What needs the user right now: people who wrote in their apps, questions Claude Code is waiting on, what it finished, Studio sparks and nudges, and how much they saved this week. Use when they ask what\'s going on, what to do, or open with something vague like "morning".',
  input_schema: { type: 'object', properties: {} },
  kind: 'read',
  running: () => 'Checking what’s waiting on you',
  async run(_input, ctx) {
    const items = await gatherNow(ctx.userId, ctx.readable)
    return {
      content: items.length ? items.map((i) => `- ${i.title}: ${i.why}`).join('\n') : 'Nothing is waiting on them.',
      label: items.length ? `${items.length} thing${items.length === 1 ? '' : 's'} waiting on you` : 'Nothing waiting on you',
    }
  },
}

/**
 * Voice mode's draft_email, for the agent: the draft goes to the person's screen as a
 * card with a Send button. Nothing is sent from here.
 */
export const draftEmailTool: AgentTool = (() => {
  const declarations = (VOICE_TOOLS[0] as unknown as { functionDeclarations: { name: string; description: string; parameters: GeminiSchema }[] }).functionDeclarations
  const d = declarations.find((x) => x.name === 'draft_email')!
  return {
    name: 'draft_email',
    description: 'Write an email for the user to look over and send. It shows up as a draft card with a Send button; it is NOT sent. Never send or claim to have sent it: say it is ready to send. Look up a card first if the email is about one. Infer the style; do not ask for it.',
    input_schema: { type: 'object', ...toJsonSchema(d.parameters) } as Anthropic.Tool.InputSchema,
    kind: 'read',
    running: (i) => `Writing an email to ${str(i.recipientName) || str(i.to) || 'them'}`,
    async run(input) {
      const to = str(input.to).trim()
      const subject = str(input.subject).trim()
      const body = str(input.body).trim()
      if (!to || !subject || !body) return { content: 'An email needs who it goes to, a subject and a body.', isError: true }
      const email: EmailDraft = {
        to, subject, body,
        style: str(input.style) || 'professional',
        recipientName: str(input.recipientName) || undefined,
        cardTitle: str(input.cardTitle) || undefined,
        cardId: str(input.cardId) || undefined,
        ctaText: str(input.ctaText) || undefined,
        ctaUrl: str(input.ctaUrl) || undefined,
        status: 'ready',
      }
      return {
        content: `The draft to ${to} ("${subject}") is on their screen with a Send button. It has NOT been sent. Tell them it's ready to look over and send; don't read it out.`,
        label: `Wrote an email to ${email.recipientName || to}`,
        email,
      }
    },
  }
})()

const suggestTool: AgentTool = {
  name: 'suggest',
  description: 'Offer up to three next steps as one-tap buttons under your reply. This is how you are proactive without acting early: anything useful the user did NOT ask for goes here, never straight into a write tool. Each label is a few words ("Test it this week"); each prompt is what the user would say to make it happen, written as them. Call it once, right before you write your final reply — never after it.',
  input_schema: {
    type: 'object',
    properties: {
      options: {
        type: 'array',
        maxItems: 3,
        items: {
          type: 'object',
          properties: {
            label: { type: 'string', description: 'The button, 2–5 words' },
            prompt: { type: 'string', description: 'What tapping it says to Kan, in the user\'s voice' },
          },
          required: ['label', 'prompt'],
        },
      },
    },
    required: ['options'],
  },
  kind: 'read',
  running: () => 'Lining up next steps',
  async run(input) {
    const options = (Array.isArray(input.options) ? input.options : [])
      .map((o) => ({ label: str((o as { label?: unknown }).label).slice(0, 40), prompt: str((o as { prompt?: unknown }).prompt).slice(0, 400) }))
      .filter((o) => o.label && o.prompt)
      .slice(0, 3)
    return { content: 'Shown to the user as buttons. Do not repeat them in your reply.', suggestions: options }
  },
}

export const claudeCodeTool: AgentTool = {
  name: 'hand_to_claude_code',
  description: 'Hand work to Claude Code by putting a card in the Work channel\'s "Do these" column, where Claude Code picks it up. Use this for anything bigger than the app playground can do well: a real multi-screen product, 3D, a game, a change to Kanthink itself, an integration, anything needing a server, a database or many files. (The /mow, /catlife and /print "super apps" were all built this way because the playground would have struggled.) Use build_app only for a single-screen tool or a quick prototype. Never for a video, an image or anything to render: Claude Code does not make media (use make_video). Write the brief so Claude Code can start without asking: the goal, who it is for, what done looks like, and every requirement the user gave. Only when the user asks for it to be built or handed off.',
  input_schema: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Short card title, imperative ("Build the door hanger editor")' },
      brief: { type: 'string', description: 'The full brief in markdown: ## Goal, ## Who it\'s for, ## Done means, ## Requirements, plus links' },
    },
    required: ['title', 'brief'],
  },
  kind: 'write',
  running: (i) => `Handing ${quote(i.title)} to Claude Code`,
  async run(input, ctx) {
    // A bot is scoped to its own channel; the hand-off is the one place it may write outside it.
    const data = await callAction('create_card', { channelId: WORK_CHANNEL_ID, columnName: 'Do these', title: input.title, content: input.brief, distinct: 'true' }, ctx, ctx.scope ? [WORK_CHANNEL_ID] : undefined)
    return {
      content: data.result || 'Card created in Work → Do these.',
      label: data.error ? undefined : `Handed ${quote(input.title)} to Claude Code`,
      isError: Boolean(data.error),
      cardId: data.cardId,
      // create_card doesn't say which channel; it's always Work.
      href: cardHref(WORK_CHANNEL_ID, data.cardId),
    }
  },
}

export function studioTools(): AgentTool[] {
  const card = { cardId: { type: 'string', description: 'The Studio card id' } }
  return [
    {
      name: 'start_test_page',
      description: 'Put up a Reserve page for a Studio spark so strangers can say "I\'d pay for this" before anything is built — the cheapest test of whether an idea makes money. Moves the card to Testing. Only when the user says to test it.',
      input_schema: {
        type: 'object',
        properties: {
          ...card,
          headline: { type: 'string', description: 'Optional headline; Kan writes one if omitted' },
          pitch: { type: 'string' },
          priceLabel: { type: 'string', description: 'e.g. "$9 a month"' },
          bullets: { type: 'array', items: { type: 'string' } },
        },
        required: ['cardId'],
      },
      kind: 'write',
      running: () => 'Putting up the test page',
      async run(input, ctx) {
        const { startTestPage } = await import('@/lib/studio/pipeline')
        const r = await startTestPage({
          userId: ctx.userId,
          cardId: str(input.cardId),
          headline: input.headline ? str(input.headline) : undefined,
          pitch: input.pitch ? str(input.pitch) : undefined,
          priceLabel: input.priceLabel ? str(input.priceLabel) : undefined,
          bullets: Array.isArray(input.bullets) ? input.bullets.map(str) : undefined,
        })
        return { content: `Test page is up at ${r.url} with headline "${r.page.headline}". The card moved to Testing.`, label: 'Test page is up', href: r.url }
      },
    },
    {
      name: 'drop_spark',
      description: 'Drop a Studio idea the user has decided against, with their reason so future sparks learn from it. Only when they say to drop it.',
      input_schema: { type: 'object', properties: { ...card, reason: { type: 'string' } }, required: ['cardId'] },
      kind: 'write',
      running: () => 'Dropping the idea',
      async run(input, ctx) {
        const { dropSpark } = await import('@/lib/studio/pipeline')
        const r = await dropSpark(ctx.userId, str(input.cardId), input.reason ? str(input.reason) : undefined)
        return { content: `Dropped ${r.title}.`, label: `Dropped ${quote(r.title)}` }
      },
    },
    {
      name: 'ship_app',
      description: 'Ship a built Studio app: publish it, open checkout at the price, and email the people who reserved it. Only when the user says to ship.',
      input_schema: { type: 'object', properties: { ...card, priceLabel: { type: 'string' } }, required: ['cardId'] },
      kind: 'write',
      running: () => 'Shipping it',
      async run(input, ctx) {
        const { shipApp } = await import('@/lib/studio/pipeline')
        const r = await shipApp(ctx.userId, str(input.cardId), input.priceLabel ? str(input.priceLabel) : undefined)
        return { content: `Live at ${r.url}${r.priced ? ` with checkout at ${r.priceLabel}` : ''}. The launch email to reservers is waiting in People.`, label: 'Shipped', href: r.url }
      },
    },
  ]
}

/** Builds the user's bots asked to make: read them, and decide when the user says. */
export const approvalTools: AgentTool[] = [
  {
    name: 'bot_build_requests',
    description: 'Builds the user’s channel bots have asked them to approve: what each app is, why the bot wants it, the model, and the estimated cost (likely and at most). Use when they ask what their bots want, or before deciding one.',
    input_schema: { type: 'object', properties: {} },
    kind: 'read',
    running: () => 'Checking what your bots want to build',
    async run(_input, ctx) {
      const { pendingApprovals } = await import('@/lib/kan/bots/approvals')
      const rows = (await pendingApprovals(ctx.userId)).filter((r) => r.status === 'pending' && r.kind === 'build_app')
      if (!rows.length) return { content: 'No builds are waiting on them.', label: 'Nothing waiting' }
      const lines = rows.map((r) => `- [${r.id}] "${r.title}" (channelId:${r.channelId}) with ${r.modelId}: about $${((r.likelyMillicents ?? 0) / 100_000).toFixed(2)}, at most $${((r.maxMillicents ?? 0) / 100_000).toFixed(2)}. Why: ${r.purpose ?? '(none given)'}`)
      return { content: lines.join('\n'), label: `${rows.length} build${rows.length === 1 ? '' : 's'} waiting on you` }
    },
  },
  {
    name: 'decide_bot_build',
    description: 'Approve or reject a build a bot asked for. Only on the user’s clear word ("build it", "no, because…"). On a reject, pass their reason in their words; the bot learns from it. Approving starts the build at once and charges it to that bot.',
    input_schema: {
      type: 'object',
      properties: {
        requestId: { type: 'string', description: 'The id from bot_build_requests' },
        approve: { type: 'boolean' },
        reason: { type: 'string', description: 'Why not, when rejecting' },
        modelId: { type: 'string', description: 'A different model, if the user asked for one' },
      },
      required: ['requestId', 'approve'],
    },
    kind: 'write',
    running: (i) => (i.approve ? 'Approving the build' : 'Passing on the build'),
    async run(input, ctx) {
      const { decideApproval, runApprovedBuild } = await import('@/lib/kan/bots/approvals')
      const r = await decideApproval(str(input.requestId), ctx.userId, {
        approve: Boolean(input.approve), reason: input.reason ? str(input.reason) : undefined, modelId: input.modelId ? str(input.modelId) : undefined,
      })
      if ('error' in r) return { content: String(r.error), isError: true }
      if (r.row.status === 'approved') {
        const { afterResponse } = await import('@/lib/afterResponse')
        afterResponse(() => runApprovedBuild(r.row.id))
        return { content: `Approved. "${r.row.title}" is building now with ${r.row.modelId} (about $${((r.row.likelyMillicents ?? 0) / 100_000).toFixed(2)}); it lands on the card's Apps tab in a minute or two.`, label: `Approved “${r.row.title}”` }
      }
      return { content: `Passed on "${r.row.title}". The bot will read the reason next run.`, label: `Passed on “${r.row.title}”` }
    },
  },
]

/**
 * Put an app's newest build on its public link. Without it, Kan could only say a fix
 * was "in the draft" and leave the person holding a broken public link.
 */
const publishAppTool: AgentTool = {
  name: 'publish_app',
  description: "Publish an app's newest build so its public link serves it (and open the link if it was closed). Use when the user says to publish, push the fix live, or update the link. show_app tells you whether the draft has changes the public link doesn't have yet; when it does, offer this.",
  input_schema: { type: 'object', properties: { appName: { type: 'string', description: "The app's title, or part of it" } }, required: ['appName'] },
  kind: 'write',
  running: (i) => `Publishing ${quote(i.appName)}`,
  async run(input, ctx) {
    const { db } = await import('@/lib/db')
    const { playgroundApps } = await import('@/lib/db/schema')
    const { and, desc, eq, inArray } = await import('drizzle-orm')
    const want = str(input.appName).trim().toLowerCase()
    if (!want || !ctx.readable.length) return { content: 'Which app?', isError: true }
    const apps = await db.query.playgroundApps.findMany({
      where: and(inArray(playgroundApps.channelId, ctx.readable), eq(playgroundApps.isArchived, false)),
      orderBy: [desc(playgroundApps.updatedAt)],
    })
    const app = apps.find((a) => a.title.toLowerCase() === want) ?? apps.find((a) => a.title.toLowerCase().includes(want))
    if (!app) return { content: `No app called "${input.appName}". Apps: ${apps.slice(0, 12).map((a) => a.title).join(', ')}.`, isError: true }
    const { getChannelPermission } = await import('@/lib/api/permissions')
    const perm = await getChannelPermission(app.channelId, ctx.userId)
    if (!perm || perm.role === 'viewer') return { content: 'They can view that channel but not publish its apps.', isError: true }
    const { publishDraft } = await import('@/lib/playground/appRelease')
    const r = await publishDraft(app, ctx.userId)
    if (!r.ok) return { content: r.error, isError: true }
    const { nanoid } = await import('nanoid')
    const token = app.shareToken || nanoid(16)
    await db.update(playgroundApps).set({ isPublic: true, shareToken: token, updatedAt: new Date() }).where(eq(playgroundApps.id, app.id))
    return {
      content: `${app.title} version ${r.version.version} is live on its public link${r.reused ? ' (it already was)' : ''}. The link under your reply opens it.`,
      label: `Published ${quote(app.title)}`,
      href: `/play/${token}`,
    }
  },
}

/**
 * Make a short video. Kanthink had no way to: asked for one, Kan used to hand
 * "render the video" to Claude Code, which can't either, and the person waited on
 * nothing. Gemini Omni makes it in the same turn, and the trace line links to it.
 */
const makeVideoTool: AgentTool = {
  name: 'make_video',
  description: 'Make a short video clip (3–15 seconds, with sound) from a prompt, with Gemini Omni 1.2 Flash, and show it. This is the only way to make a video: GPT models, Astra included, can write a video prompt or watch a video but cannot make one, and Claude Code doesn\'t render video, so never hand a video to Claude Code. If they asked for a particular model, use it for the prompt (use_model), then make the video here and say which model did which part. Write the prompt like a director: subject, action, camera, style, sound. Costs roughly 7¢ a second at 720p; default 10 seconds unless they say. Takes about a minute.',
  input_schema: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: 'The full video prompt.' },
      title: { type: 'string', description: 'A short name for the clip.' },
      seconds: { type: 'number', description: '3 to 15. Default 10.' },
      aspect: { type: 'string', enum: ['16:9', '9:16'], description: '16:9 landscape (default) or 9:16 for phones.' },
    },
    required: ['prompt', 'title'],
  },
  kind: 'write',
  running: (i) => `Making the video ${quote(String(i.title ?? ''))} with Gemini Omni`,
  async run(input, ctx) {
    const [{ resolveProviderKeys }, { generateVideo, VIDEO_MODEL_LABEL, videoCostUsd }, { uploadVideoToCloudinary }] = await Promise.all([
      import('@/lib/ai/keys'), import('@/lib/ai/videoGeneration'), import('@/lib/cloudinary'),
    ])
    const { keys } = await resolveProviderKeys(ctx.userId)
    if (!keys.google) return { content: 'No Google key, and video is made with Gemini Omni (Google). Tell them to add a Gemini key in settings to make videos.', isError: true, label: 'No Google key for video' }
    const title = String(input.title || 'Video').slice(0, 80)
    const seconds = typeof input.seconds === 'number' ? input.seconds : 10
    try {
      const v = await generateVideo(keys.google.apiKey, { prompt: String(input.prompt), seconds, aspect: input.aspect === '9:16' ? '9:16' : '16:9' }, AbortSignal.timeout(240_000))
      const up = await uploadVideoToCloudinary(v.data, `kanthink/videos/${ctx.userId}`)
      const cost = videoCostUsd(v.model, v.videoTokens)
      const price = cost < 1 ? `${Math.round(cost * 100)}¢` : `$${cost.toFixed(2)}`
      return {
        content: `Made "${title}" (${Math.round(seconds)}s, ${VIDEO_MODEL_LABEL}, cost ${price}). It plays right under your reply; its link: ${up.url}. Mention the cost in a few words. For more, or to have GPT-6.3 Astra build one as animation (cheaper, about 17¢), point them to the Theater at /theater.`,
        label: `Made the video ${quote(title)} · ${price}`,
        href: up.url,
      }
    } catch (err) {
      return { content: `The video didn't come out: ${err instanceof Error ? err.message : 'unknown error'}. Say what went wrong plainly; offer to try again.`, isError: true, label: 'The video didn’t come out' }
    }
  },
}

/** Words they might use for a model, matched against the catalog: "Astra", "gpt 6.3 astra", "sonnet". */
export async function findNamedModel(name: string) {
  const { MODEL_CATALOG } = await import('@/lib/ai/modelCatalog')
  const want = name.toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim()
  const all = MODEL_CATALOG.flatMap((g) => g.models.map((m) => ({ provider: g.provider, model: m.model, label: m.label })))
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim()
  return all.find((m) => norm(m.model) === want || norm(m.label) === want)
    ?? all.find((m) => norm(m.label).includes(want) || norm(m.model).includes(want))
    ?? all.find((m) => want.split(' ').filter((w) => w.length > 2).every((w) => norm(m.label).includes(w) || norm(m.model).includes(w)))
    ?? null
}

/**
 * Run one step on the model they named. Kan's own chat runs on one model; asked to
 * "use Astra to write X", it used to say it couldn't switch and write X itself.
 */
const useModelTool: AgentTool = {
  name: 'use_model',
  description: 'Have a specific AI model do one piece of writing or thinking, when they name a model ("use GPT-6.3 Astra to write…", "ask Gemini…"). Pass the model as they named it and the full instruction; you get its answer back word for word and should show it, saying which model wrote it. Text only: for a video use make_video, for an app build_app.',
  input_schema: {
    type: 'object',
    properties: {
      model: { type: 'string', description: 'The model as they named it, e.g. "GPT-6.3 Astra" or "gemini 4 neon".' },
      prompt: { type: 'string', description: 'The complete instruction for that model, with everything it needs.' },
    },
    required: ['model', 'prompt'],
  },
  kind: 'read',
  running: (i) => `Asking ${String(i.model ?? 'the model')}`,
  async run(input, ctx) {
    const found = await findNamedModel(String(input.model ?? ''))
    if (!found) return { content: `No model called "${input.model}" in Kanthink's catalog. Say so and name the closest ones.`, isError: true, label: 'Didn’t know that model' }
    const { getLLMClientForUser } = await import('@/lib/ai/llm')
    const { client, error } = await getLLMClientForUser(ctx.userId, { provider: found.provider, model: found.model })
    const { resolveProviderKeys } = await import('@/lib/ai/keys')
    const { keys } = await resolveProviderKeys(ctx.userId)
    if (!client || !keys[found.provider]) return { content: `${found.label} needs a ${found.provider} key, which they don't have set${error ? ` (${error})` : ''}. Say so plainly.`, isError: true, label: `No key for ${found.label}` }
    try {
      const r = await client.complete([{ role: 'user', content: String(input.prompt).slice(0, 20000) }], { maxTokens: 4000 })
      return { content: `${found.label} wrote:\n\n${r.content}`, label: `${found.label} wrote it` }
    } catch (err) {
      return { content: `${found.label} failed: ${err instanceof Error ? err.message : 'unknown error'}`, isError: true, label: `${found.label} failed` }
    }
  },
}

export function agentTools(ctx: Pick<ToolContext, 'readable' | 'isAdmin'>): AgentTool[] {
  const tools = [nowTool, ...voiceTools(), publishAppTool, ...studioTools(), ...approvalTools, makeVideoTool, useModelTool, suggestTool]
  if (ctx.readable.includes(WORK_CHANNEL_ID)) tools.splice(1, 0, claudeCodeTool)
  return ctx.isAdmin ? tools : tools.filter((t) => t.name !== 'query_mixpanel')
}

/** Claude's own web search, run on Anthropic's side. Shows in the trace like any tool. */
export const WEB_SEARCH_TOOL = { type: 'web_search_20250305', name: 'web_search', max_uses: 5 } as const
