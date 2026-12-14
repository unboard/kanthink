import type { AppStyle } from '../playground/style/tokens'
import type { PaymentReview, PaymentSetup } from '../playground/payments/types'
import { sqliteTable, text, integer, primaryKey, index, uniqueIndex, customType, real } from 'drizzle-orm/sqlite-core'

/**
 * Like text({ mode: 'json' }) but catches JSON.parse errors instead of crashing.
 * Returns the provided fallback value when the stored text is not valid JSON.
 */
const safeJsonText = <T>(fallback: T) => customType<{ data: T; driverData: string }>({
  dataType() { return 'text' },
  toDriver(value: T): string {
    return JSON.stringify(value)
  },
  fromDriver(value: string): T {
    if (value == null || value === '') return fallback
    try { return JSON.parse(value) as T }
    catch { return fallback }
  },
})

// NextAuth required tables
export const users = sqliteTable('users', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text('name'),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'timestamp' }),
  image: text('image'),
  /** IANA timezone from their browser, so schedules run at their 06:00, not the server's. */
  timezone: text('timezone'),

  // Subscription fields
  stripeCustomerId: text('stripe_customer_id'),
  subscriptionId: text('subscription_id'),
  subscriptionStatus: text('subscription_status').$type<'free' | 'active' | 'canceled' | 'past_due'>().default('free'),
  tier: text('tier').$type<'free' | 'premium'>().default('free'),
  currentPeriodEnd: integer('current_period_end', { mode: 'timestamp' }),

  // BYOK fields.
  //
  // These three are the single-key era: one provider, one key, one model. They are
  // still read, because accounts configured before this still hold their key here,
  // and resolveProviderKeys folds whichever provider they chose into the matching
  // column below. Nothing writes them any more.
  byokProvider: text('byok_provider').$type<'openai' | 'google' | null>(),
  byokApiKey: text('byok_api_key'),
  byokModel: text('byok_model'),

  // One key per provider, encrypted, held at the same time. Having both is the
  // point: a model choice stops being constrained by which single key you saved.
  openaiApiKey: text('openai_api_key'),
  googleApiKey: text('google_api_key'),
  anthropicApiKey: text('anthropic_api_key'),

  /**
   * The model almost everything runs on, provider-qualified ("google:gemini-3.8-flash").
   * NULL means the provider default for whichever key is configured.
   */
  modelDefault: text('model_default'),
  /**
   * Per-area exceptions to that, as { surface: choice }. Empty for most accounts,
   * and deliberately so — see lib/ai/modelPreferences: the default is the setting,
   * and these exist for the one area where somebody wants something different.
   */
  modelOverrides: text('model_overrides', { mode: 'json' }).$type<Record<string, string>>(),
  /**
   * The image model Kan draws with, provider-qualified ("openai:gpt-image-2.5-flare").
   * Separate from modelDefault because a text model cannot make a picture — one
   * setting covering both would be a choice that silently does nothing half the time.
   * NULL means the catalog default; see lib/ai/imageModels.
   */
  imageModelDefault: text('image_model_default'),

  // Agent seats. An 'agent' row is a real identity — its own name, avatar, session
  // and channel shares — but it owns no commercial relationship. Tier, BYOK and
  // quota all resolve through parentUserId; see resolveBillingUserId() in lib/usage.ts.
  // This is deliberately not "copy the parent's key onto the agent row": the key
  // stays on exactly one row, so rotating or revoking it is still a single edit.
  kind: text('kind').$type<'human' | 'agent'>().default('human'),
  parentUserId: text('parent_user_id'),

  // Where the share sheet / bookmarklet drops things by default. Stored per user
  // rather than in localStorage so the default is the same from the phone and the
  // desktop browser. Null falls back to the Kan Bookmarks inbox.
  saveDefaultChannelId: text('save_default_channel_id'),
  saveDefaultColumnId: text('save_default_column_id'),

  // The publisher's side of the app directory.
  /** Account-level house style for app thumbnails — what makes a set of them look related. */
  appImagePrompt: text('app_image_prompt'),
  /**
   * Ceiling across every app this account publishes, in cents, per window.
   *
   * The backstop that per-app limits cannot defeat: twenty apps each under their own
   * limit can still add up to a bill nobody agreed to.
   */
  appAiSpendLimitCents: integer('app_ai_spend_limit_cents'),
  /** Default ceiling applied to an app that has not set its own. */
  appAiDefaultLimitCents: integer('app_ai_default_limit_cents'),
  /** Vanity segment for the public app page at /apps/u/<slug>. */
  appPageSlug: text('app_page_slug'),
  appPageTitle: text('app_page_title'),
  appPageBio: text('app_page_bio'),
  appPagePublic: integer('app_page_public', { mode: 'boolean' }).default(false),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
})

export const accounts = sqliteTable('accounts', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  type: text('type').$type<'oauth' | 'oidc' | 'email'>().notNull(),
  provider: text('provider').notNull(),
  providerAccountId: text('provider_account_id').notNull(),
  refresh_token: text('refresh_token'),
  access_token: text('access_token'),
  expires_at: integer('expires_at'),
  token_type: text('token_type'),
  scope: text('scope'),
  id_token: text('id_token'),
  session_state: text('session_state'),
}, (table) => [
  primaryKey({ columns: [table.provider, table.providerAccountId] }),
])

export const sessions = sqliteTable('sessions', {
  sessionToken: text('session_token').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expires: integer('expires', { mode: 'timestamp' }).notNull(),
})

export const verificationTokens = sqliteTable('verification_tokens', {
  identifier: text('identifier').notNull(),
  token: text('token').notNull(),
  expires: integer('expires', { mode: 'timestamp' }).notNull(),
}, (table) => [
  primaryKey({ columns: [table.identifier, table.token] }),
])

// Usage tracking
export const usageRecords = sqliteTable('usage_records', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  requestType: text('request_type').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
})

// ===== KANBAN DATA TABLES =====

// Channels - main organizational unit
export const channels = sqliteTable('channels', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  ownerId: text('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description').default(''),
  status: text('status').$type<'active' | 'paused' | 'archived'>().default('active'),

  // AI settings
  aiInstructions: text('ai_instructions').default(''),
  includeBacksideInAI: integer('include_backside_in_ai', { mode: 'boolean' }).default(false),
  suggestionMode: text('suggestion_mode').$type<'off' | 'manual' | 'daily'>().default('off'),

  // Global help channel (read-only for all users)
  isGlobalHelp: integer('is_global_help', { mode: 'boolean' }).default(false),

  // Quick Save channel (one per user, auto-created)
  isQuickSave: integer('is_quick_save', { mode: 'boolean' }).default(false),

  // Cover image
  coverImageUrl: text('cover_image_url'),

  // JSON fields for complex data
  propertyDefinitions: text('property_definitions', { mode: 'json' }).$type<PropertyDefinitionJson[]>(),
  tagDefinitions: text('tag_definitions', { mode: 'json' }).$type<TagDefinitionJson[]>(),
  questions: text('questions', { mode: 'json' }).$type<ChannelQuestionJson[]>(),
  instructionHistory: text('instruction_history', { mode: 'json' }).$type<InstructionRevisionJson[]>(),
  unlinkedTaskOrder: text('unlinked_task_order', { mode: 'json' }).$type<string[]>(),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('channels_owner_idx').on(table.ownerId),
])

// Data source connections for channels (e.g. Mixpanel, Amplitude)
export const channelDataSources = sqliteTable('channel_data_sources', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  channelId: text('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),
  provider: text('provider').notNull(), // 'mixpanel', 'amplitude', etc.
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  tokenExpiresAt: integer('token_expires_at'), // epoch seconds
  metadata: text('metadata', { mode: 'json' }).$type<Record<string, unknown>>(), // provider-specific config (project id, region, etc.)
  status: text('status').$type<'active' | 'expired' | 'disconnected'>().default('active'),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('channel_data_sources_channel_idx').on(table.channelId),
  index('channel_data_sources_provider_idx').on(table.channelId, table.provider),
])

// Columns within a channel
export const columns = sqliteTable('columns', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  channelId: text('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  instructions: text('instructions'),
  processingPrompt: text('processing_prompt'),
  autoProcess: integer('auto_process', { mode: 'boolean' }).default(false),
  isAiTarget: integer('is_ai_target', { mode: 'boolean' }).default(false),
  position: integer('position').notNull().default(0),

  // Sticky sort preference. 'manual' (the default) means positions are whatever
  // the user dragged them to. Anything else is a rule new cards have to respect,
  // so a shared bookmark doesn't land at the bottom of a newest-first column.
  sortOrder: text('sort_order').$type<'manual' | 'created_newest' | 'created_oldest' | 'updated_newest' | 'updated_oldest'>().default('manual'),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('columns_channel_idx').on(table.channelId),
  index('columns_position_idx').on(table.channelId, table.position),
])

// Cards within columns
export const cards = sqliteTable('cards', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  channelId: text('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),
  columnId: text('column_id').notNull().references(() => columns.id, { onDelete: 'cascade' }),

  title: text('title').notNull(),
  messages: text('messages', { mode: 'json' }).$type<CardMessageJson[]>().default([]),
  coverImageUrl: text('cover_image_url'),
  summary: text('summary'),
  summaryUpdatedAt: integer('summary_updated_at', { mode: 'timestamp' }),
  source: text('source').$type<'manual' | 'ai'>().default('manual'),

  // Card metadata
  properties: text('properties', { mode: 'json' }).$type<CardPropertyJson[]>(),
  tags: text('tags', { mode: 'json' }).$type<string[]>(),

  // Assignment
  assignedTo: text('assigned_to', { mode: 'json' }).$type<string[]>(),

  // Positioning: position for ordering within column, isArchived for backside
  position: integer('position').notNull().default(0),
  isArchived: integer('is_archived', { mode: 'boolean' }).default(false),

  // Pending review: AI-generated cards awaiting approval. A third position bucket
  // alongside active and archived — see lib/db/cardBuckets.ts.
  isPendingReview: integer('is_pending_review', { mode: 'boolean' }).default(false),
  reviewRunId: text('review_run_id'),  // groups cards produced by one shroom run

  // Task visibility preference
  hideCompletedTasks: integer('hide_completed_tasks', { mode: 'boolean' }).default(false),

  // Agent processing state (persisted so it survives page reload)
  isProcessing: integer('is_processing', { mode: 'boolean' }).default(false),
  processingStatus: text('processing_status'),

  // AI tracking
  createdByInstructionId: text('created_by_instruction_id'),
  processedByInstructions: text('processed_by_instructions', { mode: 'json' }).$type<Record<string, string>>(),

  // Spawned channels
  spawnedChannelIds: text('spawned_channel_ids', { mode: 'json' }).$type<string[]>(),

  // Public sharing
  isPublic: integer('is_public', { mode: 'boolean' }).default(false),
  shareToken: text('share_token'),
  shareTheme: text('share_theme').default('conversational'),

  // Snooze
  snoozedUntil: integer('snoozed_until', { mode: 'timestamp' }),

  // Visual
  color: text('color'),  // Left border color: 'red', 'blue', 'green', etc.

  // Pinning
  pinnedAt: integer('pinned_at', { mode: 'timestamp' }),

  // Card-level reactions
  reactions: text('reactions', { mode: 'json' }).$type<{ emoji: string; userIds: string[] }[]>(),

  // Widget card type system
  cardType: text('card_type'),  // null = standard, 'calendar', 'poll', etc.
  typeData: text('type_data', { mode: 'json' }),  // type-specific configuration

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('cards_channel_idx').on(table.channelId),
  index('cards_column_idx').on(table.columnId),
  index('cards_position_idx').on(table.columnId, table.isArchived, table.position),
  index('cards_review_idx').on(table.columnId, table.isPendingReview),
])

// Tasks (can be linked to cards or standalone)
export const tasks = sqliteTable('tasks', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  channelId: text('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),
  cardId: text('card_id').references(() => cards.id, { onDelete: 'cascade' }),
  columnId: text('column_id'),        // Which column this standalone task lives in (null = card-owned)

  title: text('title').notNull(),
  description: text('description').default(''),
  status: text('status').$type<'not_started' | 'in_progress' | 'on_hold' | 'done'>().default('not_started'),

  assignedTo: text('assigned_to', { mode: 'json' }).$type<string[]>(),
  notes: safeJsonText<TaskNoteJson[]>([])('notes').default([]),
  dueDate: integer('due_date', { mode: 'timestamp' }),
  completedAt: integer('completed_at', { mode: 'timestamp' }),

  createdBy: text('created_by'),
  position: integer('position').notNull().default(0),

  // Snooze
  snoozedUntil: integer('snoozed_until', { mode: 'timestamp' }),

  // Archive
  isArchived: integer('is_archived', { mode: 'boolean' }).default(false),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('tasks_channel_idx').on(table.channelId),
  index('tasks_card_idx').on(table.cardId),
  index('tasks_column_idx').on(table.columnId),
])

