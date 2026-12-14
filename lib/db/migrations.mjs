/**
 * Every schema statement, in one place, as plain SQL strings.
 *
 * This is deliberately dependency-free ESM rather than TypeScript so that BOTH
 * consumers can read it:
 *
 *   - `lib/db/ensure-schema.ts` — the request-time safety net, via Drizzle.
 *   - `scripts/migrate.mjs`     — the deploy-time migration step, via plain `node`
 *                                 and @libsql/client, with no build tooling involved.
 *
 * Keeping one list means a migration can never be applied by one path and missed by
 * the other. Add new statements to the bottom of the relevant array and nowhere else.
 *
 * Everything here must be idempotent — these run on every deploy and every cold start.
 */

/**
 * ALTER TABLE / CREATE TABLE statements.
 *
 * SQLite's ALTER TABLE has no IF NOT EXISTS, so re-running throws "duplicate column
 * name". Callers swallow that; see `isBenignMigrationError`.
 * @type {string[]}
 */
export const ALTER_STATEMENTS = [
  // One step of undo for a draft, so an accidental build is not the end of the work.
  'ALTER TABLE playground_apps ADD previous_build text',
  // /print chat: the conversation a design was made in.
  'ALTER TABLE print_designs ADD chat text',
  // /print orders: a design that is an order job's artwork stays out of the design list.
  'ALTER TABLE print_designs ADD job_id text',
  // /print: an admin can take an account's print work off the monthly AI allowance.
  'ALTER TABLE print_partners ADD unmetered integer DEFAULT 0',
  // The running contract for an app: what it must do, regardless of how the code
  // is rearranged. Kept out of design_notes, which is about how it looks.
  'ALTER TABLE playground_apps ADD requirements text',
  // Kanwatch: which sites an episode covered, and what its read drew on — so a
  // correction on one site can teach the reads of every other visit to it.
  'ALTER TABLE kanwatch_episodes ADD domains text',
  'ALTER TABLE kanwatch_episodes ADD basis text',
  // Kanwatch: areas in the user's own words become choices; "doing" is separate from "for".
  'ALTER TABLE kanwatch_episodes ADD guess_label text',
  'ALTER TABLE kanwatch_episodes ADD verdict_mode text',
  // Kanwatch: app ideas from pages you read — the app they'd extend, the app built
  // from one, and the nudge you were sent.
  // Conversation history: voice vs chat, and titles Kan wrote from the conversation.
  'ALTER TABLE operator_chat_threads ADD kind text',
  'ALTER TABLE operator_chat_threads ADD title_generated integer DEFAULT 0',
  // Kanwatch: media playing in a tab you weren't on — context, not attention.
  'ALTER TABLE kanwatch_visits ADD is_background integer DEFAULT 0',
  'ALTER TABLE kanwatch_visits ADD focus text',
  'ALTER TABLE kanwatch_tokens ADD extension_version text',
  'ALTER TABLE kanwatch_visits ADD focus_verdict text',
  // Kanwatch: Kan's written read on a day, cached with the state it was written from.
  'ALTER TABLE kanwatch_days ADD story text',
  'ALTER TABLE kanwatch_days ADD story_sig text',
  'ALTER TABLE kanwatch_days ADD story_at integer',
  // Kanwatch Freeway: the day as a board to process.
  'ALTER TABLE kanwatch_days ADD board text',
  // Kanwatch: the board a stretch was read against, so board changes can re-read it.
  'ALTER TABLE kanwatch_episodes ADD board_sig text',
  'ALTER TABLE kanwatch_reads ADD related_app_id text',
  'ALTER TABLE kanwatch_reads ADD related_app_fit integer',
  'ALTER TABLE kanwatch_reads ADD app_id text',
  'ALTER TABLE kanwatch_reads ADD notified_at integer',
  // Studio: an app's /play link can be a test page with a Reserve button.
  'ALTER TABLE playground_apps ADD reserve_mode integer DEFAULT 0',
  'ALTER TABLE playground_apps ADD reserve_page text',
  // Studio: who reserved before the app existed, and who asked not to be emailed.
  'ALTER TABLE app_users ADD reserved_at integer',
  'ALTER TABLE app_users ADD unsubscribed_at integer',
  // An app's style (look, palette, fonts, logo), and the style a release was cut with.
  'ALTER TABLE playground_apps ADD style text',
  'ALTER TABLE playground_app_versions ADD style text',
  // Payments: what the owner told us about selling, and Kan's read of the app against it.
  'ALTER TABLE playground_apps ADD payment_setup text',
  'ALTER TABLE playground_apps ADD payment_review text',
  // Orders: the buyer as one of the app's people, so orders show on the People tab.
  'ALTER TABLE app_orders ADD app_user_id text',
  // Schedules: whose clock a shroom's "06:00" is on; and the Studio's once-a-day morning.
  'ALTER TABLE users ADD timezone text',
  'ALTER TABLE studio_settings ADD last_morning_at integer',
  // Migration 0001
  `ALTER TABLE channels ADD is_global_help integer DEFAULT false`,
  `ALTER TABLE instruction_cards ADD is_global_resource integer DEFAULT false`,
  `ALTER TABLE instruction_cards ADD conversation_history text`,
  // Migration 0002
  `ALTER TABLE cards ADD assigned_to text`,
  `ALTER TABLE instruction_cards ADD steps text`,
  // Migration 0003
  `ALTER TABLE channel_shares ADD role_description text`,
  // Migration 0005
  `ALTER TABLE tasks ADD notes text DEFAULT '[]'`,
  // Migration 0006
  `ALTER TABLE tasks ADD created_by text`,
  // Migration 0008
  `ALTER TABLE tasks ADD column_id text`,
  // Migration 0009
  `ALTER TABLE notification_preferences ADD email_notifications_enabled integer DEFAULT true`,
  // Migration 0012
  `ALTER TABLE email_templates ADD system_slug text`,
  // Migration 0013 — card sharing + cover images
  `ALTER TABLE cards ADD cover_image_url text`,
  `ALTER TABLE cards ADD is_public integer DEFAULT false`,
  `ALTER TABLE cards ADD share_token text`,
  `ALTER TABLE channels ADD cover_image_url text`,
  `ALTER TABLE instruction_cards ADD cover_image_url text`,
  // Migration 0014 — card share theme
  `ALTER TABLE cards ADD share_theme text DEFAULT 'conversational'`,
  // Migration 0015 — Quick Save channel flag
  `ALTER TABLE channels ADD is_quick_save integer DEFAULT false`,
  // Migration 0016 — Card & task snooze + shroom chaining
  `ALTER TABLE cards ADD snoozed_until integer`,
  `ALTER TABLE tasks ADD snoozed_until integer`,
  `ALTER TABLE instruction_cards ADD next_instruction_id text`,
  // Migration 0017 — card pinning
  `ALTER TABLE cards ADD pinned_at integer`,
  // Migration 0018 — card reactions
  `ALTER TABLE cards ADD reactions text`,
  // Migration 0019 — widget card types
  `ALTER TABLE cards ADD card_type text`,
  `ALTER TABLE cards ADD type_data text`,
  // Migration 0020 — auto-approve for generate shrooms
  `ALTER TABLE instruction_cards ADD auto_approve integer DEFAULT 0`,
  // Migration 0021 — card color coding
  `ALTER TABLE cards ADD color text`,
  // Migration 0022 — agent processing state
  `ALTER TABLE cards ADD is_processing integer DEFAULT 0`,
  `ALTER TABLE cards ADD processing_status text`,
  // Migration 0023 — notification preferences
  `CREATE TABLE IF NOT EXISTS notification_preferences (id text PRIMARY KEY, user_id text NOT NULL, disabled_types text, browser_notifications_enabled integer DEFAULT 1, created_at integer, updated_at integer)`,
  `ALTER TABLE notification_preferences ADD id text`,
  `ALTER TABLE notification_preferences ADD user_id text`,
  `ALTER TABLE notification_preferences ADD disabled_types text`,
  `ALTER TABLE notification_preferences ADD browser_notifications_enabled integer DEFAULT 1`,
  `ALTER TABLE notification_preferences ADD created_at integer`,
  `ALTER TABLE notification_preferences ADD updated_at integer`,
  // Migration 0024 — content pages (CREATE TABLE + individual columns for migration guard)
  `CREATE TABLE IF NOT EXISTS content_pages (id text PRIMARY KEY, channel_id text, token text NOT NULL UNIQUE, title text, description text, channel_name text, type text, html_content text, created_at integer)`,
  `ALTER TABLE content_pages ADD id text`,
  `ALTER TABLE content_pages ADD channel_id text`,
  `ALTER TABLE content_pages ADD token text`,
  `ALTER TABLE content_pages ADD title text`,
  `ALTER TABLE content_pages ADD description text`,
  `ALTER TABLE content_pages ADD channel_name text`,
  `ALTER TABLE content_pages ADD type text`,
  `ALTER TABLE content_pages ADD html_content text`,
  `ALTER TABLE content_pages ADD created_at integer`,
  // Migration 0025 — task archiving
  `ALTER TABLE tasks ADD is_archived integer DEFAULT 0`,
  // Migration 0032 — shroom avatars
  `ALTER TABLE instruction_cards ADD avatar text`,
  // Migration 0031 — playground apps (individual columns for migration guard)
  `ALTER TABLE playground_apps ADD summary text`,
  `ALTER TABLE playground_apps ADD code text`,
  `ALTER TABLE playground_apps ADD generation_count integer NOT NULL DEFAULT 0`,
  `ALTER TABLE playground_apps ADD design_notes text`,
  `ALTER TABLE playground_apps ADD last_notes text`,
  `ALTER TABLE playground_apps ADD dependencies text DEFAULT '[]'`,
  `ALTER TABLE playground_apps ADD last_model_id text`,
  `ALTER TABLE playground_apps ADD last_usage text`,
  `ALTER TABLE playground_apps ADD model_id text`,
  `ALTER TABLE playground_apps ADD messages text DEFAULT '[]'`,
  `ALTER TABLE playground_apps ADD is_public integer DEFAULT 0`,
  `ALTER TABLE playground_apps ADD share_token text`,
  `ALTER TABLE playground_apps ADD app_token text`,
  `ALTER TABLE playground_apps ADD saved_records text DEFAULT '[]'`,
  `ALTER TABLE playground_apps ADD position integer NOT NULL DEFAULT 0`,
  `ALTER TABLE playground_apps ADD created_by text`,
  `ALTER TABLE playground_apps ADD is_archived integer DEFAULT 0`,
  // Migration 0032 — the app directory: thumbnails, paywalls, publisher profile
  `ALTER TABLE playground_apps ADD thumbnail_url text`,
  `ALTER TABLE playground_apps ADD thumbnail_prompt text`,
  `ALTER TABLE playground_apps ADD thumbnail_status text DEFAULT 'none'`,
  `ALTER TABLE playground_apps ADD tagline text`,
  `ALTER TABLE playground_apps ADD listed_in_directory integer DEFAULT 1`,
  `ALTER TABLE playground_apps ADD view_count integer NOT NULL DEFAULT 0`,
  `ALTER TABLE playground_apps ADD paywall_enabled integer DEFAULT 0`,
  `ALTER TABLE playground_apps ADD paywall_mode text DEFAULT 'app'`,
  `ALTER TABLE playground_apps ADD price_amount integer`,
  `ALTER TABLE playground_apps ADD price_currency text DEFAULT 'usd'`,
  `ALTER TABLE playground_apps ADD price_interval text`,
  `ALTER TABLE playground_apps ADD stripe_product_id text`,
  `ALTER TABLE playground_apps ADD stripe_price_id text`,
  `ALTER TABLE users ADD app_image_prompt text`,
  `ALTER TABLE users ADD app_page_slug text`,
  `ALTER TABLE users ADD app_page_title text`,
  `ALTER TABLE users ADD app_page_bio text`,
  `ALTER TABLE users ADD app_page_public integer DEFAULT 0`,
  // Migration 0033 — a key per provider, and per-area model preferences
  `ALTER TABLE users ADD openai_api_key text`,
  `ALTER TABLE users ADD google_api_key text`,
  `ALTER TABLE users ADD anthropic_api_key text`,
  `ALTER TABLE users ADD model_default text`,
  `ALTER TABLE users ADD model_overrides text`,
  `ALTER TABLE users ADD image_model_default text`,
  // Migration 0034 — prove the email before granting a returning customer access
  `ALTER TABLE app_users ADD verified_at integer`,
  `ALTER TABLE app_users ADD verification_code_hash text`,
  `ALTER TABLE app_users ADD verification_expires_at integer`,
  `ALTER TABLE app_users ADD verification_attempts integer NOT NULL DEFAULT 0`,
  `ALTER TABLE app_users ADD verification_sent_at integer`,
  `ALTER TABLE app_users ADD verification_send_count integer NOT NULL DEFAULT 0`,
  `ALTER TABLE app_users ADD session_epoch integer NOT NULL DEFAULT 0`,
  // Migration 0035 — a build no longer goes straight to customers
  `ALTER TABLE playground_apps ADD published_version_id text`,
  `ALTER TABLE playground_apps ADD draft_saved_records text DEFAULT '[]'`,
  // Migration 0037 — a ceiling on what a published app can spend
  `ALTER TABLE playground_apps ADD ai_spend_limit_cents integer`,
  `ALTER TABLE playground_apps ADD ai_customer_limit_cents integer`,
  `ALTER TABLE playground_apps ADD build_progress text`,
  `ALTER TABLE users ADD app_ai_spend_limit_cents integer`,
  `ALTER TABLE users ADD app_ai_default_limit_cents integer`,
  // Migration 0026 — recordings (/record) individual columns for migration guard
  `ALTER TABLE recordings ADD title text DEFAULT 'Untitled recording'`,
  `ALTER TABLE recordings ADD cloudinary_public_id text`,
  `ALTER TABLE recordings ADD cloudinary_url text`,
  `ALTER TABLE recordings ADD duration_ms integer DEFAULT 0`,
  `ALTER TABLE recordings ADD width integer DEFAULT 0`,
  `ALTER TABLE recordings ADD height integer DEFAULT 0`,
  `ALTER TABLE recordings ADD aspect_ratio text DEFAULT '16:9'`,
  `ALTER TABLE recordings ADD edit_spec text`,
  // Migration 0027 — recording thumbnails (first frame / scene frame / AI image)
  `ALTER TABLE recordings ADD thumb_url text`,
  `ALTER TABLE recordings ADD thumb_time integer DEFAULT 0`,
  // Migration 0030 — pending-review card state (third position bucket)
  `ALTER TABLE cards ADD is_pending_review integer DEFAULT 0`,
  `ALTER TABLE cards ADD review_run_id text`,
  // Migration 0031 — shroom scope ('channel' | 'global'), previously client-only
  `ALTER TABLE instruction_cards ADD scope text DEFAULT 'channel'`,
  // Migration 0032 — "email me after this runs" brief on a shroom
  `ALTER TABLE instruction_cards ADD email_config text`,
  // Migration 0033 — generated one-line description shown on the shroom card
  `ALTER TABLE instruction_cards ADD summary text`,
  // Migration 0034 — sticky per-column sort preference. Deliberately no DEFAULT:
  // pre-existing rows stay NULL so "never chose a sort" is distinguishable from
  // "explicitly chose manual", which lets one-time backfills target only the former.
  // Drizzle supplies 'manual' on new inserts, and readers coerce NULL to 'manual'.
  `ALTER TABLE columns ADD sort_order text`,
  // Migration 0035 — default share-sheet destination, per user
  `ALTER TABLE users ADD save_default_channel_id text`,
  `ALTER TABLE users ADD save_default_column_id text`,
  // Migration 0036 — per-shroom model override and web-browsing ability
  `ALTER TABLE instruction_cards ADD model_id text`,
  `ALTER TABLE instruction_cards ADD web_access text`,
  // Migration 0037 — shroom capabilities and input requirements, replacing the
  // keyword-sniffing that used to infer both from the instructions on every run
  `ALTER TABLE instruction_cards ADD capabilities text`,
  `ALTER TABLE instruction_cards ADD input_requirements text`,
  // Migration 0038 — agent seats. 'kind' defaults to 'human' so every existing row
  // keeps resolving billing against itself; only rows explicitly marked 'agent'
  // follow parent_user_id.
  `ALTER TABLE users ADD kind text DEFAULT 'human'`,
  `ALTER TABLE users ADD parent_user_id text`,
  // Channel bots: what each run spent, broken out, for the Spend page
  `ALTER TABLE bot_runs ADD build_millicents integer DEFAULT 0`,
  `ALTER TABLE bot_runs ADD input_tokens integer DEFAULT 0`,
  `ALTER TABLE bot_runs ADD cached_tokens integer DEFAULT 0`,
  `ALTER TABLE bot_runs ADD output_tokens integer DEFAULT 0`,
  `ALTER TABLE bot_runs ADD handoffs integer DEFAULT 0`,
  // The attention loop: how much of Kan's attention each area gets
  `ALTER TABLE channel_bots ADD attention text`,
  `ALTER TABLE channel_bots ADD attention_why text`,
  `ALTER TABLE channel_bots ADD attention_at integer`,
  `ALTER TABLE channel_bots ADD started_by_kan integer DEFAULT false`,
  `ALTER TABLE attention_passes ADD applied_at integer`,
  `ALTER TABLE attention_passes ADD applied_log text`,
  // Kan City: each bot is a resident with a name and a voice, and talks with you on a card
  `ALTER TABLE channel_bots ADD name text`,
  `ALTER TABLE channel_bots ADD voice text`,
  `ALTER TABLE channel_bots ADD personality text`,
  `ALTER TABLE channel_bots ADD chat_card_id text`,
  `ALTER TABLE channel_bots ADD plot_style text`,
  `ALTER TABLE channel_bots ADD plot_pin text`,
  `ALTER TABLE channel_bots ADD interior_style text`,
  `ALTER TABLE bot_approvals ADD app_id text`,
  `ALTER TABLE bot_approvals ADD input text`,
  // The Theater: which video model filmed it.
  'ALTER TABLE theater_videos ADD filmer text',
  'ALTER TABLE theater_videos ADD kind text',
  'ALTER TABLE theater_videos ADD code text',
  'ALTER TABLE theater_videos ADD cost_usd real',
]

