# Project Guidelines for Claude

## Communication Preferences

- **Ask before guessing when decisions affect architecture, data models, or user experience.** For UI layout, naming, and implementation details, pick sensible defaults and proceed. When requirements are unclear or ambiguous, use the `AskUserQuestion` tool to clarify instead of making assumptions.
- Interview the user to understand their intent when:
  - The task has multiple valid interpretations
  - Implementation details aren't specified
  - There are architectural decisions to make
  - The scope or boundaries of a task are unclear

# Kanthink (AI-Driven Kanban Channels) - Project Guide

## One-line summary
A Kanban app where each channel is an AI-assisted, goal-driven space that generates and evolves cards based on user feedback (move, edit, delete).

## Guiding principles
- Kanban first, AI second
- Learning through action, not configuration
- Minimal UI with deep capability
- Calm, intentional, fast

## Kan — the AI personality
- **Kan** is the name of the AI assistant within Kanthink. The mascot is a mushroom character.
- In the UI, refer to the AI as "Kan" (e.g. "Ask Kan", responses labeled "Kan").
- The `KanthinkIcon` component renders the Kan mascot logo.

## Core objects
- Board: contains channels; left nav selects active channel
- Channel: a goal/domain with agent instructions + fetch settings
- Column: standard Kanban column; optional column instructions
- Card: created manually or by AI; movable across columns
- Instruction card: a reusable prompt that lives on a channel and can be run on demand
- Shroom: an automation — trigger + steps, with safeguards and loop prevention.
  Actions: `generate` | `modify` | `move` | `report` | `build`. A `build` shroom runs
  the playground generator against a card, using the card's own thread as the brief —
  which is what lets a chain of shrooms enrich a card and assemble an app at the end.
  It builds into the card's existing app when there is one, rather than adding another.
- Task: a checklist item on a card

Default column names live in `lib/constants.ts` (Inbox, Like, Dislike, This Week).

## What exists now

Kanthink is well past MVP. A rough map of the surfaces, so you don't rebuild something that ships:

- **Board** — channels, folders, columns, cards, tasks, tags, search, bulk actions, list/focus views, card detail drawer with threads
- **Shrooms** (`app/shrooms`, `lib/shrooms/*`) — the automation engine: triggers, scheduled + event runs, run history, graph view, summaries, learning from rejections. Arguably the center of the product; nothing else here is as load-bearing.
- **Instruction cards** — per-channel reusable prompts, with guide/suggest/chat flows and learnings
- **AI surfaces** — channel chat, card chat, operator chat, task chat, voice (live + transcribe + TTS), image generation
- **Apps / playground** (`components/playground`, `app/api/playground/*`) — generates single-file React apps that hang off a card as artifacts, listed under its tasks on the Apps tab. Many per card; each row in `playground_apps` owns its own code, thread, model choice, design notes and share token, and publishes at `/play/{token}`. The source card seeds the **first** build only (its thread and tasks go in as the brief); every build after that reads the app's own thread plus the current code. Talking in that thread is ordinary chat with Kan and never touches the code — building is the explicit Update app action. Libraries resolve through `lib/playground/runtime.ts` — **every declaration must go through `resolveDeps`**, because resolved URLs are interpolated into the iframe's import map.
- **Sharing & multi-user** — orgs, folder/channel shares with owner/editor/viewer roles, invite links, presence, notifications (all realtime via Pusher)
- **Publishing** — public card pages (`/p`), digests + newsletters, Resend email
- **Billing** — Stripe checkout + webhooks, usage records, BYOK
- **Record studio** (`app/record`) — screen/audio recording, gallery, sharing
- **Kanwatch** (`app/kanwatch`, `lib/kanwatch/*`, `extensions/kanwatch`) — admin-only. A Chrome extension records where browsing time goes; Jev reads each stretch against your channels and cards; the page shows the day's focus and takes your corrections. **`extensions/kanwatch/privacy.js` is the privacy boundary** — the extension and the server both apply it, and `tests/kanwatch-privacy.test.ts` guards it. Never widen what is captured without going through that file. Page text is read only for public reading that `readablePageKind()` allows (posts, articles, videos, discussions, docs — never feeds, inboxes or your own tools); Jev scores each page and only the ones it rates worth a look go to an LLM for a TL;DR and nudge (`lib/kanwatch/reads.ts`).
- **Print studio** (`app/print`, `components/print`, `lib/print/*`) — prompt-to-print design for small businesses (the user's MyCreativeShop world): pick a product or custom size (bleed, safe area, folds, die-cut guide), add a brand kit, and image models draw each page at print resolution. All geometry lives in `lib/print/spec.ts` — the prompt's margins, the crop, the preflight and the PDF all derive from it, so change it there and nowhere else. Painted-area edits are composited server-side so pixels outside the mask never change. Images attached in the composer belong to the design (`brief.images`: photo, inspiration or recreate), not the brand kit; a recreate image switches the page to `buildRecreatePrompt`, which skips the copywriter so the original's words survive. Die-line variants of one product (door hanger square/rounded corners) are `shapes` on its catalog entry. Markup (`lib/print/markup.ts`) is numbered marks with notes stored on the page (`page.marks`), kept across versions; Apply draws them server-side onto a copy for the model (`mode: 'markup'`). They're shaped for a future customer-review page too, so keep them on the page rather than in UI state. `scripts/print-selftest.ts` runs the real pipeline end to end; `tests/print-studio.test.ts` guards the geometry. Three ways into the same designs, all on `components/print/useDesign.ts`: the **Studio** (`/print/[id]`), the **Easy maker** (`/print/easy`, built so a 7-year-old can finish a piece: one question per screen, read-aloud, talk-to-type) and **Chat with Kan** (`/print/chat`: Kan replies with typed actions from `lib/print/chat.ts` that the client runs through the same pipeline, then reports back as events; only a compact design summary and the last few turns are sent).
- **Layers** (`/print/layers`, `components/print/layers/*`, `lib/print/layers.ts`, `lib/print/server/layers.ts`) — print design as pieces, on Nano Banana 3 (`gemini-nano-banana-3`) through Gemini's Interactions API (`lib/print/server/nb3.ts`; generateContent can't reach decomposition, alpha, upscale or SVG). A brief becomes four designer's production specs (named typefaces, sizes, crop, one dominant element, clichés banned by name; written at temperature 1) drawn at 2K — tested: every model draws the same template from a plain request, so taste has to live in the spec, see the comment above `ideas()`. The chosen one is split into ≤4 full-canvas layers (stored trimmed, boxes as sheet fractions), and every edit redraws one layer — the rest stay byte-identical, which the layer list shows. Also: refit the same pieces to another product (layout first, background painted around it), 4K/8K upscaled print file, live-type SVG with embedded Google Fonts. Projects live in the browser (IndexedDB), images in Cloudinary. `scripts/layers-selftest.ts` runs it end to end (~80¢, ~4 min).
- **Canvas** (`/print/canvas`, `components/print/canvas/*`, `lib/print/server/canvas.ts`, `app/api/print/canvas`) — an infinite board for exploring Nano Banana 3. Everything is an image on the board: selected images become the references for the next make (labeled "Image N", up to 14), Change continues the image's own interaction (`previous_interaction_id`), and Lift / Paint (hard mask) / Cut out / Split / 4K–8K / SVG each land next to their source with a line back to it. Jobs run in parallel as placeholders; boards live in IndexedDB (`kanthink-canvas`). Frames are catalog products at true proportions to make into. Single-image NB3 calls pass `stallMs` so a stalled call is retried once; long ones (split, SVG, upscale) don't.
- **The Mix** (`/mix`, `components/mix/*`, `lib/mix/*`, `app/api/mix`) — one prompt becomes a cloud of about 55 loose ingredients with one idea, attitude and palette, and any canvas (postcard, yard sign, story, banner ad) is baked from it with live type. Ingredients are cut from Nano Banana 3 sheets: 4×4 grids of cutouts on alpha, each sheet made one way (`plan.hows`: photographed, carved, sewn, inked…) because techniques mixed on one sheet rub off on each other. Neon lists 14 ways for the business and code draws two by lot, or every business gets a photo and a linocut (`makePlan` in `plan.ts`). Flat shapes and repeat patterns are never bought: `lib/mix/shapes.ts` is a drawer of them drawn by code, and any shape or words can be filled (`Fill` in `types.ts`) with a color, a drawer pattern, a surface, a picture or strewn cutouts; the repeat keeps its size, so stretching shows more. `Look.tsx` edits that. A board is JSON elements in units where the long side is 1000, and `sideSvg` in `lib/mix/render.ts` is the one renderer for the page, PNG, PDF and SVG. Gemini 4 Neon lays each one out, sees its own render and fixes it once; `mend` in `lib/mix/browser.ts` recolors words that can't be read against the pixels behind them. Each canvas gets its own layout move and lead ingredient (`MOVES` in `bake.ts`), or they all come out alike. A new mix opens on a creation stage (`stage` in `MixStudio.tsx`): the whole screen is ingredients joining loose specks in one slow turn (`orbit` in `dust.ts`; the specks wear the business's colors and never clump into shapes), with no words or buttons, until `slideUp` lifts them and the canvases come in. Ingredients are also gathered (`lib/mix/server/harvest.ts`): a website gives facts, words, colors, logo and photos (always fetched through `safeFetch` in `lib/print/server/crawl.ts`; sites that refuse readers are read through Gemini's `urlContext`; what it finds goes through `sift` in `lib/mix/server/sift.ts`: boxes cut off logos and small ones enlarged by pixel math, then one look by the small model at a single numbered sheet picks the logo, the brand colors and only the photos worth printing, well under half a cent a site; results are shared by everyone for 30 days in `site_reads`, and raising `READER` in `harvest.ts` reads them all afresh. Keep reading a website this close to free: the paid redraw in `sharpenLogo` is only for small logos people hand over themselves. Announce ourselves as `KanthinkPrint/1.0`; a crawler-style name gets dropped by many small hosts), and `lift` takes real cutouts and surfaces out of photos; adding a photo to an existing mix also redraws its motifs in that mix's look. A snapshot is kept as a `source` piece, which canvases don't use unless it's placed by hand. The way in is `Start.tsx`, home for one business at a time: a flock of pixels in its colors (`flock.ts`, all motion in the vertex shader), a box, what's coming up (`lib/mix/occasions.ts`), and a shelf of its mixes as their real designs (`Shelf.tsx`). A business (`Business.tsx`, a `print_brands` kit, made from a website or the first time a mix names one) holds many mixes: `earlier` in `MixStudio.tsx` sends its past pieces and style to the plan, Neon picks which belong this time (`keep`), and only two new sheets are drawn. A mix is in its business's colors, with two exceptions (`lib/mix/tint.ts`): a cause known by its color (breast cancer pink) or colors named as colors ("in teal and gold"). The pixels change as it's typed, and holidays only offer theirs. The dots in the box swap the box for a color panel (`Colors.tsx`) with the flock still flying above it, so every tap shows: the business's own, Surprise me (`surprise` in `lib/mix/themes.ts`, weighted hard toward themes whose words match what was written), themes sorted by fit, and a field for any color, up to three. A logo is pulled apart into its inks like a print shop's separations (`lib/mix/server/inks.ts`, pixel math, free): one white mask per flat color, so `PieceEl.inks` can print it in any colors and `sideSvg` stacks the masks. Logos shaded like photos don't separate and only go one color or white. A chosen logo's Logo menu (`LogoLook.tsx`) offers versions in the mix's colors drawn on the canvas behind it, ink-by-ink color, and the site's other versions of the logo (`also` in `sift`). The plan gets it as `tint`; a tinted mix (`MixProject.tint`) never becomes the business's saved colors or style. A picture added to a mix that's under way asks what it's for first (`Snap.tsx`): mostly it's something they saw and want one of, so `study` in `harvest.ts` writes down how it works as a layout and redraws the few things it needs in the mix's look, and `bake` takes it as `like`. Structure is taken, never its words, artwork, colors or brand, and the picture itself stays out of the cloud. The person it's built for is a shop owner with few assets of their own: a website read once becomes a `print_brands` kit (shared with the print studio) that every later mix starts from, facts they don't have are left out rather than made up, and pictures wait in `mix_finds` until used, so they can be taken on a phone and designed with on a laptop. Mixes are saved to the account (`mixes`, with a `rev`) and copied in IndexedDB; `components/mix/store.ts` syncs and `lib/mix/merge.ts` joins two devices' changes. A chosen element gets its own layer between what's under and over it (`SideArt` in `BoardView.tsx`): drags are one CSS transform and commit once on release, typing happens on the canvas (`Typing.tsx`, cursor math in `lib/mix/caret.ts`) and saves at pauses. Never redraw a whole side per pointer move or keystroke. The canvases sit in one row at a matched height and move only left and right (`layout` in `MixStudio.tsx` sizes them in screen pixels, so 1 is the resting zoom; `within` keeps the row in view; phones land on one canvas per swipe). Pinching goes in close, and back near 1 settles to 1. There is deliberately no second layout or setting. Ingredients drag out of the cloud (`onGrab`: pulled straight down on a phone, any way with a mouse; every other finger swipe scrolls the cloud, done by hand in `Cloud.tsx` because native panning drops a slanted swipe) and land where they're let go; a canvas's name opens its menu, where Make a different one adds another version beside it and keeps the first. Layering is two buttons (`lib/mix/stack.ts`): each step passes the next thing it actually touches, and stops at a solid background. `scripts/mix-selftest.ts` runs it for real (about 75¢ a cloud, 65¢ for a business's next one, 14¢ a piece).
- **Print orders** (`lib/print/orders/*`, `components/proof/*`, `/print/orders`, `/proof/[token]`, `/api/v1/print/*`) — the shared page between a printer and their customer, built to be offered to other printers (4over and the like). An order holds jobs; each job is its own `print_designs` row (`job_id` set, hidden from the design list) so every studio tool works on it, has its own token link, and links to the other jobs in its order. Customers approve, ask for changes with numbered marks, or send a new file until `lockAt`; after it the proof is final (`effectiveStatus` closes jobs lazily, `/api/cron/print-orders` sweeps hourly so the webhook fires on time). One API serves everyone: `/api/v1/print/*` takes a `kp_live_` key or the session, `ops.ts` is the single implementation behind REST and the MCP server (`/api/v1/print/mcp`), events are the timeline and the signed webhooks. Docs for outside developers live at `/print/developers` (public). PDF artwork is rasterized with `unpdf` + `@napi-rs/canvas`; big files go browser → Cloudinary directly (`/api/print/sign-artwork`). `scripts/print-orders-selftest.ts` runs it all end to end.
- **Made for you** (`lib/kan/madeForYou.ts`, `/api/cron/made`) — once a day within a weekly budget (`made_settings`), Kan suggests things from shares, Kanwatch reads and the Sprout Field, ranks and routes them with Gemini Decision (`lib/ai/decide.ts`), and builds the best with Gemini 4 Neon into the Made for you channel. Keep/toss in Kan City feeds the next pick.
- **Games** — `/catlife`, `/rescue`, `/pickleball`, `/volleyball` and `/soccer` (family court games on one shared engine in `app/pickleball/`; a sport plugs in through `sport.ts`; see the READMEs in each folder). Each game, plus `/mow`, has a plot in Kan City's Game Park (`components/kan/city/games.ts`), an island off the east edge. Personal side projects for the user's family, not Kanthink features. Leave them alone unless asked directly.

`app/prototypes` holds live UI experiments. Nothing in there ships.

## Testing

`npm test` runs vitest (`tests/`). The suite is small but load-bearing — it guards schema
migrations, product-update prompt rules, and a good chunk of shroom behavior. Run it before
you deploy.

## Instruction Intelligence

The AI is primarily a clarity engine, not just a generator. Its job is to observe how channels are used, infer purpose, and help users clarify and evolve that purpose over time.

### Core Mechanisms

1. **Questions as first-class objects**
   - AI generates clarifying questions based on observed usage patterns
   - Questions appear in channel settings near instructions
   - Each question has a "Why am I being asked this?" context tooltip
   - User can answer, dismiss, or ignore

2. **Instruction refinement**
   - AI can propose changes to channel instructions
   - Changes require user approval (diff view with Apply/Dismiss)
   - Prefer accumulating clarity by appending/refining, not constant rewrites
   - All changes logged in revision history with rollback capability

3. **Drift detection**
   - If channel usage diverges from stated purpose, surface gentle suggestions
   - No hard errors - boards can be playful and messy

4. **Suggestion modes**
   - Off: No AI analysis (default for new users)
   - Manual: "Analyze channel" button in settings
   - Daily: Background analysis runs overnight, surfaces questions next day

### UI Indicators

- Gear icon in channel header shows dot when pending questions exist
- Settings page shows Questions section below instructions
- History section (collapsible) shows instruction revisions

## CRITICAL: Deployment (git push does NOT deploy)

**`git push` only updates GitHub history.** Vercel's "Ignored Build Step" is set to
"Don't build anything", so pushing does not put anything on the live site. If you push and
walk away, you have not shipped.

Deploys happen **only** via the CLI, and only when the user asks for one:

```bash
vercel deploy --prod --yes
```

The user signals this with a reusable **Deploy card** (id: `deploy-toggle`) dragged into
"Do these". See `.claude/commands/kan.md` for the full deploy-card protocol. If no Deploy
card is present, do not deploy — commit and push, and say plainly that the work is on
GitHub but not live.

After a deploy completes, say **"Deployed"**.

## Working rules for Claude Code
- Ask one clarifying question only when truly blocked; otherwise pick sensible defaults.
- Prefer building small vertical slices end-to-end.
- Keep dependencies minimal.
- Keep the UI clean and fast.

## CRITICAL: Database Schema Changes (DO NOT SKIP MIGRATIONS)

When adding columns to any table in `lib/db/schema.ts`, you **MUST** also add a corresponding `ALTER TABLE` statement to `lib/db/migrations.mjs`. The Turso database is not auto-migrated — Drizzle generates explicit column lists in SELECT queries, so missing columns crash ALL queries on that table.

**Checklist for every schema change:**
1. Add column to `lib/db/schema.ts`
2. Add `ALTER TABLE <table> ADD <column> <type> [DEFAULT <value>]` to the `ALTER_STATEMENTS` array in `lib/db/migrations.mjs`
3. Run `npm test` — the schema migration guard fails if step 2 was missed

That's it. You do **not** need to touch `ensure-schema.ts` or add `ensureSchema()` calls to routes.

### How migrations run

`lib/db/migrations.mjs` is the single source of truth for all DDL. Two things consume it:

- **`scripts/migrate.mjs`** — the real mechanism. Wired into `npm run build`, so Vercel applies migrations *before* the new deployment serves traffic. It fails the build if a migration errors, or if any migrated column is missing afterwards.
- **`ensureSchema()`** — a fallback for local dev and drifted databases. It runs at request time.

**Why the deploy step exists:** `auth()` uses a database session strategy, so it reads the `users` table, and in almost every route `auth()` runs *before* `ensureSchema()`. Request-time migration therefore had a cold-start window where Drizzle SELECTed a column that didn't exist yet, breaking every query on the table. Migrating before traffic arrives removes the race. Don't move migration back to request time.

## CRITICAL: Mobile Drag-and-Drop (DO NOT BREAK)

The Kanban card drag-drop uses `@dnd-kit` with specific configuration that **must not change**:

### Sensors (Board.tsx)
- **MouseSensor** for desktop (distance: 8px to activate)
- **TouchSensor** for mobile (250ms long-press to activate)
- **DO NOT use PointerSensor** - it responds to touch-synthesized pointer events and hijacks touch, breaking mobile scroll

### Card CSS (Card.tsx)
- `touch-manipulation` when not dragging (allows scroll in any direction)
- `touch-none` when isDragging (prevents scroll interference during drag)

### Mobile behavior
- Swipe = scroll (horizontal or vertical)
- Long-press 250ms = drag activates

### Why this matters
PointerSensor + touch-manipulation = broken (drag activates on swipe, can't scroll)
PointerSensor + touch-none = broken (can't scroll at all)
MouseSensor + TouchSensor + touch-manipulation = works (proper long-press to drag)

## Bug/Feature Workflow

The user logs bugs and features as cards from their phone, into the **Work** channel. Use the
`/kan` slash command to read and implement them — see `.claude/commands/kan.md` for the full
workflow, including the deploy-card protocol.

The driver script is `scripts/kan.ts` (list / `--move` / `--note` / `--tag` / `--untag` /
`--create`, plus `--channel` to point it at another channel).

## System Log (product updates)

`lib/productUpdates.ts` is the changelog. It feeds two things: the `/system-log` page, and Kan's own knowledge — the most recent entries are injected into the system prompt on every AI surface, so Kan can answer "what's new?" in chat and in voice.

**After shipping, ask one question: would someone who read nothing else behave differently tomorrow?** If yes, add an entry. If no, don't. That is the whole test.

Add an entry for:
- A new capability, or a new surface to work in
- A changed default that alters how something behaves
- A workflow that was broken or missing and now works

Do **not** add an entry for:
- Visual polish, copy tweaks, refactors, perf work, dependency bumps
- Bug fixes in paths nobody hit, or fixes to something shipped the same day
- Prototypes and anything behind `/prototypes` — those aren't shipped
- Internal work with no user-visible surface (migrations, logging, tests, error handling)

Most commits do not earn an entry. A short list people trust beats a long one they skim — when unsure, leave it out.

### Writing an entry

```ts
{
  id: 'stable-kebab-case-id',   // permanent — see below
  date: '2026-07-31',           // ISO date it reached users, not the commit date
  kind: 'capability',           // capability | workflow | automation | fix
  title: 'Short, in plain language',
  body: 'One or two sentences: what changed, and what it lets you do now.',
}
```

- **Newest first.** Add to the top of the array.
- **`id` is permanent.** The "seen" marker is stored against it, so editing an existing id re-surfaces that entry to everyone. Never reuse or rewrite one.
- Write the `title` and `body` for the user, not the changelog. Say what they can now do, not what was refactored.
- Kan is given the most recent 8 entries; everything older lives on `/system-log` only. That cap exists because this rides along on every AI turn — keep entries tight.

### Kan's use of it

Kan treats the list as reference material only and must never raise it unprompted — no announcing, teasing or steering conversation toward what's new. This matters most in voice mode, where a chatty model will otherwise turn a conversation into a changelog reading. The prompt in `buildProductUpdateContext()` enforces this, and `tests/product-updates.test.ts` guards it. If you edit that prompt, keep the "do not raise unprompted" block.