/**
 * Playground apps — generated single-file React apps that hang off a card.
 *
 * An app is an artifact of its source card, the way a task is: many per card,
 * listed under the tasks, each opening its own drawer. The card supplies the
 * brief for the first build and stays linked from the top of the app's thread;
 * after that the app owns its own conversation and its own code.
 *
 * This replaced the older model where a playground WAS a card
 * (`cards.cardType = 'playground'`, code in `cards.typeData`), which capped a
 * card at one app and made the card's thread do double duty as build log and
 * discussion. Those cards' data is still on disk but nothing reads it.
 */
export const playgroundApps = sqliteTable('playground_apps', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  channelId: text('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),
  // The card this app is an artifact of. Deleting the card takes its apps with it.
  cardId: text('card_id').notNull().references(() => cards.id, { onDelete: 'cascade' }),

  title: text('title').notNull().default('New app'),
  summary: text('summary'),

  // --- The build ---
  code: text('code'),
  generationCount: integer('generation_count').notNull().default(0),
  /** Running list of established design decisions, re-injected on every iteration. */
  designNotes: text('design_notes'),
  /**
   * What this app must do, carried forward on every build.
   *
   * Separate from designNotes, which records how it looks and how it was put
   * together. This is the contract: the things that have to stay true however the
   * code is rearranged.
   *
   * It exists because a thread is a window. The builder sees the last forty
   * messages and preflight the last fourteen, so a requirement stated early stops
   * being visible long before it stops mattering — which is why people end up
   * saying the same thing three times, each time a little less politely.
   */
  requirements: text('requirements'),
  /**
   * The app as it stood immediately before the most recent build.
   *
   * Releases are the deliberate history: you publish, and that version is kept. But
   * a build overwrites the draft in place, and until you have published even once
   * there is no history at all — so a single mis-aimed click could destroy work with
   * nothing to go back to. One step of undo, written before every build, costs one
   * column and removes that cliff.
   *
   * Deeper history is still what publishing is for.
   */
  previousBuild: text('previous_build', { mode: 'json' }).$type<{
    code: string
    designNotes?: string | null
    requirements?: string | null
    notes?: string | null
    dependencies?: string[] | null
    generationCount: number
    savedAt: string
  } | null>(),
  /** Kan's notes from the most recent build, shown under the preview. */
  lastNotes: text('last_notes'),
  /**
   * The build in flight, step by step, for the trace in the app drawer. Written by
   * the generator as it moves through its phases and cleared when it returns, so a
   * value here only means anything while a build is running.
   */
  buildProgress: text('build_progress', { mode: 'json' }).$type<{
    startedAt: number
    steps: { label: string; status: 'running' | 'done' | 'error'; at: number }[]
    /** Set once the build ended; then error or note says how. See lib/playground/buildProgress. */
    finishedAt?: number
    error?: string
    note?: string
  } | null>(),
  /**
   * Runtime dependency declarations in lib/playground/runtime grammar, as declared
   * by the model. Stored as declarations rather than resolved URLs so resolution
   * rules can change without rewriting rows — always re-resolved via resolveDeps.
   */
  dependencies: safeJsonText<string[]>([])('dependencies').default([]),

  // --- Model + cost ---
  lastModelId: text('last_model_id'),
  lastUsage: text('last_usage', { mode: 'json' }).$type<PlaygroundUsageJson | null>(),
  /** Sticky per-app model choice; falls back to the 'auto' router when null. */
  modelId: text('model_id'),

  // --- Thread ---
  // Same message shape as a card thread, so the chat components are shared.
  messages: safeJsonText<CardMessageJson[]>([])('messages').default([]),

  // --- Directory ---
  /**
   * The app's face in the directory. Generated on demand rather than on build:
   * an image costs money and most apps are iterated on a dozen times before
   * anyone would want a picture of them.
   */
  thumbnailUrl: text('thumbnail_url'),
  /** The brief that produced the current thumbnail, so "regenerate" can reuse it. */
  thumbnailPrompt: text('thumbnail_prompt'),
  /** 'none' | 'pending' | 'ready' | 'failed'. Drives the directory's placeholder state. */
  thumbnailStatus: text('thumbnail_status').$type<'none' | 'pending' | 'ready' | 'failed'>().default('none'),
  /** One line the owner writes for the directory and the public page. */
  tagline: text('tagline'),
  /** Public apps are listed on the owner's public app page unless this is off. */
  listedInDirectory: integer('listed_in_directory', { mode: 'boolean' }).default(true),
  /** Opens of the public /play link. Cheap counter, not analytics. */
  viewCount: integer('view_count').notNull().default(0),

  // --- Studio test page ---
  //
  // Before an app exists, its /play link can be a test page: the pitch, the price,
  // and a Reserve button that saves an email. Nobody is charged and no app code is
  // served. People who reserve become this app's users, so when the build lands in
  // this same row they are already its first customers-in-waiting.
  reserveMode: integer('reserve_mode', { mode: 'boolean' }).default(false),
  reservePage: text('reserve_page', { mode: 'json' }).$type<{ headline: string; pitch: string; priceLabel: string; bullets?: string[] } | null>(),

  /**
   * How the app looks: a look, palette, fonts, corners, density, logo and the
   * owner's own direction. Kan picks one on the first build; the Style tab changes
   * it. Injected into the page at runtime as CSS variables and a Tailwind config,
   * so recoloring an app built on the tokens needs no rebuild. See
   * lib/playground/style. Null for apps from before styles existed.
   */
  style: text('style', { mode: 'json' }).$type<AppStyle | null>(),

  // --- AI spending ---
  //
  // A published app's AI calls are billed to whoever published it, and until this
  // existed there was no ceiling at all: an AI-flavoured app shared somewhere busy
  // spent the owner's money once per visitor, uncapped.
  //
  // Null means "use the account default", which is itself finite. There is no
  // setting anywhere that means unlimited.
  /** Ceiling for this app, in cents, per window. */
  aiSpendLimitCents: integer('ai_spend_limit_cents'),
  /** Ceiling per identified customer, in cents, per window. */
  aiCustomerLimitCents: integer('ai_customer_limit_cents'),

  // --- Paywall ---
  // A published app can charge. The price lives on Stripe; these columns are the
  // local handle on it, so flipping the paywall off never destroys the product.
  paywallEnabled: integer('paywall_enabled', { mode: 'boolean' }).default(false),
  /**
   * Where the gate sits.
   *
   * 'app' — the door. Nobody unpaid ever receives the code, which is the strongest
   * thing this can be and the right default for something whose whole value is the
   * thing itself.
   *
   * 'action' — inside. Everyone gets in and the app decides what costs money, via
   * window.kanthinkPay. The code ships to everyone, so the gate is only as honest
   * as the server behind it: entitlement is re-checked on /api/playground/ai, which
   * is the one capability an unpaid visitor could otherwise spend real money on.
   */
  paywallMode: text('paywall_mode').$type<'app' | 'action' | 'order'>().default('app'),
  /**
   * 'order' — a shop. Each purchase is its own order, paid for separately through
   * window.kanthinkPay.order(), and nothing is "unlocked": the app stays free to
   * open, and sign-in for saved work never routes through checkout. See app_orders.
   */
  /** Minor units (cents). Null until a price is set. */
  priceAmount: integer('price_amount'),
  priceCurrency: text('price_currency').default('usd'),
  /** 'one_time' | 'month' | 'year' — what the buyer is agreeing to. */
  priceInterval: text('price_interval').$type<'one_time' | 'month' | 'year'>(),
  stripeProductId: text('stripe_product_id'),
  stripePriceId: text('stripe_price_id'),
  /**
   * What the owner told us about selling: how buyers get what they paid for, what
   * to collect at checkout, and (for action paywalls) what costs money. Asked for in
   * the Access section, in plain questions, and handed to every build. See
   * lib/playground/payments.
   */
  paymentSetup: text('payment_setup', { mode: 'json' }).$type<PaymentSetup | null>(),
  /**
   * Kan's read of the app against its payment settings: what it sells, the mode it
   * should use, and whether the code takes money the way the settings say. Keyed by
   * a hash of the code it read, so a stale review is recognizable.
   */
  paymentReview: text('payment_review', { mode: 'json' }).$type<PaymentReview | null>(),

  // --- Draft and published ---
  //
  // `code` above is the DRAFT. It is what a build writes and what the owner
  // previews, and customers never see it. What they get is the version row this
  // points at, which only moves when somebody publishes.
  //
  // Before this existed a build went straight to whoever was using the app, so
  // iterating on something you had sold meant rewriting it under its customers.
  publishedVersionId: text('published_version_id'),
  /**
   * Records written by the app while being previewed as a draft.
   *
   * A draft preview runs the same generated code against the same helpers, so
   * without somewhere else to put them, testing a save would overwrite what real
   * customers had stored. Never read by the public page, and never promoted.
   */
  draftSavedRecords: safeJsonText<SavedRecordJson[]>([])('draft_saved_records').default([]),

  // --- Sharing ---
  isPublic: integer('is_public', { mode: 'boolean' }).default(false),
  shareToken: text('share_token'),
  /** Signed HMAC the sandboxed iframe uses to call back into /api/playground/ai. */
  appToken: text('app_token'),
  /** Records the running app persisted via window.kanthinkSave. */
  savedRecords: safeJsonText<SavedRecordJson[]>([])('saved_records').default([]),

  position: integer('position').notNull().default(0),
  createdBy: text('created_by'),
  isArchived: integer('is_archived', { mode: 'boolean' }).default(false),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('playground_apps_card_idx').on(table.cardId),
  index('playground_apps_channel_idx').on(table.channelId),
  index('playground_apps_share_idx').on(table.shareToken),
])

/**
 * A published release of an app.
 *
 * Immutable once written: publishing appends, it never edits. That is what makes
 * rollback a pointer move rather than a restore, and what lets a customer keep
 * using the thing they paid for while the next version is being argued with.
 *
 * Only what is needed to SERVE a version lives here. Purchases, feedback and saved
 * records hang off the app, not the release, so publishing and rolling back cannot
 * disturb them — the separation is the guarantee, not a rule anyone has to follow.
 */
export const playgroundAppVersions = sqliteTable('playground_app_versions', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  appId: text('app_id').notNull().references(() => playgroundApps.id, { onDelete: 'cascade' }),

  /** 1, 2, 3… per app. What the owner and the changelog call it. */
  version: integer('version').notNull(),

  code: text('code').notNull(),
  dependencies: safeJsonText<string[]>([])('dependencies').default([]),
  title: text('title').notNull(),
  summary: text('summary'),
  designNotes: text('design_notes'),
  /** The style this release was cut with, so restyling the draft never changes what customers see. */
  style: text('style', { mode: 'json' }).$type<AppStyle | null>(),
  /** What changed in this release, for the history list. */
  notes: text('notes'),
  /** The build this was cut from, so a release can be traced to its generation. */
  sourceGeneration: integer('source_generation'),
  modelId: text('model_id'),

  publishedAt: integer('published_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  publishedBy: text('published_by'),
}, (table) => [
  index('playground_app_versions_app_idx').on(table.appId, table.version),
])

/**
 * Someone who uses a published app.
 *
 * Deliberately not a Kanthink account. A buyer of a $4 app should not have to make
 * a board to open the thing they bought, so identity here is an email plus a signed
 * access token in a cookie — see lib/playground/appAccess. If that email already
 * belongs to a Kanthink user, userId links the two and the publisher's replies reach
 * them through the normal notification path as well as through the app.
 */