/**
 * Full CREATE TABLE definitions. All IF NOT EXISTS, so safe to re-run.
 * @type {string[]}
 */
export const CREATE_TABLE_STATEMENTS = [
  // Bookkeeping for the migrator itself: holds SCHEMA_FINGERPRINT once a deploy has
  // verified the schema, so request-time checks can skip replaying every statement.
  `CREATE TABLE IF NOT EXISTS schema_meta (key text PRIMARY KEY NOT NULL, value text)`,
  // Migration 0004
  `CREATE TABLE IF NOT EXISTS notification_preferences (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    disabled_types text DEFAULT '[]',
    browser_notifications_enabled integer DEFAULT false,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    type text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    data text,
    is_read integer DEFAULT false,
    read_at integer,
    created_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  // Migration 0006 — folder_shares table
  `CREATE TABLE IF NOT EXISTS folder_shares (
    id text PRIMARY KEY NOT NULL,
    folder_id text NOT NULL,
    user_id text,
    email text,
    role text NOT NULL,
    invited_by text,
    invited_at integer,
    accepted_at integer,
    created_at integer,
    FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE cascade,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade,
    FOREIGN KEY (invited_by) REFERENCES users(id) ON DELETE set null
  )`,
  // Migration 0006 — add folder_share_id to channel_shares
  `ALTER TABLE channel_shares ADD folder_share_id text REFERENCES folder_shares(id)`,
  // Migration 0007 — channel_chat_threads table
  `CREATE TABLE IF NOT EXISTS channel_chat_threads (
    id text PRIMARY KEY NOT NULL,
    channel_id text NOT NULL,
    user_id text NOT NULL,
    title text DEFAULT 'New conversation',
    messages text DEFAULT '[]',
    created_at integer,
    updated_at integer,
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE cascade,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  // Migration 0010 — email_templates table
  `CREATE TABLE IF NOT EXISTS email_templates (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    name text NOT NULL,
    slug text NOT NULL UNIQUE,
    subject text NOT NULL,
    preview_text text,
    body text,
    status text DEFAULT 'draft',
    conversation_history text,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  // Migration 0011 — channel_digest_subscriptions
  `CREATE TABLE IF NOT EXISTS channel_digest_subscriptions (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    channel_id text NOT NULL,
    frequency text NOT NULL DEFAULT 'weekly',
    muted integer DEFAULT false,
    last_sent_at integer,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade,
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE cascade
  )`,
  // Migration 0011 — channel_activity_log
  `CREATE TABLE IF NOT EXISTS channel_activity_log (
    id text PRIMARY KEY NOT NULL,
    channel_id text NOT NULL,
    user_id text NOT NULL,
    action text NOT NULL,
    entity_type text NOT NULL,
    entity_id text NOT NULL,
    metadata text,
    created_at integer,
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE cascade,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  // Migration 0011 — digest_send_log
  `CREATE TABLE IF NOT EXISTS digest_send_log (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    channel_id text NOT NULL,
    frequency text NOT NULL,
    period_start integer NOT NULL,
    period_end integer NOT NULL,
    activity_count integer NOT NULL,
    sent_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade,
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE cascade
  )`,
  // Migration 0012 — channel_data_sources (Mixpanel, etc.)
  `CREATE TABLE IF NOT EXISTS channel_data_sources (
    id text PRIMARY KEY NOT NULL,
    channel_id text NOT NULL,
    provider text NOT NULL,
    access_token text,
    refresh_token text,
    token_expires_at integer,
    metadata text,
    status text DEFAULT 'active',
    created_at integer,
    updated_at integer,
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE cascade
  )`,
  // Migration 0026 — recordings (/record screen + webcam demos)
  `CREATE TABLE IF NOT EXISTS recordings (
    id text PRIMARY KEY NOT NULL,
    owner_id text NOT NULL,
    title text DEFAULT 'Untitled recording',
    cloudinary_public_id text NOT NULL,
    cloudinary_url text NOT NULL,
    duration_ms integer DEFAULT 0,
    width integer DEFAULT 0,
    height integer DEFAULT 0,
    aspect_ratio text DEFAULT '16:9',
    thumb_url text,
    thumb_time integer DEFAULT 0,
    edit_spec text,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE cascade
  )`,
  // Migration 0025 — operator chat threads
  `CREATE TABLE IF NOT EXISTS operator_chat_threads (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    title text DEFAULT 'New conversation',
    messages text DEFAULT '[]',
    created_at integer,
    updated_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  // Migration 0028 — Whisker Wilds kid accounts + cloud saves
  `CREATE TABLE IF NOT EXISTS catlife_players (
    id text PRIMARY KEY NOT NULL,
    username text NOT NULL UNIQUE,
    password_hash text NOT NULL,
    parent_email text,
    token text,
    save_data text,
    save_updated_at integer,
    created_at integer
  )`,
  // Migration 0030 — rejected shroom output (feeds back into shroom prompts)
  `CREATE TABLE IF NOT EXISTS card_rejections (
    id text PRIMARY KEY NOT NULL,
    channel_id text NOT NULL,
    instruction_card_id text,
    card_id text,
    card_title text NOT NULL,
    reason text,
    feedback text,
    created_by text,
    created_at integer,
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE cascade
  )`,
  // Migration 0036 — per-view rows for shared recordings
  `CREATE TABLE IF NOT EXISTS recording_views (
    id text PRIMARY KEY NOT NULL,
    recording_id text NOT NULL,
    is_owner integer NOT NULL DEFAULT false,
    referrer_host text,
    viewed_at integer,
    FOREIGN KEY (recording_id) REFERENCES recordings(id) ON DELETE cascade
  )`,
  `CREATE INDEX IF NOT EXISTS recording_views_recording_idx ON recording_views (recording_id)`,
  // Migration 0031 — playground apps as card artifacts (many per card, own thread)
  `CREATE TABLE IF NOT EXISTS playground_apps (
    id text PRIMARY KEY NOT NULL,
    channel_id text NOT NULL,
    card_id text NOT NULL,
    title text NOT NULL DEFAULT 'New app',
    summary text,
    code text,
    generation_count integer NOT NULL DEFAULT 0,
    design_notes text,
    last_notes text,
    dependencies text DEFAULT '[]',
    last_model_id text,
    last_usage text,
    model_id text,
    messages text DEFAULT '[]',
    is_public integer DEFAULT 0,
    share_token text,
    app_token text,
    saved_records text DEFAULT '[]',
    position integer NOT NULL DEFAULT 0,
    created_by text,
    is_archived integer DEFAULT 0,
    created_at integer,
    updated_at integer
  )`,
  // Migration 0032 — people who use a published app, and their thread with the publisher
  `CREATE TABLE IF NOT EXISTS app_users (
    id text PRIMARY KEY NOT NULL,
    app_id text NOT NULL,
    owner_id text NOT NULL,
    email text NOT NULL,
    name text,
    user_id text,
    status text NOT NULL DEFAULT 'free',
    stripe_customer_id text,
    stripe_subscription_id text,
    stripe_payment_intent_id text,
    amount_paid integer,
    currency text,
    paid_at integer,
    access_expires_at integer,
    session_count integer NOT NULL DEFAULT 0,
    last_seen_at integer,
    unread_for_owner integer NOT NULL DEFAULT 0,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (app_id) REFERENCES playground_apps(id) ON DELETE cascade
  )`,
  // Migration 0036 — a purchase is its own row, not a field on the customer
  `CREATE TABLE IF NOT EXISTS app_ai_usage (
    id text PRIMARY KEY NOT NULL,
    app_id text NOT NULL,
    owner_id text NOT NULL,
    app_user_id text,
    visitor_key text,
    kind text NOT NULL,
    model text,
    is_draft integer NOT NULL DEFAULT 0,
    reserved_millicents integer NOT NULL,
    actual_millicents integer,
    status text NOT NULL DEFAULT 'reserved',
    note text,
    period_key text NOT NULL,
    created_at integer,
    settled_at integer,
    FOREIGN KEY (app_id) REFERENCES playground_apps(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS app_purchases (
    id text PRIMARY KEY NOT NULL,
    app_id text NOT NULL,
    app_user_id text NOT NULL,
    status text NOT NULL DEFAULT 'active',
    stripe_checkout_session_id text,
    stripe_customer_id text,
    stripe_subscription_id text,
    stripe_payment_intent_id text,
    amount integer,
    currency text,
    interval text,
    paid_at integer,
    access_expires_at integer,
    ended_at integer,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (app_id) REFERENCES playground_apps(id) ON DELETE cascade,
    FOREIGN KEY (app_user_id) REFERENCES app_users(id) ON DELETE cascade
  )`,
  // What one customer has saved in one app. Addressed by (app, customer, scope,
  // key) and deliberately not by release, so publishing a new version leaves every
  // row where it was.
  // One order placed in an app that sells things, each paid for separately.
  `CREATE TABLE IF NOT EXISTS app_orders (
    id text PRIMARY KEY NOT NULL,
    app_id text NOT NULL,
    owner_id text NOT NULL,
    number integer NOT NULL,
    item text NOT NULL,
    quantity integer NOT NULL DEFAULT 1,
    details text,
    amount integer NOT NULL,
    currency text NOT NULL,
    status text NOT NULL DEFAULT 'pending',
    buyer_email text,
    buyer_name text,
    buyer_phone text,
    shipping text,
    buyer_note text,
    stripe_checkout_session_id text,
    stripe_payment_intent_id text,
    return_path text,
    is_test integer DEFAULT 0,
    paid_at integer,
    fulfilled_at integer,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (app_id) REFERENCES playground_apps(id) ON DELETE cascade
  )`,
  // A browser that agreed to get Kanthink notifications even when no tab is open.
  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    user_agent text,
    created_at integer,
    last_used_at integer
  )`,
  `CREATE TABLE IF NOT EXISTS app_customer_data (
    id text PRIMARY KEY NOT NULL,
    app_id text NOT NULL,
    app_user_id text NOT NULL,
    scope text NOT NULL DEFAULT 'live',
    key text NOT NULL,
    value text NOT NULL,
    bytes integer NOT NULL DEFAULT 0,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (app_id) REFERENCES playground_apps(id) ON DELETE cascade,
    FOREIGN KEY (app_user_id) REFERENCES app_users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS playground_app_versions (
    id text PRIMARY KEY NOT NULL,
    app_id text NOT NULL,
    version integer NOT NULL,
    code text NOT NULL,
    dependencies text DEFAULT '[]',
    title text NOT NULL,
    summary text,
    design_notes text,
    notes text,
    source_generation integer,
    model_id text,
    published_at integer,
    published_by text,
    FOREIGN KEY (app_id) REFERENCES playground_apps(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS app_messages (
    id text PRIMARY KEY NOT NULL,
    app_id text NOT NULL,
    app_user_id text NOT NULL,
    sender text NOT NULL,
    body text NOT NULL,
    is_read integer DEFAULT 0,
    created_at integer,
    FOREIGN KEY (app_id) REFERENCES playground_apps(id) ON DELETE cascade,
    FOREIGN KEY (app_user_id) REFERENCES app_users(id) ON DELETE cascade
  )`,
  // Kanwatch — browser activity, privacy-reduced before storage (extensions/kanwatch/privacy.js)
  `CREATE TABLE IF NOT EXISTS kanwatch_tokens (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    token_hash text NOT NULL,
    label text,
    created_at integer,
    last_used_at integer,
    revoked_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS kanwatch_visits (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    episode_id text,
    started_at integer NOT NULL,
    ended_at integer NOT NULL,
    active_seconds integer DEFAULT 0 NOT NULL,
    is_private integer DEFAULT 0 NOT NULL,
    domain text,
    path text,
    title text,
    heading text,
    description text,
    search_query text,
    keystrokes integer DEFAULT 0,
    clicks integer DEFAULT 0,
    scroll_depth integer DEFAULT 0,
    media_seconds integer DEFAULT 0,
    created_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS kanwatch_episodes (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    started_at integer NOT NULL,
    ended_at integer NOT NULL,
    active_seconds integer DEFAULT 0 NOT NULL,
    private_seconds integer DEFAULT 0 NOT NULL,
    tz_offset_minutes integer,
    status text DEFAULT 'open' NOT NULL,
    guess_kind text,
    guess_channel_id text,
    guess_card_id text,
    guess_probability integer,
    activity_mode text,
    focus_score integer,
    worth_card_probability integer,
    jev_model text,
    judged_at integer,
    verdict text,
    verdict_channel_id text,
    verdict_card_id text,
    label text,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS kanwatch_days (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    date text NOT NULL,
    intention text,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS kanwatch_reads (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    url text NOT NULL,
    domain text,
    title text,
    kind text,
    text text,
    seconds integer DEFAULT 0 NOT NULL,
    manual integer DEFAULT 0,
    status text DEFAULT 'pending' NOT NULL,
    category text,
    about_work integer,
    worth integer,
    kanthink_fit integer,
    app_idea integer,
    tldr text,
    why text,
    nudge_kind text,
    nudge text,
    verdict text,
    reflection text,
    card_id text,
    jev_model text,
    first_seen_at integer,
    last_seen_at integer,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS kanwatch_moments (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    kind text NOT NULL,
    verdict text NOT NULL,
    created_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  // Studio — the crew that finds, tests, builds and sells small apps.
  `CREATE TABLE IF NOT EXISTS studio_settings (
    user_id text PRIMARY KEY NOT NULL,
    channel_id text NOT NULL,
    sparks_column_id text NOT NULL,
    testing_column_id text NOT NULL,
    building_column_id text NOT NULL,
    ready_column_id text NOT NULL,
    live_column_id text NOT NULL,
    dropped_column_id text NOT NULL,
    scout_shroom_id text,
    spark_email integer DEFAULT 1,
    follow_up_mode text DEFAULT 'ask',
    handled_spark_ids text DEFAULT '[]',
    last_spark_email_at integer,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade,
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS app_emails (
    id text PRIMARY KEY NOT NULL,
    app_id text NOT NULL,
    app_user_id text NOT NULL,
    owner_id text NOT NULL,
    subject text NOT NULL,
    body text NOT NULL,
    status text DEFAULT 'draft' NOT NULL,
    source text DEFAULT 'you' NOT NULL,
    kind text,
    reason text,
    cio_delivery_id text,
    sent_at integer,
    delivered_at integer,
    opened_at integer,
    clicked_at integer,
    bounced_at integer,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (app_id) REFERENCES playground_apps(id) ON DELETE cascade,
    FOREIGN KEY (app_user_id) REFERENCES app_users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS person_notes (
    id text PRIMARY KEY NOT NULL,
    app_user_id text NOT NULL,
    owner_id text NOT NULL,
    role text NOT NULL,
    content text NOT NULL,
    email_id text,
    created_at integer,
    FOREIGN KEY (app_user_id) REFERENCES app_users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS kanwatch_sites (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    domain text NOT NULL,
    want text,
    purpose text,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  // /mow — Clean Cut leaderboard: one row per finished day
  `CREATE TABLE IF NOT EXISTS mow_scores (
    id text PRIMARY KEY NOT NULL,
    name text NOT NULL,
    day text NOT NULL,
    mode text NOT NULL,
    money integer NOT NULL,
    jobs integer NOT NULL,
    style integer DEFAULT 0,
    quality integer DEFAULT 0,
    created_at integer
  )`,
  // /print — print studio: designs, brand kits, saved canvas sizes
  `CREATE TABLE IF NOT EXISTS print_designs (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    name text NOT NULL,
    spec text NOT NULL,
    brand_id text,
    brief text,
    pages text,
    renders integer DEFAULT 0,
    spend_cents integer DEFAULT 0,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS mixes (
    user_id text NOT NULL,
    id text NOT NULL,
    data text,
    rev integer NOT NULL DEFAULT 1,
    updated_at integer,
    deleted_at integer,
    PRIMARY KEY (user_id, id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS site_reads (
    key text PRIMARY KEY NOT NULL,
    data text NOT NULL,
    read_at integer NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS mix_finds (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    url text NOT NULL,
    width integer NOT NULL,
    height integer NOT NULL,
    created_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS print_brands (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    name text NOT NULL,
    data text,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS print_presets (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    name text NOT NULL,
    spec text NOT NULL,
    created_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  // /print orders: shared proof pages, the API keys that create them, printer settings
  `CREATE TABLE IF NOT EXISTS print_orders (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    external_id text,
    ref text,
    source text,
    token text NOT NULL,
    customer text,
    metadata text,
    offer text,
    lock_at integer,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS print_jobs (
    id text PRIMARY KEY NOT NULL,
    order_id text NOT NULL,
    user_id text NOT NULL,
    design_id text NOT NULL,
    external_id text,
    position integer DEFAULT 0,
    name text NOT NULL,
    quantity integer,
    product text,
    artwork text,
    token text NOT NULL,
    status text NOT NULL,
    proof text,
    approved_at integer,
    approved_by text,
    lock_at integer,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (order_id) REFERENCES print_orders(id) ON DELETE cascade,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS print_job_events (
    id text PRIMARY KEY NOT NULL,
    job_id text NOT NULL,
    order_id text NOT NULL,
    user_id text NOT NULL,
    actor text NOT NULL,
    type text NOT NULL,
    message text,
    data text,
    created_at integer,
    FOREIGN KEY (job_id) REFERENCES print_jobs(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS print_api_keys (
    id text PRIMARY KEY NOT NULL,
    user_id text NOT NULL,
    key_hash text NOT NULL,
    prefix text NOT NULL,
    label text,
    created_at integer,
    last_used_at integer,
    revoked_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS print_partners (
    user_id text PRIMARY KEY NOT NULL,
    brand text,
    webhook_url text,
    webhook_secret text,
    approval_hours integer,
    unmetered integer DEFAULT 0,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS channel_bots (
    channel_id text PRIMARY KEY NOT NULL,
    owner_id text NOT NULL,
    enabled integer DEFAULT false,
    every_hours integer DEFAULT 24,
    daily_budget_cents integer DEFAULT 200,
    memory text,
    last_run_at integer,
    next_run_at integer,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE cascade,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS bot_runs (
    id text PRIMARY KEY NOT NULL,
    channel_id text NOT NULL,
    owner_id text NOT NULL,
    trigger text NOT NULL,
    status text NOT NULL,
    steps text DEFAULT '[]',
    summary text,
    asks text DEFAULT '[]',
    cost_millicents integer DEFAULT 0,
    model text,
    error text,
    started_at integer,
    ended_at integer,
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS bot_spend_limits (
    user_id text PRIMARY KEY NOT NULL,
    daily_cap_cents integer DEFAULT 500,
    monthly_cap_cents integer DEFAULT 5000,
    per_run_cap_cents integer DEFAULT 75,
    cap_notified_at integer,
    updated_at integer,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS bot_approvals (
    id text PRIMARY KEY NOT NULL,
    channel_id text NOT NULL,
    owner_id text NOT NULL,
    run_id text,
    kind text NOT NULL,
    status text DEFAULT 'pending' NOT NULL,
    card_id text,
    title text NOT NULL,
    purpose text,
    brief text,
    model_id text,
    likely_millicents integer,
    max_millicents integer,
    cost_millicents integer,
    reason text,
    outcome text,
    created_at integer,
    decided_at integer,
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS attention_passes (
    id text PRIMARY KEY NOT NULL,
    owner_id text NOT NULL,
    mode text NOT NULL,
    status text NOT NULL,
    inputs text,
    decisions text,
    cost_millicents integer DEFAULT 0,
    model text,
    error text,
    applied_at integer,
    applied_log text,
    started_at integer,
    ended_at integer,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE cascade
  )`,
  // Claude Code sessions open on the owner's computer, reported by its hooks
  `CREATE TABLE IF NOT EXISTS claude_sessions (
    id text PRIMARY KEY NOT NULL,
    owner_id text NOT NULL,
    state text NOT NULL,
    cwd text,
    started_at integer,
    last_seen_at integer,
    ended_at integer,
    announced_at integer,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE cascade
  )`,
  // What the owner told Kan about a topic, and Kan's part in it
  `CREATE TABLE IF NOT EXISTS kan_topics (
    id text PRIMARY KEY NOT NULL,
    owner_id text NOT NULL,
    name text NOT NULL,
    key text NOT NULL,
    role text NOT NULL,
    note text,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS kan_messages (
    id text PRIMARY KEY NOT NULL,
    owner_id text NOT NULL,
    role text NOT NULL,
    kind text DEFAULT 'chat' NOT NULL,
    text text DEFAULT '' NOT NULL,
    data text,
    seen_at integer,
    created_at integer,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS sprouts (
    id text PRIMARY KEY NOT NULL,
    owner_id text NOT NULL,
    title text NOT NULL,
    dream text DEFAULT '' NOT NULL,
    kind text DEFAULT 'other' NOT NULL,
    bot_name text,
    personality text,
    clues text,
    growth integer DEFAULT 10 NOT NULL,
    status text DEFAULT 'growing' NOT NULL,
    pulled_why text,
    channel_id text,
    grew_at integer,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS made_for_you (
    id text PRIMARY KEY NOT NULL,
    owner_id text NOT NULL,
    title text NOT NULL,
    kind text DEFAULT 'fun' NOT NULL,
    for_whom text DEFAULT 'you' NOT NULL,
    why text DEFAULT '' NOT NULL,
    brief text DEFAULT '' NOT NULL,
    score real DEFAULT 0 NOT NULL,
    route text DEFAULT 'app' NOT NULL,
    card_id text,
    app_id text,
    cost_cents integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'building' NOT NULL,
    tossed_why text,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS made_settings (
    owner_id text PRIMARY KEY NOT NULL,
    weekly_cents integer DEFAULT 300 NOT NULL,
    last_run_at integer,
    created_at integer,
    updated_at integer,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE TABLE IF NOT EXISTS theater_videos (
    id text PRIMARY KEY NOT NULL,
    owner_id text NOT NULL,
    idea text NOT NULL,
    script text NOT NULL,
    writer text,
    url text NOT NULL,
    seconds integer NOT NULL,
    aspect text NOT NULL,
    created_at integer,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE cascade
  )`,
  `CREATE INDEX IF NOT EXISTS theater_videos_owner_idx ON theater_videos (owner_id, created_at)`,
]

/**
 * One-off data corrections. Must be written so re-running is a no-op.
 * @type {string[]}
 */
export const DATA_MIGRATIONS = [
  // Kanwatch: before "doing" had its own field, "It was… Admin" stored an activity as
  // a place. Move those answers to verdict_mode, and let "for" fall back to Kan's read.
  // Re-running finds nothing: the label is cleared as it moves.
  `UPDATE kanwatch_episodes SET verdict_mode = lower(trim(label)), label = NULL,
     verdict = CASE WHEN verdict_channel_id IS NULL THEN NULL ELSE verdict END
   WHERE verdict = 'corrected' AND verdict_mode IS NULL
     AND lower(trim(label)) IN ('admin','building','researching','learning','communicating','planning','entertainment','shopping')`,
  // Migration 0036 — every purchase recorded on a customer row becomes its own row,
  // so existing buyers keep the access they paid for. Guarded, so re-running adds none.
  `INSERT INTO app_purchases (id, app_id, app_user_id, status, stripe_customer_id, stripe_subscription_id, stripe_payment_intent_id, amount, currency, paid_at, access_expires_at, created_at, updated_at)
   SELECT lower(hex(randomblob(16))), u.app_id, u.id,
          CASE WHEN u.status = 'paid' THEN 'active' ELSE u.status END,
          u.stripe_customer_id, u.stripe_subscription_id, u.stripe_payment_intent_id,
          u.amount_paid, u.currency, u.paid_at, u.access_expires_at,
          COALESCE(u.created_at, strftime('%s','now')), strftime('%s','now')
   FROM app_users u
   WHERE u.status IN ('paid', 'refunded', 'canceled')
     AND NOT EXISTS (SELECT 1 FROM app_purchases p WHERE p.app_user_id = u.id)`,
  // Migration 0035 — apps that were live before releases existed become version 1,
  // so nothing that was published goes dark the moment publishing gains a meaning.
  // Guarded on NOT EXISTS, so re-running adds nothing.
  `INSERT INTO playground_app_versions (id, app_id, version, code, dependencies, title, summary, design_notes, notes, source_generation, model_id, published_at)
   SELECT lower(hex(randomblob(16))), a.id, 1, a.code, COALESCE(a.dependencies, '[]'), a.title, a.summary, a.design_notes,
          'Carried over from before releases existed.', a.generation_count, a.last_model_id, COALESCE(a.updated_at, strftime('%s','now'))
   FROM playground_apps a
   WHERE a.is_public = 1 AND a.code IS NOT NULL AND a.code != ''
     AND NOT EXISTS (SELECT 1 FROM playground_app_versions v WHERE v.app_id = a.id)`,
  `UPDATE playground_apps
   SET published_version_id = (
     SELECT v.id FROM playground_app_versions v WHERE v.app_id = playground_apps.id ORDER BY v.version DESC LIMIT 1
   )
   WHERE published_version_id IS NULL AND is_public = 1 AND code IS NOT NULL AND code != ''`,
  // Rename Quick Save → Kan Bookmarks
  `UPDATE channels SET name = 'Kan Bookmarks', description = 'Your personal bookmark channel. Save anything from the web — links, articles, ideas, snippets — and Kan will organize and comment on them. Use the browser bookmarklet (desktop) or share sheet (mobile) to save from anywhere.' WHERE is_quick_save = 1 AND name = 'Quick Save'`,
]

/**
 * Indexes. All IF NOT EXISTS.
 * @type {string[]}
 */
export const INDEX_STATEMENTS = [
  `CREATE UNIQUE INDEX IF NOT EXISTS app_customer_data_key_idx ON app_customer_data (app_id, app_user_id, scope, key)`,
  `CREATE INDEX IF NOT EXISTS app_customer_data_member_idx ON app_customer_data (app_user_id, scope)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS notification_preferences_user_idx ON notification_preferences (user_id)`,
  `CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (user_id)`,
  `CREATE INDEX IF NOT EXISTS notifications_user_read_idx ON notifications (user_id, is_read)`,
  `CREATE INDEX IF NOT EXISTS notifications_user_created_idx ON notifications (user_id, created_at)`,
  // Migration 0006 indexes
  `CREATE INDEX IF NOT EXISTS folder_shares_folder_idx ON folder_shares (folder_id)`,
  `CREATE INDEX IF NOT EXISTS folder_shares_user_idx ON folder_shares (user_id)`,
  `CREATE INDEX IF NOT EXISTS folder_shares_email_idx ON folder_shares (email)`,
  `CREATE INDEX IF NOT EXISTS channel_shares_folder_share_idx ON channel_shares (folder_share_id)`,
  // Migration 0007 indexes
  `CREATE INDEX IF NOT EXISTS channel_chat_threads_channel_idx ON channel_chat_threads (channel_id)`,
  `CREATE INDEX IF NOT EXISTS channel_chat_threads_user_idx ON channel_chat_threads (user_id)`,
  `CREATE INDEX IF NOT EXISTS channel_chat_threads_channel_user_updated_idx ON channel_chat_threads (channel_id, user_id, updated_at)`,
  // Migration 0008 indexes
  `CREATE INDEX IF NOT EXISTS tasks_column_idx ON tasks (column_id)`,
  // Migration 0010 indexes
  `CREATE INDEX IF NOT EXISTS email_templates_user_idx ON email_templates (user_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS email_templates_slug_idx ON email_templates (slug)`,
  // Migration 0011 indexes
  `CREATE UNIQUE INDEX IF NOT EXISTS channel_digest_subs_user_channel ON channel_digest_subscriptions (user_id, channel_id)`,
  `CREATE INDEX IF NOT EXISTS channel_digest_subs_user_idx ON channel_digest_subscriptions (user_id)`,
  `CREATE INDEX IF NOT EXISTS channel_activity_log_channel_created_idx ON channel_activity_log (channel_id, created_at)`,
  // Migration 0012 indexes
  `CREATE INDEX IF NOT EXISTS channel_data_sources_channel_idx ON channel_data_sources (channel_id)`,
  `CREATE INDEX IF NOT EXISTS channel_data_sources_channel_provider_idx ON channel_data_sources (channel_id, provider)`,
  // Migration 0026 indexes
  `CREATE INDEX IF NOT EXISTS recordings_owner_idx ON recordings (owner_id)`,
  // Migration 0028 indexes
  `CREATE INDEX IF NOT EXISTS catlife_players_token_idx ON catlife_players (token)`,
  // Migration 0031 indexes
  `CREATE INDEX IF NOT EXISTS playground_apps_card_idx ON playground_apps (card_id)`,
  `CREATE INDEX IF NOT EXISTS playground_apps_channel_idx ON playground_apps (channel_id)`,
  `CREATE INDEX IF NOT EXISTS playground_apps_share_idx ON playground_apps (share_token)`,
  // Migration 0032 indexes
  `CREATE UNIQUE INDEX IF NOT EXISTS app_users_app_email_idx ON app_users (app_id, email)`,
  `CREATE INDEX IF NOT EXISTS app_users_app_idx ON app_users (app_id)`,
  `CREATE INDEX IF NOT EXISTS app_users_owner_idx ON app_users (owner_id)`,
  `CREATE INDEX IF NOT EXISTS app_users_user_idx ON app_users (user_id)`,
  `CREATE INDEX IF NOT EXISTS app_messages_app_idx ON app_messages (app_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS app_messages_thread_idx ON app_messages (app_user_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS playground_app_versions_app_idx ON playground_app_versions (app_id, version)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS app_purchases_checkout_idx ON app_purchases (stripe_checkout_session_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS app_orders_checkout_idx ON app_orders (stripe_checkout_session_id)`,
  `CREATE INDEX IF NOT EXISTS app_orders_app_idx ON app_orders (app_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS app_orders_intent_idx ON app_orders (stripe_payment_intent_id)`,
  `CREATE INDEX IF NOT EXISTS app_orders_owner_idx ON app_orders (owner_id, status)`,
  `CREATE INDEX IF NOT EXISTS app_orders_user_idx ON app_orders (app_user_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS push_subscriptions_endpoint_idx ON push_subscriptions (endpoint)`,
  `CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions (user_id)`,
  `CREATE INDEX IF NOT EXISTS app_purchases_user_idx ON app_purchases (app_user_id)`,
  `CREATE INDEX IF NOT EXISTS app_purchases_app_idx ON app_purchases (app_id)`,
  `CREATE INDEX IF NOT EXISTS app_purchases_subscription_idx ON app_purchases (stripe_subscription_id)`,
  `CREATE INDEX IF NOT EXISTS app_purchases_intent_idx ON app_purchases (stripe_payment_intent_id)`,
  `CREATE INDEX IF NOT EXISTS app_ai_usage_app_period_idx ON app_ai_usage (app_id, period_key, status)`,
  `CREATE INDEX IF NOT EXISTS app_ai_usage_owner_period_idx ON app_ai_usage (owner_id, period_key, status)`,
  `CREATE INDEX IF NOT EXISTS app_ai_usage_customer_idx ON app_ai_usage (app_id, app_user_id, period_key)`,
  `CREATE INDEX IF NOT EXISTS app_ai_usage_visitor_idx ON app_ai_usage (app_id, visitor_key, period_key)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS users_app_page_slug_idx ON users (app_page_slug)`,
  // Migration 0030 indexes
  `CREATE INDEX IF NOT EXISTS cards_review_idx ON cards (column_id, is_pending_review)`,
  `CREATE INDEX IF NOT EXISTS card_rejections_instruction_idx ON card_rejections (instruction_card_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS card_rejections_channel_idx ON card_rejections (channel_id, created_at)`,
  // Kanwatch
  `CREATE UNIQUE INDEX IF NOT EXISTS kanwatch_tokens_hash_idx ON kanwatch_tokens (token_hash)`,
  `CREATE INDEX IF NOT EXISTS kanwatch_visits_user_time_idx ON kanwatch_visits (user_id, started_at)`,
  `CREATE INDEX IF NOT EXISTS kanwatch_visits_episode_idx ON kanwatch_visits (episode_id)`,
  `CREATE INDEX IF NOT EXISTS kanwatch_episodes_user_time_idx ON kanwatch_episodes (user_id, started_at)`,
  `CREATE INDEX IF NOT EXISTS kanwatch_episodes_status_idx ON kanwatch_episodes (user_id, status)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS kanwatch_sites_user_domain_idx ON kanwatch_sites (user_id, domain)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS kanwatch_reads_user_url_idx ON kanwatch_reads (user_id, url)`,
  // Studio
  `CREATE INDEX IF NOT EXISTS app_emails_user_idx ON app_emails (app_user_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS app_emails_owner_status_idx ON app_emails (owner_id, status)`,
  `CREATE INDEX IF NOT EXISTS app_emails_delivery_idx ON app_emails (cio_delivery_id)`,
  `CREATE INDEX IF NOT EXISTS person_notes_user_idx ON person_notes (app_user_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS kanwatch_reads_user_seen_idx ON kanwatch_reads (user_id, last_seen_at)`,
  `CREATE INDEX IF NOT EXISTS mow_scores_day_idx ON mow_scores (mode, day, money)`,
  `CREATE INDEX IF NOT EXISTS print_designs_user_idx ON print_designs (user_id, updated_at)`,
  `CREATE INDEX IF NOT EXISTS mix_finds_user_idx ON mix_finds (user_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS print_brands_user_idx ON print_brands (user_id)`,
  `CREATE INDEX IF NOT EXISTS print_presets_user_idx ON print_presets (user_id)`,
  `CREATE INDEX IF NOT EXISTS print_orders_user_idx ON print_orders (user_id, created_at)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS print_orders_token_idx ON print_orders (token)`,
  `CREATE INDEX IF NOT EXISTS print_jobs_order_idx ON print_jobs (order_id, position)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS print_jobs_token_idx ON print_jobs (token)`,
  `CREATE INDEX IF NOT EXISTS print_job_events_job_idx ON print_job_events (job_id, created_at)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS print_api_keys_hash_idx ON print_api_keys (key_hash)`,
  `CREATE INDEX IF NOT EXISTS bot_runs_channel_idx ON bot_runs (channel_id, started_at)`,
  `CREATE INDEX IF NOT EXISTS bot_runs_owner_idx ON bot_runs (owner_id, started_at)`,
  `CREATE INDEX IF NOT EXISTS bot_approvals_owner_idx ON bot_approvals (owner_id, status)`,
  `CREATE INDEX IF NOT EXISTS bot_approvals_channel_idx ON bot_approvals (channel_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS attention_passes_owner_idx ON attention_passes (owner_id, started_at)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS kan_topics_owner_key_idx ON kan_topics (owner_id, key)`,
  `CREATE INDEX IF NOT EXISTS claude_sessions_owner_idx ON claude_sessions (owner_id, last_seen_at)`,
  `CREATE INDEX IF NOT EXISTS kan_messages_owner_idx ON kan_messages (owner_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS sprouts_owner_idx ON sprouts (owner_id, status)`,
  `CREATE INDEX IF NOT EXISTS made_for_you_owner_idx ON made_for_you (owner_id, created_at)`,
]

/**
 * Every statement, in the order it must run.
 *
 * CREATE TABLE comes before ALTER TABLE: several ALTERs target tables this file also
 * creates (recordings, notification_preferences, content_pages), and on a database
 * that doesn't have them yet those ALTERs would otherwise fail for the uninteresting
 * reason that the table hasn't been made.
 *
 * @type {string[]}
 */
/**
 * Tables belonging to features that have been removed.
 *
 * Ordered last in ALL_STATEMENTS, after every create and index, so a drop is
 * never undone by a statement earlier in the same pass. IF EXISTS keeps it
 * idempotent — these run on every deploy and every cold start, and must be a
 * no-op once applied.
 *
 * Deleting a feature's CREATE TABLE is not enough on its own: databases that
 * already ran it keep the table forever. The drop has to be stated explicitly.
 * @type {string[]}
 */
export const DROP_STATEMENTS = [
  // /calendar marketing calendar, removed 2026-08-21 along with /mcs.
  `DROP TABLE IF EXISTS marketing_ideas`,
  `DROP TABLE IF EXISTS marketing_assets`,
  `DROP TABLE IF EXISTS marketing_chat`,
]

export const ALL_STATEMENTS = [
  ...CREATE_TABLE_STATEMENTS,
  ...ALTER_STATEMENTS,
  ...DATA_MIGRATIONS,
  ...INDEX_STATEMENTS,
  ...DROP_STATEMENTS,
]

/**
 * Every column added by an ALTER statement above, derived from the statements
 * themselves rather than hand-listed.
 *
 * The deploy step asserts all of these exist before it lets a build through. Without
 * that assertion, an ALTER whose error got swallowed means the app ships expecting a
 * column the database doesn't have — and because Drizzle names columns explicitly in
 * every SELECT, that breaks *every* query on the table, not just the new feature.
 *
 * Derived, not maintained: a hand-written list is one more thing to forget, and the
 * whole point is to catch the case where someone forgot something. Adding an ALTER
 * automatically adds its assertion.
 *
 * @type {Array<[string, string]>}
 */
export const REQUIRED_COLUMNS = (() => {
  /** @type {Array<[string, string]>} */
  const required = []
  const seen = new Set()
  const pattern = /^ALTER TABLE (\w+) ADD (?:COLUMN )?(\w+)/i
  for (const stmt of [...ALTER_STATEMENTS, ...CREATE_TABLE_STATEMENTS]) {
    const match = stmt.match(pattern)
    if (!match) continue
    const key = `${match[1]}.${match[2]}`
    if (seen.has(key)) continue
    seen.add(key)
    required.push([match[1], match[2]])
  }
  return required
})()

/**
 * True for errors that just mean "this statement had nothing to do".
 *
 * Matched on message text rather than swallowing everything, so a genuine failure
 * (bad SQL, auth rejected, network down) still fails the deploy. "No such table" is
 * included because a handful of ALTERs target tables owned by the initial Drizzle
 * migration, which a scratch database won't have — the REQUIRED_COLUMNS check is what
 * actually guarantees the end state, so individual statements can be forgiving.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isBenignMigrationError(error) {
  // Drizzle wraps the driver's error ("Failed query: …") and puts the real reason
  // in `cause`, so read the whole chain rather than only the outer message.
  const parts = []
  for (let e = error, depth = 0; e && depth < 5; e = e.cause, depth++) {
    parts.push(e instanceof Error ? e.message : String(e))
  }
  const message = parts.join(' | ').toLowerCase()
  return (
    message.includes('duplicate column') ||
    message.includes('already exists') ||
    message.includes('no such table')
  )
}

/**
 * A fingerprint of every statement above. The deploy step records it once the schema
 * is verified; ensureSchema() compares against it and skips the whole list when the
 * database is already current. Without that, every cold start replayed ~200
 * statements — each one a round trip to Turso — before serving its first request.
 *
 * FNV-1a, not a crypto hash: this only has to change when the statements do, and
 * this file must stay dependency-free.
 * @type {string}
 */
export const SCHEMA_FINGERPRINT = (() => {
  let h = 0x811c9dc5
  const text = ALL_STATEMENTS.join('\n')
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return `${ALL_STATEMENTS.length}-${h.toString(16)}`
})()