export const appUsers = sqliteTable('app_users', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  appId: text('app_id').notNull().references(() => playgroundApps.id, { onDelete: 'cascade' }),
  /** The publisher. Denormalized so "everyone across all my apps" is one query. */
  ownerId: text('owner_id').notNull(),

  email: text('email').notNull(),
  name: text('name'),
  /** Set when the email matches a Kanthink account. */
  userId: text('user_id'),

  /**
   * A roll-up of this person's purchases, kept for the publisher's list and the
   * directory counts. DERIVED — recomputed whenever a purchase changes, and never
   * the thing an access decision reads.
   *
   * It used to be the whole story, which is why two purchases on one address
   * collided: the second overwrote the first's identifiers, and refunding either
   * one revoked both. Purchases live in app_purchases now, one row each.
   */
  status: text('status').$type<'free' | 'paid' | 'refunded' | 'canceled'>().notNull().default('free'),
  stripeCustomerId: text('stripe_customer_id'),
  stripeSubscriptionId: text('stripe_subscription_id'),
  stripePaymentIntentId: text('stripe_payment_intent_id'),
  /** Minor units actually charged, kept even if the app's price later changes. */
  amountPaid: integer('amount_paid'),
  currency: text('currency'),
  paidAt: integer('paid_at', { mode: 'timestamp' }),
  /** For subscriptions: when the current period runs out. Null for one-time buys. */
  accessExpiresAt: integer('access_expires_at', { mode: 'timestamp' }),

  /** Usage, as much as a static page can honestly report: opens and last seen. */
  sessionCount: integer('session_count').notNull().default(0),
  lastSeenAt: integer('last_seen_at', { mode: 'timestamp' }),
  /** Unread messages from this person, for the publisher's badge. */
  unreadForOwner: integer('unread_for_owner').notNull().default(0),
  /** When they reserved this app on its test page, before it existed. */
  reservedAt: integer('reserved_at', { mode: 'timestamp' }),
  /** They asked not to be emailed about this app again. Every people email checks it. */
  unsubscribedAt: integer('unsubscribed_at', { mode: 'timestamp' }),

  // --- Proof that this email belongs to whoever is holding the cookie ---
  //
  // Access used to be granted on a typed email alone, which meant knowing a
  // customer's address was the same as being them: their paid access, and their
  // support thread. Nothing is granted now until the address is proved, and every
  // grant issued before this existed reads as unverified and has to be proved once.
  verifiedAt: integer('verified_at', { mode: 'timestamp' }),
  /**
   * Bumping this invalidates every outstanding session for this person.
   *
   * Sessions are signed over it, so revocation is a single increment rather than a
   * secret rotation that would sign out every customer of every app.
   */
  sessionEpoch: integer('session_epoch').notNull().default(0),
  /** HMAC of the outstanding one-time code. The code itself is never stored. */
  verificationCodeHash: text('verification_code_hash'),
  verificationExpiresAt: integer('verification_expires_at', { mode: 'timestamp' }),
  /** Wrong guesses against the current code. Burns the code when it runs out. */
  verificationAttempts: integer('verification_attempts').notNull().default(0),
  /** When the last code went out, so codes cannot be used to mailbomb someone. */
  verificationSentAt: integer('verification_sent_at', { mode: 'timestamp' }),
  /** Codes sent in the current window, for the same reason. */
  verificationSendCount: integer('verification_send_count').notNull().default(0),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  uniqueIndex('app_users_app_email_idx').on(table.appId, table.email),
  index('app_users_app_idx').on(table.appId),
  index('app_users_owner_idx').on(table.ownerId),
  index('app_users_user_idx').on(table.userId),
])

/**
 * What one customer has saved in one app.
 *
 * The thing a published app was missing. Generated apps had localStorage, which the
 * sandbox does not really give them — the host keeps a copy per browser — so a
 * person's work lived on one device and vanished if they cleared the site. An app
 * that tells someone their progress is saved when it is only cached is worse than
 * one that never claimed to save at all.
 *
 * Rows are addressed by (app, customer, scope, key) and nothing else. Notably NOT
 * by release: publishing a new version of an app changes the code customers run and
 * leaves every one of these rows exactly where it was.
 *
 * Ownership is enforced on the server. The key a request may write is derived from
 * the session it arrives with, never from anything the app sends, so a page cannot
 * ask for somebody else's row by naming it.
 */
export const appCustomerData = sqliteTable('app_customer_data', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  appId: text('app_id').notNull().references(() => playgroundApps.id, { onDelete: 'cascade' }),
  appUserId: text('app_user_id').notNull().references(() => appUsers.id, { onDelete: 'cascade' }),

  /**
   * 'live' for the published app; 'draft' for the owner previewing a build.
   *
   * Separate namespaces, because an owner checking that saving works should not be
   * writing over what their customers have stored.
   */
  scope: text('scope').$type<'live' | 'draft'>().notNull().default('live'),

  /** The app's own name for this piece of data. */
  key: text('key').notNull(),
  /** JSON, as text. Shape is the app's business. */
  value: text('value').notNull(),
  /** Byte length of value, so a customer's total is a sum rather than a scan. */
  bytes: integer('bytes').notNull().default(0),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  uniqueIndex('app_customer_data_key_idx').on(table.appId, table.appUserId, table.scope, table.key),
  index('app_customer_data_member_idx').on(table.appUserId, table.scope),
])

/**
 * The conversation between one app user and the app's publisher.
 *
 * One thread per (app, person). A published app has a Feedback button; what arrives
 * lands here, and the publisher answers from the app's Audience tab. Turning a
 * complaint into a fix is a button on that thread — it posts the message into the
 * app's own build thread, which is where the generator reads its brief from.
 */
export const appMessages = sqliteTable('app_messages', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  appId: text('app_id').notNull().references(() => playgroundApps.id, { onDelete: 'cascade' }),
  appUserId: text('app_user_id').notNull().references(() => appUsers.id, { onDelete: 'cascade' }),
  /** 'user' — from the person using the app; 'publisher' — the reply. */
  sender: text('sender').$type<'user' | 'publisher'>().notNull(),
  body: text('body').notNull(),
  /** Read by the other side. */
  isRead: integer('is_read', { mode: 'boolean' }).default(false),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('app_messages_app_idx').on(table.appId, table.createdAt),
  index('app_messages_thread_idx').on(table.appUserId, table.createdAt),
])

/**
 * A browser that agreed to receive Kanthink notifications through Web Push, so an
 * order or a sale reaches the owner's phone even when no Kanthink tab is open.
 * One row per browser; a subscription the push service says is gone is deleted.
 */
export const pushSubscriptions = sqliteTable('push_subscriptions', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull(),
  endpoint: text('endpoint').notNull(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  userAgent: text('user_agent'),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  lastUsedAt: integer('last_used_at', { mode: 'timestamp' }),
}, (table) => [
  uniqueIndex('push_subscriptions_endpoint_idx').on(table.endpoint),
  index('push_subscriptions_user_idx').on(table.userId),
])

/**
 * One order in an app that sells things.
 *
 * Not a purchase: a purchase buys access, and an order buys an item. The rock shop
 * that started this sold access by mistake, which meant one payment unlocked every
 * rock after it and no order ever reached the seller. Here each order is its own
 * Stripe Checkout, carries what was bought and who bought it, and lands in front of
 * the owner to fulfill.
 *
 * The amount is always the server's: the app names the item, never the price.
 */
export const appOrders = sqliteTable('app_orders', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  appId: text('app_id').notNull().references(() => playgroundApps.id, { onDelete: 'cascade' }),
  /** The publisher, denormalized so "orders across my apps" is one query. */
  ownerId: text('owner_id').notNull(),
  /**
   * What the buyer and the owner call it: five random digits, unique within the app.
   * Random so it doesn't tell a buyer how few orders came before theirs.
   */
  number: integer('number').notNull(),
  /** The buyer as one of the app's people, once they've paid. Links the order to the People tab. */
  appUserId: text('app_user_id'),
  item: text('item').notNull(),
  quantity: integer('quantity').notNull().default(1),
  /** What the app attached: which variant, a personalization, its own ids. */
  details: text('details', { mode: 'json' }).$type<Record<string, string> | null>(),
  /** Minor units, total for the order. */
  amount: integer('amount').notNull(),
  currency: text('currency').notNull(),
  status: text('status').$type<'pending' | 'paid' | 'fulfilled' | 'canceled' | 'refunded'>().notNull().default('pending'),
  buyerEmail: text('buyer_email'),
  buyerName: text('buyer_name'),
  buyerPhone: text('buyer_phone'),
  shipping: text('shipping', { mode: 'json' }).$type<Record<string, string> | null>(),
  buyerNote: text('buyer_note'),
  stripeCheckoutSessionId: text('stripe_checkout_session_id'),
  stripePaymentIntentId: text('stripe_payment_intent_id'),
  /** The page the buyer ordered from, so they come back to it. */
  returnPath: text('return_path'),
  /** Placed from the owner's own draft preview: never charged. */
  isTest: integer('is_test', { mode: 'boolean' }).default(false),
  paidAt: integer('paid_at', { mode: 'timestamp' }),
  fulfilledAt: integer('fulfilled_at', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  uniqueIndex('app_orders_checkout_idx').on(table.stripeCheckoutSessionId),
  index('app_orders_app_idx').on(table.appId, table.createdAt),
  index('app_orders_intent_idx').on(table.stripePaymentIntentId),
  index('app_orders_owner_idx').on(table.ownerId, table.status),
  index('app_orders_user_idx').on(table.appUserId),
])

/**
 * One purchase of one app.
 *
 * Separate from the person who made it, because those are different things and
 * conflating them was a billing defect: two purchases against the same email shared
 * a row, so the second overwrote the first's subscription id — leaving a live Stripe
 * subscription nothing in Kanthink could cancel — and refunding either one revoked
 * access for both.
 *
 * Each purchase now carries its own identifiers, its own status, and its own expiry.
 * A refund touches one row. A session granted by a purchase names that purchase, so
 * it cannot inherit access from a sibling that happens to share an address.
 */
export const appPurchases = sqliteTable('app_purchases', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  appId: text('app_id').notNull().references(() => playgroundApps.id, { onDelete: 'cascade' }),
  /** The identity it was bought against. Several purchases may share one. */
  appUserId: text('app_user_id').notNull().references(() => appUsers.id, { onDelete: 'cascade' }),

  /** 'active' — grants access; the rest are ways it stopped doing so. */
  status: text('status').$type<'active' | 'refunded' | 'canceled' | 'expired'>().notNull().default('active'),

  /**
   * The checkout session that created it. Unique, and the reason a webhook
   * delivered three times produces one purchase rather than three.
   */
  stripeCheckoutSessionId: text('stripe_checkout_session_id'),
  stripeCustomerId: text('stripe_customer_id'),
  stripeSubscriptionId: text('stripe_subscription_id'),
  stripePaymentIntentId: text('stripe_payment_intent_id'),

  /** Minor units actually charged, kept even if the app's price later changes. */
  amount: integer('amount'),
  currency: text('currency'),
  interval: text('interval').$type<'one_time' | 'month' | 'year'>(),

  paidAt: integer('paid_at', { mode: 'timestamp' }),
  /** Subscriptions lapse; a one-time purchase never does. */
  accessExpiresAt: integer('access_expires_at', { mode: 'timestamp' }),
  /** When it stopped granting access, and why, for the publisher's ledger. */
  endedAt: integer('ended_at', { mode: 'timestamp' }),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  uniqueIndex('app_purchases_checkout_idx').on(table.stripeCheckoutSessionId),
  index('app_purchases_user_idx').on(table.appUserId),
  index('app_purchases_app_idx').on(table.appId),
  index('app_purchases_subscription_idx').on(table.stripeSubscriptionId),
  index('app_purchases_intent_idx').on(table.stripePaymentIntentId),
])

/**
 * Every AI call an app makes, reserved before it happens and settled after.
 *
 * Two rows would be simpler — a counter per app, incremented after each call — and
 * would be wrong. A counter read, then written, lets ten simultaneous visitors all
 * see the same remaining allowance and all spend it. So a call inserts its estimate
 * FIRST, under a conditional that fails if the estimate would not fit, and the
 * insert either happens or does not. Admission is the write.
 *
 * Rows are never deleted by publishing or rolling back, which is what keeps a
 * release from resetting the bill.
 */
export const appAiUsage = sqliteTable('app_ai_usage', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  appId: text('app_id').notNull().references(() => playgroundApps.id, { onDelete: 'cascade' }),
  /** Denormalized so the owner's total is one query rather than a join per app. */
  ownerId: text('owner_id').notNull(),

  /** The customer this was spent on behalf of, when we know who that is. */
  appUserId: text('app_user_id'),
  /** A per-visitor key for people who have not identified themselves. */
  visitorKey: text('visitor_key'),

  /** 'text' | 'image'. Both count; image is the expensive one. */
  kind: text('kind').$type<'text' | 'image'>().notNull(),
  model: text('model'),
  /** True when this came from an owner previewing a draft rather than a customer. */
  isDraft: integer('is_draft', { mode: 'boolean' }).notNull().default(false),

  /**
   * What was set aside before the call, in tenths of a cent.
   *
   * Tenths because a cheap text call costs a fraction of a cent, and rounding every
   * one up to a whole cent would overstate a busy app's spend by an order of magnitude.
   */
  reservedMillicents: integer('reserved_millicents').notNull(),
  /** What it actually cost, once known. Null until settled. */
  actualMillicents: integer('actual_millicents'),

  /**
   * 'reserved'  — in flight, still counts against the limit
   * 'settled'   — finished, actual cost known (or assumed, after a timeout)
   * 'released'  — provider refused before doing work; the reservation is given back
   */
  status: text('status').$type<'reserved' | 'settled' | 'released'>().notNull().default('reserved'),
  /** Why a row was released or assumed-charged, for anyone auditing a bill. */
  note: text('note'),

  /** The window this belongs to, e.g. "2026-09". Limits are per window. */
  periodKey: text('period_key').notNull(),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  settledAt: integer('settled_at', { mode: 'timestamp' }),
}, (table) => [
  index('app_ai_usage_app_period_idx').on(table.appId, table.periodKey, table.status),
  index('app_ai_usage_owner_period_idx').on(table.ownerId, table.periodKey, table.status),
  index('app_ai_usage_customer_idx').on(table.appId, table.appUserId, table.periodKey),
  index('app_ai_usage_visitor_idx').on(table.appId, table.visitorKey, table.periodKey),
])

// Instruction cards for AI automation
export const instructionCards = sqliteTable('instruction_cards', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  channelId: text('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),

  title: text('title').notNull(),
  instructions: text('instructions').notNull(),
  // 'build' generates an app onto the target card from the card's own thread — see
  // lib/playground/generateApp. Repeat runs iterate the card's existing app rather
  // than spawning a new one. Stored as text, so no migration for the new value.
  action: text('action').$type<'generate' | 'modify' | 'move' | 'report' | 'build'>().notNull(),
  /**
   * The shroom's face, as "shape:pattern:color" — see lib/shrooms/avatar.
   * Null means nobody picked one, and a stable avatar is derived from the id
   * instead, so a channel's shrooms look different without anyone doing anything.
   */
  avatar: text('avatar'),
  target: text('target', { mode: 'json' }).$type<InstructionTargetJson>().notNull(),
  contextColumns: text('context_columns', { mode: 'json' }).$type<ContextColumnSelectionJson>(),

  runMode: text('run_mode').$type<'manual' | 'automatic'>().default('manual'),
  cardCount: integer('card_count'),
  interviewQuestions: text('interview_questions', { mode: 'json' }).$type<string[]>(),

  // Automation fields
  isEnabled: integer('is_enabled', { mode: 'boolean' }).default(false),
  triggers: text('triggers', { mode: 'json' }).$type<AutomaticTriggerJson[]>(),
  safeguards: text('safeguards', { mode: 'json' }).$type<AutomaticSafeguardsJson>(),

  // Global resource (available to all users, created by admin/Kanthink)
  isGlobalResource: integer('is_global_resource', { mode: 'boolean' }).default(false),
  coverImageUrl: text('cover_image_url'),

  // 'global' shrooms are offered on every board the owner has, not just channelId's.
  // channelId is still the row's anchor (it's a NOT NULL FK) — it just stops being the
  // only place the shroom shows up.
  scope: text('scope').$type<'channel' | 'global'>().default('channel'),

  // Conversational creation/editing history
  conversationHistory: text('conversation_history', { mode: 'json' }).$type<ShroomChatMessageJson[]>(),

  // Multi-step action sequence
  steps: text('steps', { mode: 'json' }).$type<{ action: string; targetColumnId: string; description: string; cardCount?: number }[]>(),

  // Chaining: run another shroom after this one completes
  nextInstructionId: text('next_instruction_id'),

  // Skip review queue for generate actions
  autoApprove: integer('auto_approve').default(0),

  // "Email me after this runs" — a natural-language brief, not a template.
  // Kan composes the actual email at send time from the brief plus the run's outcome.
  emailConfig: text('email_config', { mode: 'json' }).$type<ShroomEmailConfigJson>(),

  // Generated one-liner shown on the card, distinct from the instructions sent to the model
  summary: text('summary'),

  // Per-shroom model override, provider-qualified ("google:gemini-3.7-flash").
  // NULL means the account default.
  modelId: text('model_id'),

  // Web ability: { mode: 'auto' | 'always' | 'off', focus?: string }. NULL means 'auto'.
  webAccess: text('web_access', { mode: 'json' }).$type<ShroomWebAccessJson>(),

  // What the shroom may do beyond writing a note. NULL means unrestricted.
  capabilities: text('capabilities', { mode: 'json' }).$type<ShroomCapabilitiesJson>(),

  // What a run must be handed for this shroom to make sense. NULL falls back to the
  // action's natural minimum.
  inputRequirements: text('input_requirements', { mode: 'json' }).$type<ShroomInputRequirementsJson>(),

  lastExecutedAt: integer('last_executed_at', { mode: 'timestamp' }),
  nextScheduledRun: integer('next_scheduled_run', { mode: 'timestamp' }),
  dailyExecutionCount: integer('daily_execution_count').default(0),
  dailyCountResetAt: integer('daily_count_reset_at', { mode: 'timestamp' }),
  executionHistory: text('execution_history', { mode: 'json' }).$type<ExecutionRecordJson[]>(),

  position: integer('position').notNull().default(0),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('instruction_cards_channel_idx').on(table.channelId),
])

// Folders for organizing channels (user-specific)
export const folders = sqliteTable('folders', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  isCollapsed: integer('is_collapsed', { mode: 'boolean' }).default(false),
  position: integer('position').notNull().default(0),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('folders_user_idx').on(table.userId),
])

// Per-user channel organization (handles both owned and shared channels)
export const userChannelOrg = sqliteTable('user_channel_org', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  channelId: text('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),
  folderId: text('folder_id').references(() => folders.id, { onDelete: 'set null' }),
  position: integer('position').notNull().default(0),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  uniqueIndex('user_channel_org_unique').on(table.userId, table.channelId),
  index('user_channel_org_user_idx').on(table.userId),
  index('user_channel_org_folder_idx').on(table.folderId),
])

// Folder sharing (share an entire folder + all its channels)
export const folderShares = sqliteTable('folder_shares', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  folderId: text('folder_id').notNull().references(() => folders.id, { onDelete: 'cascade' }),
  userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
  email: text('email'),
  role: text('role').$type<'editor' | 'viewer'>().notNull(),

  invitedBy: text('invited_by').references(() => users.id, { onDelete: 'set null' }),
  invitedAt: integer('invited_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  acceptedAt: integer('accepted_at', { mode: 'timestamp' }),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('folder_shares_folder_idx').on(table.folderId),
  index('folder_shares_user_idx').on(table.userId),
  index('folder_shares_email_idx').on(table.email),
])

// Channel sharing (email invites and active shares)
export const channelShares = sqliteTable('channel_shares', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  channelId: text('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),
  userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
  email: text('email'),
  role: text('role').$type<'owner' | 'editor' | 'viewer'>().notNull(),
  roleDescription: text('role_description'),

  // Back-reference to folder share (for cascade create/delete)
  folderShareId: text('folder_share_id').references(() => folderShares.id, { onDelete: 'set null' }),

  invitedBy: text('invited_by').references(() => users.id, { onDelete: 'set null' }),
  invitedAt: integer('invited_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  acceptedAt: integer('accepted_at', { mode: 'timestamp' }),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('channel_shares_channel_idx').on(table.channelId),
  index('channel_shares_user_idx').on(table.userId),
  index('channel_shares_email_idx').on(table.email),
  uniqueIndex('channel_shares_channel_user').on(table.channelId, table.userId),
  index('channel_shares_folder_share_idx').on(table.folderShareId),
])

// Shareable invite links
export const channelInviteLinks = sqliteTable('channel_invite_links', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  channelId: text('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  defaultRole: text('default_role').$type<'editor' | 'viewer'>().default('viewer'),
  requiresApproval: integer('requires_approval', { mode: 'boolean' }).default(false),

  expiresAt: integer('expires_at', { mode: 'timestamp' }),
  maxUses: integer('max_uses'),
  useCount: integer('use_count').default(0),

  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('channel_invite_links_channel_idx').on(table.channelId),
  uniqueIndex('channel_invite_links_token').on(table.token),
])

// Notifications
export const notifications = sqliteTable('notifications', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  data: text('data', { mode: 'json' }).$type<Record<string, unknown>>(),
  isRead: integer('is_read', { mode: 'boolean' }).default(false),
  readAt: integer('read_at', { mode: 'timestamp' }),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('notifications_user_idx').on(table.userId),
  index('notifications_user_read_idx').on(table.userId, table.isRead),
  index('notifications_user_created_idx').on(table.userId, table.createdAt),
])

// Notification preferences
export const notificationPreferences = sqliteTable('notification_preferences', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  disabledTypes: text('disabled_types', { mode: 'json' }).$type<string[]>().default([]),
  browserNotificationsEnabled: integer('browser_notifications_enabled', { mode: 'boolean' }).default(false),
  emailNotificationsEnabled: integer('email_notifications_enabled', { mode: 'boolean' }).default(true),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  uniqueIndex('notification_preferences_user_idx').on(table.userId),
])

// Instruction run history (for undo functionality)
export const instructionRuns = sqliteTable('instruction_runs', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  channelId: text('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),
  instructionId: text('instruction_id').notNull().references(() => instructionCards.id, { onDelete: 'cascade' }),
  instructionTitle: text('instruction_title').notNull(),

  changes: text('changes', { mode: 'json' }).$type<CardChangeJson[]>().notNull(),
  undone: integer('undone', { mode: 'boolean' }).default(false),

  timestamp: integer('timestamp', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('instruction_runs_channel_idx').on(table.channelId),
  index('instruction_runs_instruction_idx').on(table.instructionId),
])

// Rejected shroom output. Feeds back into that shroom's future prompts so it learns
// what not to generate — see buildRejectionContext in lib/ai/feedbackAnalyzer.ts.
export const cardRejections = sqliteTable('card_rejections', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  channelId: text('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),
  instructionCardId: text('instruction_card_id'),  // no FK — the shroom may be deleted
  cardId: text('card_id'),                         // the (now deleted) card's id
  cardTitle: text('card_title').notNull(),
  reason: text('reason'),                          // RejectionReason
  feedback: text('feedback'),
  createdBy: text('created_by'),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('card_rejections_instruction_idx').on(table.instructionCardId, table.createdAt),
  index('card_rejections_channel_idx').on(table.channelId, table.createdAt),
])

// Channel chat threads (server-stored conversations with Kan at channel level)
export const channelChatThreads = sqliteTable('channel_chat_threads', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  channelId: text('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').default('New conversation'),
  messages: safeJsonText<ChannelChatMessageJson[]>([])('messages').default([]),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('channel_chat_threads_channel_idx').on(table.channelId),
  index('channel_chat_threads_user_idx').on(table.userId),
  index('channel_chat_threads_channel_user_updated_idx').on(table.channelId, table.userId, table.updatedAt),
])

// Operator chat threads (homepage conversations with Kan)
export const operatorChatThreads = sqliteTable('operator_chat_threads', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').default('New conversation'),
  messages: safeJsonText<ChannelChatMessageJson[]>([])('messages').default([]),
  // 'voice' for saved voice sessions; null for typed chat. Older voice threads are
  // recognized by their "🎙 " title prefix.
  kind: text('kind'),
  // The title was written by Kan from the conversation, not its first line — so later
  // saves of the same thread must not overwrite it.
  titleGenerated: integer('title_generated', { mode: 'boolean' }).default(false),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('operator_chat_threads_user_idx').on(table.userId),
  index('operator_chat_threads_user_updated_idx').on(table.userId, table.updatedAt),
])

// Email templates (AI-built, saveable)
export const emailTemplates = sqliteTable('email_templates', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  subject: text('subject').notNull(),
  previewText: text('preview_text'),
  body: text('body', { mode: 'json' }).$type<EmailNodeJson[]>(),
  status: text('status').$type<'draft' | 'active'>().default('draft'),
  conversationHistory: text('conversation_history', { mode: 'json' }).$type<EmailBuilderMessageJson[]>(),
  systemSlug: text('system_slug'),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('email_templates_user_idx').on(table.userId),
  uniqueIndex('email_templates_slug_idx').on(table.slug),
])

// Channel digest subscriptions (per-user, per-channel opt-in)
export const channelDigestSubscriptions = sqliteTable('channel_digest_subscriptions', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  channelId: text('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),
  frequency: text('frequency').$type<'daily' | 'weekly' | 'monthly'>().notNull().default('weekly'),
  muted: integer('muted', { mode: 'boolean' }).default(false),
  lastSentAt: integer('last_sent_at', { mode: 'timestamp' }),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  uniqueIndex('channel_digest_subs_user_channel').on(table.userId, table.channelId),
  index('channel_digest_subs_user_idx').on(table.userId),
])

// Channel activity log (events that feed digests)
export const channelActivityLog = sqliteTable('channel_activity_log', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  channelId: text('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  action: text('action').$type<'card_created' | 'card_moved' | 'card_deleted' | 'card_updated' | 'task_created' | 'task_completed'>().notNull(),
  entityType: text('entity_type').$type<'card' | 'task'>().notNull(),
  entityId: text('entity_id').notNull(),
  metadata: text('metadata', { mode: 'json' }).$type<Record<string, unknown>>(),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('channel_activity_log_channel_created_idx').on(table.channelId, table.createdAt),
])

// Digest send log (idempotency + debugging)
export const digestSendLog = sqliteTable('digest_send_log', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  channelId: text('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),
  frequency: text('frequency').$type<'daily' | 'weekly' | 'monthly'>().notNull(),
  periodStart: integer('period_start', { mode: 'timestamp' }).notNull(),
  periodEnd: integer('period_end', { mode: 'timestamp' }).notNull(),
  activityCount: integer('activity_count').notNull(),
  sentAt: integer('sent_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
})

// ===== JSON TYPE DEFINITIONS =====
// These match the types in lib/types.ts but are for JSON storage

interface PropertyDefinitionJson {
  id: string
  key: string
  label: string
  displayType: 'chip' | 'field'
  allowedValues?: string[]
  color?: string
}

interface TagDefinitionJson {
  id: string
  name: string
  color: string
}

interface ChannelQuestionJson {
  id: string
  question: string
  context: string
  status: 'pending' | 'answered' | 'dismissed'
  answer?: string
  suggestedAnswers?: string[]
  createdAt: string
  answeredAt?: string
}

interface InstructionRevisionJson {
  id: string
  instructions: string
  source: 'user' | 'ai-suggested' | 'ai-auto'
  appliedAt: string
}

interface TaskNoteJson {
  id: string
  content: string
  authorId?: string
  authorName?: string
  authorImage?: string
  createdAt: string
  editedAt?: string
}

interface CardMessageJson {
  id: string
  type: 'note' | 'question' | 'ai_response'
  content: string
  imageUrls?: string[]
  /** Whiteboard sketches attached to this message. Rendered inline; the uploaded
   *  PNG is what the model actually looks at. */
  whiteboards?: { id: string; snapshot: string; snapshotImageUrl?: string }[]
  authorId?: string
  createdAt: string
  replyToMessageId?: string
  reactions?: { emoji: string; userId: string; userName?: string }[]
  shroomRunId?: string
  shroomRan?: boolean
}

/** Token spend on a single playground generation. */
interface PlaygroundUsageJson {
  modelId: string
  inputTokens: number
  outputTokens: number
  costUsd: number
  /** 'patch' when only the changed lines were regenerated. */
  strategy?: 'patch' | 'rewrite'
  patchOutcome?: 'applied' | 'declined' | 'rejected'
}

/** A record a running playground app persisted via window.kanthinkSave. */
interface SavedRecordJson {
  slug: string
  data: unknown
  label?: string
  createdAt: number
}

interface CardPropertyJson {
  key: string
  value: string
  displayType: 'chip' | 'field'
  color?: string
}

type InstructionTargetJson =
  | { type: 'column'; columnId: string }
  | { type: 'columns'; columnIds: string[] }
  | { type: 'board' }

type ContextColumnSelectionJson =
  | { type: 'all' }
  | { type: 'columns'; columnIds: string[] }

interface AutomaticSafeguardsJson {
  cooldownMinutes: number
  dailyCap: number
  preventLoops: boolean
}

interface ExecutionRecordJson {
  timestamp: string
  triggeredBy: 'scheduled' | 'event' | 'threshold' | 'manual'
  success: boolean
  cardsAffected: number
  /** Present when the run was declined (daily cap, loop prevention) rather than attempted. */
  skippedReason?: string
}

type AutomaticTriggerJson =
  | { type: 'scheduled'; interval: string; specificTime?: string; dayOfWeek?: number }
  | { type: 'event'; eventType: string; columnId: string }
  | { type: 'threshold'; columnId: string; operator: string; threshold: number }

interface CardChangeJson {
  cardId: string
  type: 'task_added' | 'property_set' | 'title_changed' | 'message_added' | 'tag_added'
  taskId?: string
  previousTitle?: string
  propertyKey?: string
  previousValue?: string
  messageId?: string
  tagName?: string
}

interface ChannelChatMessageJson {
  id: string
  type: 'question' | 'ai_response'
  content: string
  imageUrls?: string[]
  authorId?: string
  authorName?: string
  authorImage?: string
  createdAt: string
  replyToMessageId?: string
  proposedActions?: unknown[]
}

interface ShroomChatMessageJson {
  role: 'user' | 'assistant'
  content: string
  timestamp: string
}

interface ShroomEmailConfigJson {
  enabled: boolean
  brief: string
  subjectHint?: string
  skipWhenNothingHappened?: boolean
}

interface ShroomWebAccessJson {
  mode: 'auto' | 'always' | 'off'
  focus?: string
}

interface ShroomCapabilitiesJson {
  tasks: boolean
  tags: boolean
  properties: boolean
  assignment: boolean
}

interface ShroomInputRequirementsJson {
  minCards: number
  reason?: string
}

interface EmailBuilderMessageJson {
  role: 'user' | 'assistant'
  content: string
  rawContent?: string
}

// Re-export-friendly type for EmailNode JSON (matches dynamicRenderer's EmailNode)
export type EmailNodeJson = string | EmailElementJson | EmailNodeJson[]
interface EmailElementJson {
  type: string
  props?: Record<string, unknown>
  children?: EmailNodeJson
}

// ===== TYPE EXPORTS =====
export type User = typeof users.$inferSelect
export type NewUser = typeof users.$inferInsert
export type UsageRecord = typeof usageRecords.$inferSelect

export type DbChannel = typeof channels.$inferSelect
export type NewDbChannel = typeof channels.$inferInsert
export type DbColumn = typeof columns.$inferSelect
export type NewDbColumn = typeof columns.$inferInsert
export type DbCard = typeof cards.$inferSelect
export type NewDbCard = typeof cards.$inferInsert
export type DbTask = typeof tasks.$inferSelect
export type NewDbTask = typeof tasks.$inferInsert
export type DbInstructionCard = typeof instructionCards.$inferSelect
export type NewDbInstructionCard = typeof instructionCards.$inferInsert
export type DbFolder = typeof folders.$inferSelect
export type NewDbFolder = typeof folders.$inferInsert
export type DbUserChannelOrg = typeof userChannelOrg.$inferSelect
export type NewDbUserChannelOrg = typeof userChannelOrg.$inferInsert
export type DbFolderShare = typeof folderShares.$inferSelect
export type NewDbFolderShare = typeof folderShares.$inferInsert
export type DbChannelShare = typeof channelShares.$inferSelect
export type NewDbChannelShare = typeof channelShares.$inferInsert
export type DbChannelInviteLink = typeof channelInviteLinks.$inferSelect
export type NewDbChannelInviteLink = typeof channelInviteLinks.$inferInsert
export type DbInstructionRun = typeof instructionRuns.$inferSelect
export type NewDbInstructionRun = typeof instructionRuns.$inferInsert
export type DbNotification = typeof notifications.$inferSelect
export type NewDbNotification = typeof notifications.$inferInsert
export type DbNotificationPreferences = typeof notificationPreferences.$inferSelect
export type NewDbNotificationPreferences = typeof notificationPreferences.$inferInsert
export type DbChannelChatThread = typeof channelChatThreads.$inferSelect
export type NewDbChannelChatThread = typeof channelChatThreads.$inferInsert
export type DbEmailTemplate = typeof emailTemplates.$inferSelect
export type NewDbEmailTemplate = typeof emailTemplates.$inferInsert
export type DbChannelDigestSubscription = typeof channelDigestSubscriptions.$inferSelect
export type NewDbChannelDigestSubscription = typeof channelDigestSubscriptions.$inferInsert
export type DbChannelActivityLog = typeof channelActivityLog.$inferSelect
export type NewDbChannelActivityLog = typeof channelActivityLog.$inferInsert
export type DbDigestSendLog = typeof digestSendLog.$inferSelect
export type NewDbDigestSendLog = typeof digestSendLog.$inferInsert

// Published content pages (from Channel Actions)
export const contentPages = sqliteTable('content_pages', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  channelId: text('channel_id').references(() => channels.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  title: text('title'),
  description: text('description'),
  channelName: text('channel_name'),
  type: text('type').$type<'newsletter' | 'course' | 'blog'>(),
  htmlContent: text('html_content'),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('content_pages_token_idx').on(table.token),
  index('content_pages_channel_idx').on(table.channelId),
])

export type DbContentPage = typeof contentPages.$inferSelect
export type NewDbContentPage = typeof contentPages.$inferInsert

// ===== /record — screen + webcam demo recordings =====

// A loading-mask covers a time range of the video in the player (non-destructive edit).
export interface RecordingMaskJson {
  id: string
  start: number          // seconds
  end: number            // seconds
  style: 'cover' | 'blur'
  label?: string         // text shown on a 'cover' mask
}

// editSpec is applied at playback time by the watch player — fully reversible.
export interface RecordingEditSpecJson {
  trimStart: number       // seconds; 0 = from beginning
  trimEnd: number | null  // seconds; null = to end
  masks: RecordingMaskJson[]
}

export const recordings = sqliteTable('recordings', {
  id: text('id').primaryKey(),                 // nanoid, used in the share URL
  ownerId: text('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull().default('Untitled recording'),

  // Cloudinary video asset
  cloudinaryPublicId: text('cloudinary_public_id').notNull(),
  cloudinaryUrl: text('cloudinary_url').notNull(),

  durationMs: integer('duration_ms').notNull().default(0),
  width: integer('width').notNull().default(0),
  height: integer('height').notNull().default(0),
  aspectRatio: text('aspect_ratio').default('16:9'),  // label: '16:9' | '9:16' | '1:1' | '4:3'

  // Thumbnail: if thumbUrl is set (AI-generated / custom image) it wins; otherwise
  // the gallery derives a video frame from Cloudinary at thumbTime seconds (0 = first frame).
  thumbUrl: text('thumb_url'),
  thumbTime: integer('thumb_time').notNull().default(0),

  editSpec: safeJsonText<RecordingEditSpecJson>({ trimStart: 0, trimEnd: null, masks: [] })('edit_spec')
    .default({ trimStart: 0, trimEnd: null, masks: [] }),

  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('recordings_owner_idx').on(table.ownerId),
])

export type DbRecording = typeof recordings.$inferSelect
export type NewDbRecording = typeof recordings.$inferInsert

// One row per view of a shared recording. A table rather than a counter column
// so "when did the views happen" stays answerable — the question that actually
// matters after sending a link is whether anyone watched it *today*, which a
// running total can't answer.
//
// Owner views are recorded but flagged, not dropped: watching your own video is
// real traffic worth seeing, it just shouldn't inflate the number you quote to
// anyone else. Counts shown in the UI exclude them.
export const recordingViews = sqliteTable('recording_views', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  recordingId: text('recording_id').notNull().references(() => recordings.id, { onDelete: 'cascade' }),
  isOwner: integer('is_owner', { mode: 'boolean' }).notNull().default(false),
  // Host only ("mail.google.com"), never the full URL — enough to tell a Slack
  // click from an email click without collecting anyone's browsing history.
  referrerHost: text('referrer_host'),
  viewedAt: integer('viewed_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('recording_views_recording_idx').on(table.recordingId),
])

export type DbRecordingView = typeof recordingViews.$inferSelect

// ===== /catlife — Whisker Wilds kid accounts + cloud saves =====
// Standalone from Kanthink users: kids sign in with a simple username +
// password (parent email kept for recovery). One row per kid, save JSON inline.

export const catlifePlayers = sqliteTable('catlife_players', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  username: text('username').notNull().unique(),      // stored lowercase
  passwordHash: text('password_hash').notNull(),      // scrypt salt:hash (hex)
  parentEmail: text('parent_email'),
  token: text('token'),                               // bearer token for the tablet
  saveData: text('save_data'),                        // full SaveData JSON
  saveUpdatedAt: integer('save_updated_at'),          // epoch seconds
  createdAt: integer('created_at'),                   // epoch seconds
}, (table) => [
  index('catlife_players_token_idx').on(table.token),
])

export type DbCatlifePlayer = typeof catlifePlayers.$inferSelect

// ===== /mow — Clean Cut leaderboard =====
export const mowScores = sqliteTable('mow_scores', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text('name').notNull(),
  day: text('day').notNull(),                         // YYYY-MM-DD (daily) or 'free'
  mode: text('mode').notNull(),                       // 'daily' | 'free'
  money: integer('money').notNull(),
  jobs: integer('jobs').notNull(),
  style: integer('style').default(0),
  quality: integer('quality').default(0),             // average success %, 0..100
  createdAt: integer('created_at'),                   // epoch seconds
}, (table) => [
  index('mow_scores_day_idx').on(table.mode, table.day, table.money),
])

// ===== /print — print studio =====
// A design is a print product (its size, bleed, safe area, pages and optional die-cut
// guide, snapshotted so editing a preset never reshapes existing work) plus the pages
// generated for it. Pages carry their own version history, so the JSON is the record.
export const printDesigns = sqliteTable('print_designs', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  spec: text('spec').notNull(),                       // JSON PrintSpec
  brandId: text('brand_id'),
  brief: text('brief'),                               // JSON PrintBrief
  pages: text('pages'),                               // JSON PrintPage[]
  renders: integer('renders').default(0),
  spendCents: integer('spend_cents').default(0),      // model spend, from usage reports
  chat: text('chat'),                                 // JSON ChatMessage[], the chat way of designing
  jobId: text('job_id'),                              // set when the design is an order job's artwork
  createdAt: integer('created_at'),                   // epoch seconds
  updatedAt: integer('updated_at'),
}, (table) => [
  index('print_designs_user_idx').on(table.userId, table.updatedAt),
])

// A reusable brand kit: logo, colors, business details, photos and inspiration.
export const printBrands = sqliteTable('print_brands', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  data: text('data'),                                 // JSON BrandKit
  createdAt: integer('created_at'),
  updatedAt: integer('updated_at'),
}, (table) => [
  index('print_brands_user_idx').on(table.userId),
])

// A named custom canvas size someone saved. Catalog products will land here too.
export const printPresets = sqliteTable('print_presets', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  spec: text('spec').notNull(),                       // JSON PrintSpec
  createdAt: integer('created_at'),
}, (table) => [
  index('print_presets_user_idx').on(table.userId),
])

// ===== /print orders — shared proof pages between a printer and their customer =====
// An order holds one or more jobs; each job is one printed item with its own artwork,
// its own print_designs row (so every studio tool works on it) and its own public link.
// Orders arrive from the studio, the API or MCP. Everything is owned by the printer's
// account (user_id); customers reach a job only through its unguessable token.
export const printOrders = sqliteTable('print_orders', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  externalId: text('external_id'),                    // the sending system's id; makes creates idempotent
  ref: text('ref'),                                   // order number shown to people
  source: text('source'),                             // studio | api | mcp
  token: text('token').notNull(),                     // public order link
  customer: text('customer'),                         // JSON { name, email, phone, company }
  metadata: text('metadata'),                         // JSON, anything the sender wants back
  offer: text('offer'),                               // JSON { title, body, url } optional upsell slot
  lockAt: integer('lock_at'),                         // epoch seconds: changes close
  createdAt: integer('created_at'),
  updatedAt: integer('updated_at'),
}, (table) => [
  index('print_orders_user_idx').on(table.userId, table.createdAt),
  uniqueIndex('print_orders_token_idx').on(table.token),
])

export const printJobs = sqliteTable('print_jobs', {
  id: text('id').primaryKey(),
  orderId: text('order_id').notNull().references(() => printOrders.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  designId: text('design_id').notNull(),
  externalId: text('external_id'),
  position: integer('position').default(0),
  name: text('name').notNull(),
  quantity: integer('quantity'),
  product: text('product'),                           // JSON: the sender's product facts (sku, stock, finish…)
  artwork: text('artwork'),                           // JSON ArtworkFile[]: what was sent, and where it came from
  token: text('token').notNull(),                     // public job link
  status: text('status').notNull(),                   // see lib/print/orders/status.ts
  proof: text('proof'),                               // JSON JobProof: the version per page the customer sees
  approvedAt: integer('approved_at'),
  approvedBy: text('approved_by'),
  lockAt: integer('lock_at'),                         // overrides the order's when set
  createdAt: integer('created_at'),
  updatedAt: integer('updated_at'),
}, (table) => [
  index('print_jobs_order_idx').on(table.orderId, table.position),
  uniqueIndex('print_jobs_token_idx').on(table.token),
])

// What happened to a job, in order: the shared timeline and the webhook feed.
export const printJobEvents = sqliteTable('print_job_events', {
  id: text('id').primaryKey(),
  jobId: text('job_id').notNull().references(() => printJobs.id, { onDelete: 'cascade' }),
  orderId: text('order_id').notNull(),
  userId: text('user_id').notNull(),
  actor: text('actor').notNull(),                     // printer | customer | api | system
  type: text('type').notNull(),
  message: text('message'),
  data: text('data'),                                 // JSON
  createdAt: integer('created_at'),
}, (table) => [
  index('print_job_events_job_idx').on(table.jobId, table.createdAt),
])

// Keys for the print API and MCP. Only the SHA-256 is stored; the key is shown once.
export const printApiKeys = sqliteTable('print_api_keys', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  keyHash: text('key_hash').notNull(),
  prefix: text('prefix').notNull(),                   // first characters, to tell keys apart
  label: text('label'),
  createdAt: integer('created_at'),
  lastUsedAt: integer('last_used_at'),
  revokedAt: integer('revoked_at'),
}, (table) => [
  uniqueIndex('print_api_keys_hash_idx').on(table.keyHash),
])

// A printer's settings for orders: how their proof pages look, where events are sent,
// and how long customers have to approve by default.
export const printPartners = sqliteTable('print_partners', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  brand: text('brand'),                               // JSON { name, logoUrl, color, email, phone, website }
  webhookUrl: text('webhook_url'),
  webhookSecret: text('webhook_secret'),
  approvalHours: integer('approval_hours'),
  // Set by an admin only: this account's print work isn't counted against, or held
  // back by, the monthly AI allowance. Never writable through the API.
  unmetered: integer('unmetered').default(0),
  createdAt: integer('created_at'),
  updatedAt: integer('updated_at'),
})

// ---- Kanwatch -----------------------------------------------------------------
// Browser activity, reduced by extensions/kanwatch/privacy.js before it is stored:
// sensitive sites keep timing only, and every text field is scrubbed. Raw visits
// expire after 30 days; episodes (the judged summaries) are what the day view reads.

// A revocable key for the extension. Only the SHA-256 of the token is stored.
export const kanwatchTokens = sqliteTable('kanwatch_tokens', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  label: text('label'),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  lastUsedAt: integer('last_used_at', { mode: 'timestamp' }),
  // The extension version behind the last upload. Chrome keeps running an unpacked
  // extension's old background code until it is reloaded, so this is how the page
  // knows to say "reload it". Null means a version from before it reported one.
  extensionVersion: text('extension_version'),
  revokedAt: integer('revoked_at', { mode: 'timestamp' }),
}, (table) => [
  uniqueIndex('kanwatch_tokens_hash_idx').on(table.tokenHash),
])

// One stretch of time on one page. The id comes from the extension, so a retried
// upload is a no-op rather than a duplicate.
export const kanwatchVisits = sqliteTable('kanwatch_visits', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  episodeId: text('episode_id'),
  startedAt: integer('started_at', { mode: 'timestamp' }).notNull(),
  endedAt: integer('ended_at', { mode: 'timestamp' }).notNull(),
  activeSeconds: integer('active_seconds').notNull().default(0),
  isPrivate: integer('is_private', { mode: 'boolean' }).notNull().default(false),
  // Playing alongside — sound from a tab that wasn't the page you were on. Context,
  // never attention: it belongs to no episode and adds no active time.
  isBackground: integer('is_background', { mode: 'boolean' }).default(false),
  domain: text('domain'),
  path: text('path'),
  title: text('title'),
  heading: text('heading'),
  description: text('description'),
  searchQuery: text('search_query'),
  // Engagement, as counts only — never what was typed.
  keystrokes: integer('keystrokes').default(0),
  clicks: integer('clicks').default(0),
  scrollDepth: integer('scroll_depth').default(0),     // furthest point reached, 0–100
  mediaSeconds: integer('media_seconds').default(0),   // audio/video playing while active
  // Jev's read of this page on its own: 'priority' (today's), 'work' (other work),
  // 'not_work', or 'unclear'. Null until read. What focus and drift are counted from.
  focus: text('focus').$type<'priority' | 'work' | 'not_work' | 'unclear'>(),
  // Set when you answered a moment about this page: 'confirmed' (Kan was right) or
  // 'corrected' (focus now holds your answer). Jev never overwrites either.
  focusVerdict: text('focus_verdict').$type<'confirmed' | 'corrected'>(),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('kanwatch_visits_user_time_idx').on(table.userId, table.startedAt),
  index('kanwatch_visits_episode_idx').on(table.episodeId),
])

// Consecutive visits grouped into one stretch of work, and what Jev made of it.
export const kanwatchEpisodes = sqliteTable('kanwatch_episodes', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  startedAt: integer('started_at', { mode: 'timestamp' }).notNull(),
  endedAt: integer('ended_at', { mode: 'timestamp' }).notNull(),
  activeSeconds: integer('active_seconds').notNull().default(0),
  privateSeconds: integer('private_seconds').notNull().default(0),
  tzOffsetMinutes: integer('tz_offset_minutes'),
  status: text('status').$type<'open' | 'closed' | 'judged'>().notNull().default('open'),
  // Jev's read. guess_kind: 'channel' | 'card' | 'new_work' | 'not_work' | 'unclear' | 'private'
  guessKind: text('guess_kind'),
  guessChannelId: text('guess_channel_id'),
  guessCardId: text('guess_card_id'),
  guessProbability: integer('guess_probability'),     // 0–100
  activityMode: text('activity_mode'),                // building, researching, learning, …
  focusScore: integer('focus_score'),                 // 0–100 against the day's intention
  worthCardProbability: integer('worth_card_probability'),
  jevModel: text('jev_model'),
  judgedAt: integer('judged_at', { mode: 'timestamp' }),
  guessLabel: text('guess_label'),                    // guess_kind 'area': one of the user's own named areas
  verdictMode: text('verdict_mode'),                  // what the user said they were doing (overrides activity_mode)
  boardSig: text('board_sig'),                        // fingerprint of the channels/folders it was read against
  domains: text('domains'),                           // JSON string[] of sites, for per-site learning
  basis: text('basis'),                               // JSON: what the read drew on (notes, past answers)
  // What the user said it actually was — the training signal.
  verdict: text('verdict').$type<'confirmed' | 'corrected' | 'not_work'>(),
  verdictChannelId: text('verdict_channel_id'),
  verdictCardId: text('verdict_card_id'),
  label: text('label'),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('kanwatch_episodes_user_time_idx').on(table.userId, table.startedAt),
  index('kanwatch_episodes_status_idx').on(table.userId, table.status),
])

// Your answers to Kanwatch moments — "Yep" or "Not accurate" on a celebration or a
// drift nudge. How often Kan's read was right is counted from these.
export const kanwatchMoments = sqliteTable('kanwatch_moments', {
  id: text('id').primaryKey(),                        // `${userId}:${moment key}`
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'start' | 'milestone' | 'drift'>().notNull(),
  verdict: text('verdict').$type<'right' | 'wrong'>().notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
})

// What a given day was meant to be about. Keyed by the user's local date.
export const kanwatchDays = sqliteTable('kanwatch_days', {
  id: text('id').primaryKey(),                        // `${userId}:${YYYY-MM-DD}`
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date: text('date').notNull(),
  intention: text('intention'),
  // Kan's written read on the day (JSON DayStory), and the day it was written from.
  story: text('story'),
  storySig: text('story_sig'),
  storyAt: integer('story_at', { mode: 'timestamp' }),
  // The day as a board to process on the Kanwatch Freeway (JSON DayBoard).
  board: text('board'),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
})

// The user's own read on a site: what it is for them, and whether they want more
// or less of it. Fed back into judging, and the basis for focus tips.
export const kanwatchSites = sqliteTable('kanwatch_sites', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  domain: text('domain').notNull(),
  want: text('want').$type<'more' | 'right' | 'less'>(),
  purpose: text('purpose'),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  uniqueIndex('kanwatch_sites_user_domain_idx').on(table.userId, table.domain),
])

// A public page you spent real time reading, and what Kan made of it. Only pages that
// pass readablePageKind() in extensions/kanwatch/privacy.js ever get a row: posts,
// articles, videos, discussions, docs — never feeds, inboxes, or your own tools.
export const kanwatchReads = sqliteTable('kanwatch_reads', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),                         // public link back, no query string
  domain: text('domain'),
  title: text('title'),
  kind: text('kind'),                                 // post | video | discussion | article | docs
  text: text('text'),                                 // scrubbed page text, capped; expires with visits
  seconds: integer('seconds').notNull().default(0),   // total time spent reading, across visits
  manual: integer('manual', { mode: 'boolean' }).default(false), // you pressed "Kan, read this page"
  status: text('status').$type<'pending' | 'judged' | 'failed'>().notNull().default('pending'),
  // Jev's read (0–100)
  category: text('category'),
  aboutWork: integer('about_work'),
  worth: integer('worth'),
  kanthinkFit: integer('kanthink_fit'),
  appIdea: integer('app_idea'),
  // The LLM's, only for pages Jev thought were worth it
  tldr: text('tldr'),
  why: text('why'),
  nudgeKind: text('nudge_kind'),                      // kanthink | app | revisit | reflect
  nudge: text('nudge'),
  // What you did with it
  verdict: text('verdict').$type<'saved' | 'dismissed'>(),
  reflection: text('reflection'),
  cardId: text('card_id'),
  // App ideas: which existing app it would extend (if any), the app built from it,
  // and when Kan nudged you about it (capped per day).
  relatedAppId: text('related_app_id'),
  relatedAppFit: integer('related_app_fit'),
  appId: text('app_id'),
  notifiedAt: integer('notified_at', { mode: 'timestamp' }),
  jevModel: text('jev_model'),
  firstSeenAt: integer('first_seen_at', { mode: 'timestamp' }),
  lastSeenAt: integer('last_seen_at', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  uniqueIndex('kanwatch_reads_user_url_idx').on(table.userId, table.url),
  index('kanwatch_reads_user_seen_idx').on(table.userId, table.lastSeenAt),
])

/**
 * The Studio: one per person. Which channel is theirs, which of its columns mean
 * which stage, and the few preferences the crew needs.
 *
 * Columns are held by id rather than by name, so renaming "Sparks" to "Ideas" on the
 * board changes nothing about how the crew finds it.
 */
export const studioSettings = sqliteTable('studio_settings', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  channelId: text('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),
  sparksColumnId: text('sparks_column_id').notNull(),
  testingColumnId: text('testing_column_id').notNull(),
  buildingColumnId: text('building_column_id').notNull(),
  readyColumnId: text('ready_column_id').notNull(),
  liveColumnId: text('live_column_id').notNull(),
  droppedColumnId: text('dropped_column_id').notNull(),
  scoutShroomId: text('scout_shroom_id'),
  /** Email the morning spark as well as leaving it on Home. */
  sparkEmail: integer('spark_email', { mode: 'boolean' }).default(true),
  /** 'ask' — follow-up emails wait as drafts. 'auto' — they send, and you're told. */
  followUpMode: text('follow_up_mode').$type<'ask' | 'auto'>().default('ask'),
  /** Sparks already raised with you, so the same one never opens Home twice. */
  handledSparkIds: safeJsonText<string[]>([])('handled_spark_ids').default([]),
  lastSparkEmailAt: integer('last_spark_email_at', { mode: 'timestamp' }),
  /** When the Studio morning last ran (scout checked, sparks audited, email sent). Once a day, at the owner's 7 AM. */
  lastMorningAt: integer('last_morning_at', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
})

/**
 * Every email to a person who uses one of your apps, from draft to opened.
 *
 * Drafts live here too: a draft is an email that has not been allowed out yet, and
 * keeping it in the same row means approving it is a status change rather than a
 * copy. Delivery events come back from Resend's webhook, matched on the email id
 * the send returned.
 */
export const appEmails = sqliteTable('app_emails', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  appId: text('app_id').notNull().references(() => playgroundApps.id, { onDelete: 'cascade' }),
  appUserId: text('app_user_id').notNull().references(() => appUsers.id, { onDelete: 'cascade' }),
  ownerId: text('owner_id').notNull(),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  /** 'draft' waits for you; 'sent' went out; 'dropped' you said no; 'failed' the send broke. */
  status: text('status').$type<'draft' | 'sent' | 'dropped' | 'failed'>().notNull().default('draft'),
  /** Who wrote it: you, Kan in the private side conversation, or the follow-up crew. */
  source: text('source').$type<'you' | 'kan' | 'crew'>().notNull().default('you'),
  /** For crew drafts: which rule produced it, so the same one is never drafted twice. */
  kind: text('kind'),
  /** For crew drafts: why, in a sentence, shown beside the draft. */
  reason: text('reason'),
  /** The provider's email id (Resend). The column keeps its Customer.IO-era name. */
  deliveryId: text('cio_delivery_id'),
  sentAt: integer('sent_at', { mode: 'timestamp' }),
  deliveredAt: integer('delivered_at', { mode: 'timestamp' }),
  openedAt: integer('opened_at', { mode: 'timestamp' }),
  clickedAt: integer('clicked_at', { mode: 'timestamp' }),
  bouncedAt: integer('bounced_at', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('app_emails_user_idx').on(table.appUserId, table.createdAt),
  index('app_emails_owner_status_idx').on(table.ownerId, table.status),
  index('app_emails_delivery_idx').on(table.deliveryId),
])

/**
 * The private side conversation about one person: you and Kan, never them.
 *
 * Kept in its own table, not in app_messages, on purpose. app_messages is the
 * customer's thread and is read by the app they use; nothing written here can reach
 * it by accident, because nothing that serves a customer ever queries this table.
 */
export const personNotes = sqliteTable('person_notes', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  appUserId: text('app_user_id').notNull().references(() => appUsers.id, { onDelete: 'cascade' }),
  ownerId: text('owner_id').notNull(),
  role: text('role').$type<'you' | 'kan'>().notNull(),
  content: text('content').notNull(),
  /** A draft Kan wrote in this turn, shown as a preview with Send. */
  emailId: text('email_id'),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('person_notes_user_idx').on(table.appUserId, table.createdAt),
])

/**
 * A channel that runs itself. The bot acts as the channel's owner, on a schedule,
 * with everything the channel can do (research, build, deploy, price, talk to the
 * people using its apps), and keeps notes to itself between runs.
 *
 * Every run is logged in bot_runs; there's no approval step, by the owner's choice,
 * so the log and the daily budget are the guardrails.
 */
export const channelBots = sqliteTable('channel_bots', {
  channelId: text('channel_id').primaryKey().references(() => channels.id, { onDelete: 'cascade' }),
  ownerId: text('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  enabled: integer('enabled', { mode: 'boolean' }).default(false),
  /** Hours between scheduled runs. */
  everyHours: integer('every_hours').default(24),
  /** What the bot may spend on its own thinking per day, in cents. */
  dailyBudgetCents: integer('daily_budget_cents').default(200),
  /** The bot's notes to itself: what it's working on and what to do next run. */
  memory: text('memory'),
  /**
   * How much of Kan's attention this area gets, set by the attention loop from what
   * the owner keeps feeding it. Null until Kan has judged it. Muted areas don't run
   * or come up; they wake when input about them returns.
   */
  attention: text('attention').$type<'active' | 'quiet' | 'muted'>(),
  /** Kan's one-line reason for the attention level, in words it would say to the owner. */
  attentionWhy: text('attention_why'),
  attentionAt: integer('attention_at', { mode: 'timestamp' }),
  /** Kan started this area itself, from patterns in the owner's input. */
  startedByKan: integer('started_by_kan', { mode: 'boolean' }).default(false),
  /** What the bot is called in the city, picked to suit its channel. Null until Kan names it. */
  name: text('name'),
  /** The voice it speaks in, one of the TTS voices (lib/kan/city/residents). */
  voice: text('voice'),
  /** A line about who it is, so it sounds like itself in every chat. */
  personality: text('personality'),
  /** The card whose thread holds the conversation you're having with it now. */
  chatCardId: text('chat_card_id'),
  /** How its plot looks when the owner asked for something else: JSON, read through lib/kan/city/style. */
  plotStyle: text('plot_style'),
  /** Where the owner moved its plot: "cx,cz" in the layout's own (unshifted) cells. Null lets the layout place it. */
  plotPin: text('plot_pin'),
  /** How the inside of its building is laid out when the owner asked for something else: JSON, read through lib/kan/city/interior. */
  interiorStyle: text('interior_style'),
  lastRunAt: integer('last_run_at', { mode: 'timestamp' }),
  nextRunAt: integer('next_run_at', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
})

export interface BotStepJson {
  id: string
  label: string
  status: 'running' | 'done' | 'error'
  write?: boolean
  href?: string
  detail?: string
}

/** One run of a channel bot: its trace, what it changed, what it spent and what it said. */
export const botRuns = sqliteTable('bot_runs', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  channelId: text('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),
  ownerId: text('owner_id').notNull(),
  trigger: text('trigger').$type<'scheduled' | 'manual' | 'rehearsal' | 'build' | 'chat'>().notNull(),
  status: text('status').$type<'running' | 'done' | 'error' | 'over_budget'>().notNull(),
  steps: safeJsonText<BotStepJson[]>([])('steps').default([]),
  /** The run's report to the owner, in the bot's words. */
  summary: text('summary'),
  /** Things only the owner can do (a missing key, an account to connect). */
  asks: safeJsonText<string[]>([])('asks').default([]),
  /** Everything the run cost: its own thinking plus any app build it started. */
  costMillicents: integer('cost_millicents').default(0),
  /** The part of costMillicents spent on app builds. The rest is thinking. */
  buildMillicents: integer('build_millicents').default(0),
  inputTokens: integer('input_tokens').default(0),
  /** Of inputTokens, the part read back from the prompt cache at a discount. */
  cachedTokens: integer('cached_tokens').default(0),
  outputTokens: integer('output_tokens').default(0),
  /** Work handed to Claude Code, which runs on the owner's Claude plan and isn't priced here. */
  handoffs: integer('handoffs').default(0),
  model: text('model'),
  error: text('error'),
  startedAt: integer('started_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  endedAt: integer('ended_at', { mode: 'timestamp' }),
}, (table) => [
  index('bot_runs_channel_idx').on(table.channelId, table.startedAt),
  index('bot_runs_owner_idx').on(table.ownerId, table.startedAt),
])

/**
 * The owner's ceiling over all their bots together. Each bot's daily budget sits
 * inside it; whichever runs out first stops the run.
 */
export const botSpendLimits = sqliteTable('bot_spend_limits', {
  userId: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  /** All bots together, over the last 24 hours. */
  dailyCapCents: integer('daily_cap_cents').default(500),
  /** All bots together, this calendar month (UTC). */
  monthlyCapCents: integer('monthly_cap_cents').default(5000),
  /** One run, start to finish. */
  perRunCapCents: integer('per_run_cap_cents').default(75),
  /** When the owner was last told a ceiling stopped their bots, so they're told once, not hourly. */
  capNotifiedAt: integer('cap_notified_at', { mode: 'timestamp' }),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
})

/**
 * Something a bot wants to do that waits for the owner: today an app build, with
 * its purpose, model and estimated cost. The owner approves or rejects with a
 * reason, and the bot reads the decision on its next run. Built for any action
 * that should ask first, not just builds.
 */
export const botApprovals = sqliteTable('bot_approvals', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  channelId: text('channel_id').notNull().references(() => channels.id, { onDelete: 'cascade' }),
  ownerId: text('owner_id').notNull(),
  /** The run that asked. */
  runId: text('run_id'),
  /** build_app: spend money on a build. use_app: run an app it already has, on something you shared or said. */
  kind: text('kind').$type<'build_app' | 'use_app'>().notNull(),
  status: text('status').$type<'pending' | 'approved' | 'rejected' | 'done' | 'failed'>().notNull().default('pending'),
  cardId: text('card_id'),
  /** What it is, in a few words. */
  title: text('title').notNull(),
  /** Why the bot wants it. */
  purpose: text('purpose'),
  /** Direction for the builder, beyond the card's thread. */
  brief: text('brief'),
  modelId: text('model_id'),
  likelyMillicents: integer('likely_millicents'),
  maxMillicents: integer('max_millicents'),
  /** What it actually cost, once done. */
  costMillicents: integer('cost_millicents'),
  /** use_app: the app to open, and what to hand it (a topic, a link). */
  appId: text('app_id'),
  input: text('input'),
  /** The owner's reason, when rejected. */
  reason: text('reason'),
  /** What came of it: a build's result, or why it failed. */
  outcome: text('outcome'),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  decidedAt: integer('decided_at', { mode: 'timestamp' }),
}, (table) => [
  index('bot_approvals_owner_idx').on(table.ownerId, table.status),
  index('bot_approvals_channel_idx').on(table.channelId, table.createdAt),
])

export interface AttentionDecisionJson {
  /** What Kan says to the owner about this pass, in conversation. */
  note: string
  areas: {
    /** Null when Kan would start this area. */
    channelId: string | null
    name: string
    attention: 'active' | 'quiet' | 'muted'
    /** Why, in a sentence Kan would say to the owner. */
    why: string
    /** What changes: start, reshape, quiet, mute, wake, or keep. */
    change: 'start' | 'reshape' | 'quiet' | 'mute' | 'wake' | 'keep'
    purpose?: string
    /** The columns it should have, when starting or reshaping. */
    columns?: string[]
    /** Whether its bot should run, and how often. */
    bot?: { on: boolean; everyHours?: number }
  }[]
  /** Input Kan would file into an area, as a card or a note on one. */
  filings: { input: string; area: string; as: 'card' | 'note'; title: string; cardId?: string }[]
  /** Things on their mind Kan doesn't know its part in yet, asked rather than acted on. */
  questions?: { topic: string; ask: string; why: string }[]
  /** Parts of the plan the owner took out, and what they said. */
  setAside?: { name: string; why: string }[]
  /** They passed on the whole plan; it stays on record but stops waiting on them. */
  dismissed?: boolean
}

/**
 * Claude Code sessions open on the owner's computer, as its hooks report them
 * (scripts/claude-presence.mjs): when one starts, works, goes idle and closes. The
 * city reads this to say whether Claude Code is online right now.
 */
export const claudeSessions = sqliteTable('claude_sessions', {
  /** Claude Code's own session id. */
  id: text('id').primaryKey(),
  ownerId: text('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  state: text('state').$type<'working' | 'idle' | 'closed'>().notNull(),
  cwd: text('cwd'),
  startedAt: integer('started_at', { mode: 'timestamp' }),
  lastSeenAt: integer('last_seen_at', { mode: 'timestamp' }),
  endedAt: integer('ended_at', { mode: 'timestamp' }),
  /** Do these cards newer than this have been mentioned to the session. */
  announcedAt: integer('announced_at', { mode: 'timestamp' }),
}, (table) => [
  index('claude_sessions_owner_idx').on(table.ownerId, table.lastSeenAt),
])

/**
 * What the owner has told Kan about a project or topic in their life, and what part
 * Kan plays in it: build it with them (help), know about it and stay curious but
 * never build or run anything for it (aware), or leave it out entirely (hands_off).
 * The attention pass reads these before deciding, and code enforces them.
 */
export const kanTopics = sqliteTable('kan_topics', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  ownerId: text('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** As they'd name it, e.g. "MyPrintSite". */
  name: text('name').notNull(),
  /** Lowercased, trimmed name; one row per topic. */
  key: text('key').notNull(),
  role: text('role').$type<'help' | 'aware' | 'hands_off'>().notNull(),
  /** In their words: what it is, where it lives, what they want from Kan. */
  note: text('note'),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  uniqueIndex('kan_topics_owner_key_idx').on(table.ownerId, table.key),
])

/**
 * Kan's thread with its owner: one ongoing conversation, the same on every device.
 * Most lines are a chat turn; Kan also speaks first, with something it found in what
 * they read or shared ('reach'), or a plan to answer ('plan').
 */
export interface KanMessageData {
  /** What the owner was looking at when they said it. */
  about?: string
  /** Kan's own record of what it did that turn, sent back as context. */
  memo?: string
  steps?: { label: string; write?: boolean; href?: string; error?: boolean }[]
  suggestions?: { label: string; prompt: string }[]
  /** The inputs a reach-out was about (read:…, share:…), so they aren't raised twice. */
  refs?: string[]
  /** Emails Kan drafted that turn, and whether they were sent. */
  emails?: { to: string; subject: string; body: string; style?: string; recipientName?: string; cardTitle?: string; cardId?: string; ctaText?: string; ctaUrl?: string; status?: 'ready' | 'sending' | 'sent' | 'failed' }[]
  /** Images they attached to a message. */
  images?: string[]
  /** A link to open, for a reach-out about one page. */
  links?: { title: string; url: string }[]
  passId?: string
  error?: string
}

export const kanMessages = sqliteTable('kan_messages', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  ownerId: text('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: text('role').$type<'you' | 'kan'>().notNull(),
  kind: text('kind').$type<'chat' | 'reach' | 'plan' | 'work'>().notNull().default('chat'),
  text: text('text').notNull().default(''),
  data: text('data', { mode: 'json' }).$type<KanMessageData>(),
  /** When the owner saw a message Kan sent first. */
  seenAt: integer('seen_at', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('kan_messages_owner_idx').on(table.ownerId, table.createdAt),
])

/**
 * One pass of the attention loop: Kan reading everything new the owner gave it and
 * deciding where it belongs, which areas to start, reshape, quiet or wake. A
 * rehearsal decides and changes nothing, so its judgment can be read first.
 */
export const attentionPasses = sqliteTable('attention_passes', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  ownerId: text('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  mode: text('mode').$type<'rehearsal' | 'live'>().notNull(),
  status: text('status').$type<'running' | 'done' | 'error'>().notNull(),
  /** How many of each input it read, e.g. { chat: 12, shares: 3, kanwatch: 40 }. */
  inputs: text('inputs', { mode: 'json' }).$type<Record<string, number>>(),
  decisions: text('decisions', { mode: 'json' }).$type<AttentionDecisionJson | null>(),
  costMillicents: integer('cost_millicents').default(0),
  model: text('model'),
  error: text('error'),
  /** When the owner (or the daily pass) carried it out, and what was done, line by line. */
  appliedAt: integer('applied_at', { mode: 'timestamp' }),
  appliedLog: text('applied_log', { mode: 'json' }).$type<string[] | null>(),
  startedAt: integer('started_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  endedAt: integer('ended_at', { mode: 'timestamp' }),
}, (table) => [
  index('attention_passes_owner_idx').on(table.ownerId, table.startedAt),
])

/** One piece of evidence a sprout grew from: a share, a page they read, something they said, their own watering. */
export interface SproutClue { text: string; from: 'share' | 'read' | 'browsing' | 'chat' | 'you' | 'kan'; ref?: string; at: number }

/**
 * The Sprout Field, out past the edge of Kan City: ideas that haven't been born yet.
 * Kan plants one when something in their trail could become a bot worth having (an
 * app to make, something for the family, a thing they shared and would love
 * recreated) and grows it as more evidence comes in. They water it, pull it like a
 * weed, or send it to the big city, where it's born as a bot with a home.
 */
export const sprouts = sqliteTable('sprouts', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  ownerId: text('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** What it is, in a few words. */
  title: text('title').notNull(),
  /** What it would become if it grew up: the bot and what it would make. */
  dream: text('dream').notNull().default(''),
  kind: text('kind').$type<'app' | 'family' | 'recreate' | 'learn' | 'other'>().notNull().default('other'),
  /** The bot it would be born as: a mushroom name and one line on who it is. */
  botName: text('bot_name'),
  personality: text('personality'),
  clues: text('clues', { mode: 'json' }).$type<SproutClue[]>(),
  /** 0–100. Ready to go to the city from about 70. */
  growth: integer('growth').notNull().default(10),
  status: text('status').$type<'growing' | 'born' | 'pulled'>().notNull().default('growing'),
  /** Why they pulled it, so Kan stops growing that kind of thing. */
  pulledWhy: text('pulled_why'),
  /** Born: the channel its bot lives in. */
  channelId: text('channel_id'),
  /** When it last grew, for the rain cloud. */
  grewAt: integer('grew_at', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('sprouts_owner_idx').on(table.ownerId, table.status),
])

/**
 * Made for you: things Kan builds on its own from what it sees (Kanwatch, shares,
 * chats) to help the owner learn, earn or have fun, under a weekly budget
 * (lib/kan/madeForYou.ts). Each row is one idea Kan picked and what became of it.
 */
export const madeForYou = sqliteTable('made_for_you', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  ownerId: text('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  kind: text('kind').$type<'learn' | 'money' | 'fun'>().notNull().default('fun'),
  /** Who it's for: "you", "the kids", "the family". */
  forWhom: text('for_whom').notNull().default('you'),
  /** Why Kan thought of it: the evidence, in a line or two. */
  why: text('why').notNull().default(''),
  brief: text('brief').notNull().default(''),
  /** Gemini Decision's 0–4 "glad to find this" score. */
  score: real('score').notNull().default(0),
  /** Who builds it: Kan as an app now, or Claude Code (too big for one page). */
  route: text('route').$type<'app' | 'claude'>().notNull().default('app'),
  cardId: text('card_id'),
  appId: text('app_id'),
  costCents: integer('cost_cents').notNull().default(0),
  status: text('status').$type<'building' | 'ready' | 'failed' | 'kept' | 'tossed' | 'handed'>().notNull().default('building'),
  tossedWhy: text('tossed_why'),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('made_for_you_owner_idx').on(table.ownerId, table.createdAt),
])

/** The owner's say over Made for you: how much a week, and how often Kan looks. */
export const madeSettings = sqliteTable('made_settings', {
  ownerId: text('owner_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  /** 0 turns it off. */
  weeklyCents: integer('weekly_cents').notNull().default(300),
  lastRunAt: integer('last_run_at', { mode: 'timestamp' }),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
})

/** The Theater (/theater): a short video, its shot written by one model and filmed by Gemini Omni. */
export const theaterVideos = sqliteTable('theater_videos', {
  id: text('id').primaryKey(),
  ownerId: text('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** What they asked for, in their words. */
  idea: text('idea').notNull(),
  /** The shot as the writer wrote it (and they may have edited), which is what was filmed. */
  script: text('script').notNull(),
  /** Label of the model that wrote the shot. */
  writer: text('writer'),
  /** Label of the video model that filmed it. */
  filmer: text('filmer'),
  /** 'film' (a video model made it) or 'build' (a model wrote it as animation code, recorded in the browser). */
  kind: text('kind'),
  /** For 'build': the animation's code, so it can be revised. */
  code: text('code'),
  /** What making it cost, in dollars, from the models' own token counts. */
  costUsd: real('cost_usd'),
  url: text('url').notNull(),
  seconds: integer('seconds').notNull(),
  aspect: text('aspect').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()),
}, (table) => [
  index('theater_videos_owner_idx').on(table.ownerId, table.createdAt),
])

// ===== /mix — The Mix =====
// A mix follows its owner between devices: pictures get taken on a phone and pieces get
// designed on a laptop. The browser keeps a copy; `rev` is how two devices notice each other.
export const mixes = sqliteTable('mixes', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  id: text('id').notNull(),                           // made in the browser, unique per person
  data: text('data'),                                 // JSON MixProject, null once deleted
  rev: integer('rev').notNull().default(1),
  updatedAt: integer('updated_at'),                   // epoch seconds
  deletedAt: integer('deleted_at'),
}, (table) => [
  primaryKey({ columns: [table.userId, table.id] }),
])

// What a business's public website came to, read once and kept for everyone. Only what the site itself publishes.
export const siteReads = sqliteTable('site_reads', {
  key: text('key').primaryKey(),                      // reader version, then the address
  data: text('data').notNull(),                       // JSON { site, images }
  readAt: integer('read_at').notNull(),               // epoch seconds
})

// Pictures someone took of things they liked, waiting to be used in a mix.
export const mixFinds = sqliteTable('mix_finds', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  createdAt: integer('created_at'),                   // epoch seconds
}, (table) => [
  index('mix_finds_user_idx').on(table.userId, table.createdAt),
])
