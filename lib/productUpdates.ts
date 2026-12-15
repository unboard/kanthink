/**
 * Noteworthy Kanthink updates.
 *
 * The filter is editorial, and deliberately so: an entry earns a place here only if it
 * changes how someone works. The test is whether a user who read nothing else would
 * behave differently tomorrow — a new capability, a new surface, a changed default, a
 * fixed workflow they'd given up on.
 *
 * Do NOT add: visual polish, copy tweaks, refactors, perf work, dependency bumps, or
 * bug fixes in code paths nobody hit. Those are why most changelogs go unread. If
 * you're unsure, leave it out — a short list people trust beats a long one they skim.
 *
 * Newest first. `id` is permanent: the "seen" marker is stored against it, so editing
 * an existing id re-surfaces that entry to everyone.
 */

export type ProductUpdateKind = 'capability' | 'workflow' | 'automation' | 'fix';

export interface ProductUpdate {
  id: string;
  /** ISO date (YYYY-MM-DD) the change reached users. */
  date: string;
  kind: ProductUpdateKind;
  title: string;
  /** One or two sentences: what changed, and what it lets you do now. */
  body: string;
}

export const PRODUCT_UPDATE_KIND_LABELS: Record<ProductUpdateKind, string> = {
  capability: 'New',
  workflow: 'Workflow',
  automation: 'Automation',
  fix: 'Fixed',
};

export const PRODUCT_UPDATES: ProductUpdate[] = [
  {
    id: 'the-mix-themes-and-logo-colors',
    date: '2026-12-14',
    kind: 'capability',
    title: 'The Mix: color themes, Surprise me, and your logo in any colors',
    body: 'Tap the color dots under your words for themes that suit them, a Surprise me that follows what you wrote, or any color at all, with the pixels showing each one. On a design, tap your logo and Logo to print it in the mix’s colors, one color or white, change its colors one by one, or switch to another version of it.',
  },
  {
    id: 'the-mix-colors-for-this-one',
    date: '2026-12-14',
    kind: 'capability',
    title: 'The Mix: give one mix its own colors',
    body: 'Mixes use your business’s colors unless you say otherwise. Write “breast cancer awareness” or “in teal and gold” and the pixels change as you type, then the ingredients and designs follow. Tap the color dots to change them or go back to yours.',
  },
  {
    id: 'the-mix-businesses-and-fills',
    date: '2026-12-14',
    kind: 'capability',
    title: 'The Mix: a home for each business, and far more to make',
    body: 'Pick a business and start its next mix: the best ingredients carry over and get dressed for Christmas, a sale or an event. Ingredients now come made in several ways, any shape or words can be filled with a pattern or picture, and there are 46 more print products, from menus and tickets to banners and labels.',
  },
  {
    id: 'the-mix-reads-websites-better',
    date: '2026-12-14',
    kind: 'fix',
    title: 'The Mix reads your website with a better eye',
    body: 'Give The Mix a website and it finds the logo and brand colors far more often, and keeps only photos worth printing. If a site came up empty before, try it again.',
  },
  {
    id: 'the-mix-make-one-like-this',
    date: '2026-12-13',
    kind: 'capability',
    title: 'The Mix: snap something you like and get your own version',
    body: 'Add a picture of a flyer, sign or menu to a mix and it makes new designs that work the same way, in your colors, type and words. You can still take just the ingredients, or use the picture as it is. The start screen is new too.',
  },
  {
    id: 'the-mix-one-row',
    date: '2026-12-12',
    kind: 'workflow',
    title: 'The Mix: one row of designs, and ingredients you can drag',
    body: 'Your designs now sit side by side, so you just swipe left and right. Drag any ingredient onto a design, or tap a design’s name to make a different version next to it. Tap anything on a design to move it behind or in front of what it touches.',
  },
  {
    id: 'the-mix-type-in-place',
    date: '2026-12-12',
    kind: 'workflow',
    title: 'Type right on your designs in The Mix',
    body: 'Tap words on a piece, then tap again and type where the cursor is. The full-screen button floats your ingredients up out of the way so the whole screen is for editing; tap them to bring them back.',
  },
  {
    id: 'the-mix-harvest',
    date: '2026-12-12',
    kind: 'capability',
    title: 'The Mix learns your brand and collects your photos',
    body: 'Give The Mix your website once and every mix starts with your logo, colors and words. Take photos of things you like on your phone and they’re waiting on your laptop, ready to be cut out and designed with. Mixes now follow your account.',
  },
  {
    id: 'the-mix',
    date: '2026-12-12',
    kind: 'capability',
    title: 'The Mix: one prompt, a whole marketing pack',
    body: 'Say what you’re promoting and get a cloud of about 65 matching ingredients, then postcards, signs, stories and ads each made from them in their own way. Open it at /mix or from the print studio.',
  },
  {
    id: 'theater-build-and-costs',
    date: '2026-12-11',
    kind: 'capability',
    title: 'The Theater shows what videos cost, and Astra can build them',
    body: 'Pick which model writes and which films, see the price before you make a video and what it cost after, with a monthly total. "Build it" has GPT-6.3 Astra make the video as animation code your browser records: about 17\u00a2 vs about 70\u00a2 for 10s of Omni footage.',
  },
  {
    id: 'the-theater',
    date: '2026-12-11',
    kind: 'capability',
    title: 'The Theater: make videos in Kan City',
    body: 'A new theater in Central Park (or /theater). Say what the video is, GPT-6.3 Astra writes the shot, Gemini Omni films a 5–15 second clip with sound; change the shot and film it again any time.',
  },
  {
    id: 'kan-makes-videos-and-uses-named-models',
    date: '2026-12-11',
    kind: 'capability',
    title: 'Kan makes videos, and uses the model you name',
    body: 'Ask Kan for a video and it makes a 3–15 second clip with sound (Gemini Omni) that plays right in the chat. Say "use GPT-6.3 Astra to write…" and that model writes it.',
  },
  {
    id: 'share-build-with-model',
    date: '2026-12-11',
    kind: 'capability',
    title: 'Pick the model when you share to make or recreate',
    body: 'The share sheet has a Build with choice under the effort buttons, and a recreation now takes its look from what you shared instead of inventing a new one.',
  },
  {
    id: 'gpt-6-3-astra',
    date: '2026-12-11',
    kind: 'capability',
    title: 'GPT-6.3 Astra is in the model pickers',
    body: 'OpenAI’s newest model replaces GPT-6.2 Astra at the same price; anything set to 6.2 Astra now uses 6.3.',
  },
  {
    id: 'apps-design-their-own-look',
    date: '2026-12-11',
    kind: 'capability',
    title: 'New apps get a look of their own',
    body: 'A new app’s first build now designs its own look: fonts, colors, layout and motion chosen for what it is, and steered away from your recent apps, so they stop all looking alike.',
  },
  {
    id: 'app-edit-and-menu',
    date: '2026-12-11',
    kind: 'workflow',
    title: 'Edit and ⋯ on every app',
    body: 'An open app now has one bar: Edit opens the drawer where you say what to change (it was “Change this app”), and ⋯ holds Publish, Restart, App settings, the public link, its card and Delete.',
  },
  {
    id: 'print-canvas',
    date: '2026-12-08',
    kind: 'capability',
    title: 'Canvas: an infinite board for making print art',
    body: 'Print studio → Canvas is a blank board where you make images, drop in your logo or photos and use them as references, then change, lift a thing off, paint over a part, split into layers, cut out, upscale to 8K or turn into live-type SVG. Every result lands next to what it came from, and several can draw at once.',
  },
  {
    id: 'print-layers-nano-banana-3',
    date: '2026-12-08',
    kind: 'capability',
    title: 'Print designs in layers, on Nano Banana 3',
    body: 'Print studio → Layers pitches four very different ideas for your piece; pick one and it splits into background, picture and words, so changing the words or swapping the photo redraws only that piece. Drag pieces around, carry them onto other products, make a 4K–8K print file, or design in live type where edits are free.',
  },
  {
    id: 'change-app-drawer-thinking',
    date: '2026-12-02',
    kind: 'capability',
    title: 'Change an app and watch Kan work it out',
    body: 'Change this app opens a drawer over the app: the app’s thread, each step of the build with Kan’s reasoning under it, and the model it builds with. A change now stays on the model that built the app unless you pick another.',
  },
  {
    id: 'change-app-survives-phone',
    date: '2026-11-25',
    kind: 'fix',
    title: 'Big app changes finish from your phone',
    body: 'Change this app now runs the build in the background, so you can lock your phone and come back to it finished, or to the real reason it failed. Big rewrites of large apps no longer get cut off partway.',
  },
  {
    id: 'app-fixes-open-and-publish',
    date: '2026-11-24',
    kind: 'fix',
    title: 'Open and publish an app’s newest version from Kan',
    body: 'When Kan looks at an app, the line under its reply has an Open button for the newest build, and that page has a Publish button when the public link is behind. Ask Kan to publish and it puts the fix live. Apps no longer crash on an icon name they don’t recognize.',
  },
  {
    id: 'kan-city-game-park',
    date: '2026-11-24',
    kind: 'capability',
    title: 'A Game Park in Kan City',
    body: 'Off the east edge of Kan City, across a short road, the Game Park has a plot for each family game: a striped lawn for Clean Cut, a sand court for Volleyball, a court for Pickleball and a cat meadow for Whisker Wilds. Tap one, or walk up and press Play, to open the game.',
  },
  {
    id: 'volleyball-and-court-upgrade',
    date: '2026-11-24',
    kind: 'capability',
    title: 'Volleyball, new venues and phone play for the court games',
    body: 'There is a volleyball game at /volleyball: one button bumps, sets, spikes and blocks, with super spikes when you get hot. It and pickleball now share the same players (rebuilt as full 3D people), four places to play (park, beach, arena, rooftop) and on-screen touch controls for phones.',
  },
  {
    id: 'pickleball-family-doubles',
    date: '2026-11-23',
    kind: 'capability',
    title: 'Pickleball: doubles, your own players, and catching fire',
    body: 'Pickleball at /pickleball is now an arcade doubles game: everyone makes a character of themselves, picks a play style, and builds heat until they catch fire. Play on one computer with a shared keyboard or gamepads, or online with a room code; bots fill empty spots.',
  },
  {
    id: 'made-for-you',
    date: '2026-11-23',
    kind: 'automation',
    title: 'Kan makes things for you on its own',
    body: 'Once a day, within a weekly budget you set ($3 to start), Kan picks something from what you share, say and read that would help you learn, earn or have fun, builds it with Gemini 4 Neon, and leaves it in Made for you in Kan City. Keep it or toss it and Kan learns.',
  },
  {
    id: 'small-game-skill',
    date: '2026-11-23',
    kind: 'capability',
    title: 'Small games come out playable',
    body: 'Ask for a quick one-tap game (hop, stack, throw, dodge) and it is built on a game kit: animated stick figures, sound, effects, phone and laptop controls, and a bot that plays it to check runs last and get harder.',
  },
  {
    id: 'gemini-4-gpt-6-2-models',
    date: '2026-11-21',
    kind: 'capability',
    title: 'Gemini 4 and GPT-6.2 models',
    body: 'Gemini 4 Neon, Carbon and Hydrogen and GPT-6.2 Astra and Sol are in every model picker; retiring models switch to their successors on their own. The pricier ones are only used when you ask for them.',
  },
  {
    id: 'shares-read-the-source',
    date: '2026-11-21',
    kind: 'fix',
    title: 'Kan reads what you share before acting on it',
    body: 'Kan now follows the links, reads the page and reads GitHub repos before deciding, and what you write about a share is what it does. Asks to make something part of Kanthink go to Claude Code, and Kan tells you if that has to wait.',
  },
  {
    id: 'share-says-why',
    date: '2026-11-19',
    kind: 'workflow',
    title: 'Say why you’re sharing something',
    body: 'Sharing to Kanthink now asks why: keep it in your brain, make something like it, recreate it, or understand it. Making asks how much effort and can send you a brief first; learning can email Kan’s take and make an explainer.',
  },
  {
    id: 'market-change-apps-canvas',
    date: '2026-11-19',
    kind: 'capability',
    title: 'The Market, and changing an app where you play it',
    body: 'Your apps live in the Market now, each in a shop built for what it does, with balloons on anything new. Open an app full screen and press Change this app to describe a change (with screenshots). Canvas apps are built on one polished infinite canvas.',
  },
  {
    id: 'kan-chat-edits-apps-and-images',
    date: '2026-11-19',
    kind: 'workflow',
    title: 'Change any app by asking Kan, with images',
    body: 'In Kan City, tell Kan what to change in one of your apps and it rebuilds it; the update lands in the chat with the link. Attach, paste or drop images into Kan’s chat box to show what you mean.',
  },
  {
    id: 'shares-get-answered',
    date: '2026-11-19',
    kind: 'capability',
    title: 'Every share gets something back',
    body: 'Share a tool or app and Kan makes you your own working version to play with; share an article and Kan tells you the one idea worth taking from it. No more plans to approve: Kan files things quietly.',
  },
  {
    id: 'studio-sparks-from-your-interests',
    date: '2026-10-23',
    kind: 'automation',
    title: 'Sparks come from what you read and save',
    body: 'Each morning the Studio turns your Kanwatch reads, bookmarks, boards and where your hours go into three money ideas, each showing what set it off, why you, a price to test and a first move as tasks. Ideas already moving get one nudge a morning: share the test page (with the post written), build it once people reserve, ship it, or drop it.',
  },
  {
    id: 'print-products-from-templates',
    date: '2026-10-09',
    kind: 'capability',
    title: 'Add a print product from a printer’s template',
    body: 'In the print studio, choose From a template when starting a design and upload the printer’s guide (PDF or image, one or two sides) with any notes. Kan reads the size, bleed, folds and what each panel is — fold-in, back, cover — and traces any die-cut shape, tabs and slots included, so you can check it, save it to your sizes, and every design on it knows its shape and which panel is the cover.',
  },
  {
    id: 'print-markup-exact-moves',
    date: '2026-10-07',
    kind: 'fix',
    title: 'Marked-up moves in print now land where you point',
    body: 'In the print studio, a mark that says to move something — “center this in the box”, an arrow pointing down, “centered between the line above and the bar” — now moves exactly that text to exactly that spot, without redrawing the rest of the design. Other marks on the page are still handled as before.',
  },
  {
    id: 'print-orders-proof-pages',
    date: '2026-10-06',
    kind: 'capability',
    title: 'Print orders with a shared proof page for each item',
    body: 'Print studio → Orders: every item in an order gets a page you and your customer share. You fix the artwork in one click (fit to the product, fix print issues, sharpen) and send the proof; they approve or mark up what to change before the deadline. Orders can also come in from other systems through an API, webhooks or MCP.',
  },
  {
    id: 'print-markup-notes',
    date: '2026-10-05',
    kind: 'capability',
    title: 'Mark up a print design with numbered notes',
    body: 'In the print studio, draw, arrow, circle or box anything on a page. Each mark gets a number and its own note, and Apply sends them all as one change. Marks stay with the page, so you can show them over the new version to check each one landed. GPT-Image 2.5 Sunburst is now the default model.',
  },
  {
    id: 'print-recreate-a-design',
    date: '2026-10-05',
    kind: 'capability',
    title: 'Recreate a design on any print product',
    body: 'In the print studio, Recreate a design takes a finished piece and rebuilds it on the product you picked, with every word kept and everything refitted to its size, bleed and die-cut. Images you add there stay with that design and no longer go into your brand kit. Door hangers now come with square or rounded corners.',
  },
  {
    id: 'app-orders-and-payment-check',
    date: '2026-10-03',
    kind: 'capability',
    title: 'Apps can sell items, and Kan checks every payment flow',
    body: 'Choose Items under Access and an app becomes a shop. Each Buy goes straight to Stripe checkout, buyers come back to a real confirmation, and orders land in Settings for you to fulfill. Kan checks that each app takes payment the way its settings say, and fixes it in one click.',
  },
  {
    id: 'app-styles',
    date: '2026-10-02',
    kind: 'capability',
    title: 'Every app gets its own look',
    body: 'Kan picks a look for each new app (Ledger for bills, Newsprint for puzzles, and so on) and builds it with a proper component kit. The Style tab lets you change colors, type, corners and logo instantly, and run Polish, Bolder or Quieter passes.',
  },
  {
    id: 'shrooms-learn-from-reasons-only',
    date: '2026-09-30',
    kind: 'automation',
    title: 'Shrooms only learn from rejections that say why',
    body: 'Rejecting a card with no reason — including Reject all — no longer teaches the shroom to avoid it. Give a reason or a note to teach it, and clear a shroom’s learned log from its settings after you rework it.',
  },
  {
    id: 'ask-kan-after-sending',
    date: '2026-09-30',
    kind: 'workflow',
    title: 'Forgot to @kan? Tap Ask Kan',
    body: 'If your latest message in a card, task or app thread wasn’t addressed to Kan, an Ask Kan button appears under it — one tap and he replies, no retyping.',
  },
  {
    id: 'channels-designed-from-your-brief',
    date: '2026-09-30',
    kind: 'workflow',
    title: 'Channels made in chat or voice follow your whole brief',
    body: "Describe a channel to Kan and it's designed from everything you said — instructions, columns and shrooms — instead of a template. Shrooms now also follow the channel's instructions, and you can ask Kan to add to a channel's instructions later.",
  },
  {
    id: 'claude-models',
    date: '2026-09-25',
    kind: 'capability',
    title: 'Claude models, for chat and for building apps',
    body: 'Add an Anthropic key in Settings to pick Claude Fable 5.1, Opus 5.5, Sonnet 5 or Haiku 4.5 — for Kan in chat, or in the model picker when building an app.',
  },
  {
    id: 'app-thread-full-replies',
    date: '2026-09-25',
    kind: 'fix',
    title: 'Kan finishes his thoughts in app threads',
    body: 'Replies in an app\'s thread were being cut off partway through. Kan now answers in full there, and if a reply ever does run out it says so, so you can ask him to continue.',
  },
  {
    id: 'shrooms-screen-against-rejections',
    date: '2026-09-24',
    kind: 'automation',
    title: 'Shrooms stop repeating what you rejected',
    body: 'A shroom that makes cards now drafts a few extra and holds back any that look like cards you have rejected before, including for the reasons you gave, so only the best of them reach review. The notification says how many were held back.',
  },
  {
    id: 'kan-knows-which-card-you-mean',
    date: '2026-09-24',
    kind: 'capability',
    title: 'Kan knows which card you mean',
    body: 'In voice and chat, Kan works out which card you are talking about even from a nickname, a misheard word or "it", and reads that card in full before answering. When two cards could fit, it asks which one instead of guessing.',
  },
  {
    id: 'kan-can-see-your-apps',
    date: '2026-09-19',
    kind: 'capability',
    title: 'Ask Kan about an app out loud',
    body: 'In voice mode Kan can now read an app built on a card — whether it is a draft, published or taken down, which version is live, whether your draft has changes nobody has seen, and the app\'s own thread. Drafts included, which is where most of the work happens. Reading a card out loud mentions what was built from it too.',
  },
  {
    id: 'apps-can-hand-you-a-file',
    date: '2026-09-19',
    kind: 'fix',
    title: 'Apps can give you the file they made',
    body: 'Download buttons now work — a logo, a CSV, a JSON export — on desktop and on a phone. The frame was blocking every download without saying so, and Kan had started calling it an unsupported feature and offering right-click instructions instead. Ask for an export and you get one.',
  },
  {
    id: 'app-status-and-versions',
    date: '2026-09-18',
    kind: 'workflow',
    title: 'Take an app down, and choose which version is live',
    body: 'An app is now Draft, Published or Unpublished, set from the release panel — unpublishing closes the link but keeps the release, so putting it back serves the same app on the same link. Every release has a Preview button, so you can open an old version before deciding to make it live. Publishing a change after a build also works now: the panel no longer claims your draft is up to date when it is not.',
  },
  {
    id: 'charge-for-an-action',
    date: '2026-09-18',
    kind: 'capability',
    title: 'Charge for one action instead of the whole app',
    body: "A paid app can now be free to open, with the price attached to whatever you decide is worth paying for — exporting, generating, a run of free tries before it asks. Pick \"An action inside\" when you set the price, then tell Kan which action costs money and it wires the button up.",
  },
  {
    id: 'pick-your-image-model',
    date: '2026-09-16',
    kind: 'capability',
    title: 'Pick what Kan draws with — including transparent backgrounds',
    body: 'Settings → AI now has an image model, and the picker in chat can override it for one message. The OpenAI models can cut the background out, so asking for a sticker or an icon gives you a real transparent PNG rather than a subject on a painted backdrop. Apps you build can use it too.',
  },
  {
    id: 'openai-live-voice',
    date: '2026-09-16',
    kind: 'capability',
    title: 'A second voice for voice mode',
    body: 'The gear in voice mode now lets you run the conversation on OpenAI Live instead of Gemini, with its own set of voices. Everything else works the same — same tools, same cards, same history — except web search, which stays on Gemini.',
  },
  {
    id: 'apps-remember-their-customers',
    date: '2026-09-14',
    kind: 'capability',
    title: 'Your apps can remember the people who use them',
    body: "Published apps now save each person's own work against the email they sign in with, so they can carry on from another device — and nobody else can read it. Kan builds this in automatically, and publishing a new version leaves every customer's work where it was.",
  },
  {
    id: 'kan-reads-app-audience',
    date: '2026-09-11',
    kind: 'capability',
    title: 'Ask Kan how a published app is doing',
    body: 'Kan can now read the audience of any app you publish \u2014 how many people opened it, who paid, what was collected, and whether anyone is waiting on a reply. Ask in chat or out loud: "how is Lennon\u2019s Cat Math going?". It is read-only, so Kan can tell you someone is waiting but cannot answer them for you.',
  },
  {
    id: 'keys-per-provider-and-model-picker',
    date: '2026-09-11',
    kind: 'capability',
    title: 'Hold both API keys, and choose what runs where',
    body: 'Settings \u2192 AI now takes an OpenAI key and a Gemini key at the same time, so a model choice is no longer limited to whichever single key you saved. One default model governs everything; underneath it, chat, automations and the app builder can each be given something different if you want. The app builder can now build on GPT as well as Gemini, and the newest models from both providers are in the picker.',
  },
  {
    id: 'app-directory',
    date: '2026-09-11',
    kind: 'capability',
    title: 'Every app you have built, in one place',
    body: 'Apps has its own page in the left rail. Everything you have built across every board, as a grid you can search, filter by channel and sort — with Play and Edit as separate buttons, and apps from the same card ringed together so you can see them as a set. Give one a thumbnail from its tile or its Settings tab; the house style lives in Settings → Apps, so a whole shelf comes out looking related.',
  },
  {
    id: 'publish-and-sell-apps',
    date: '2026-09-11',
    kind: 'capability',
    title: 'Publish your apps on one page, and charge for them if you want',
    body: 'Pick an address in Settings → Apps and your published apps get a public page anyone can visit. Any app can carry a price — one-time, monthly or yearly — and buyers get in with just an email, no Kanthink account. The People tab on an app shows who has opened it and who paid, and a Feedback button inside every published app puts what they say straight into the thread the next build reads.',
  },
  {
    id: 'kan-reads-more-of-a-card',
    date: '2026-09-10',
    kind: 'fix',
    title: 'Kan reads the whole card, not just the last few messages',
    body: 'Card and channel chat were being given only the last ten messages, so an instruction from earlier in a thread could be sitting on screen while Kan answered without it. The window is now four times longer and the card summary rides along, so a long-running card keeps its brief. The first app built from a card reads more of that card too.',
  },
  {
    id: 'shrooms-learn-from-their-own-rejections',
    date: '2026-09-10',
    kind: 'automation',
    title: 'A shroom now learns only from its own rejections',
    body: 'Rejecting a generated card with a reason teaches the shroom that made it. That history was being read channel-wide, so on a busy board one shroom could be taught another shroom\'s lessons while its own dropped off the list. Each shroom now reads its own record first, which is the same list its "What we\'ve learned" panel shows.',
  },
  {
    id: 'apps-are-card-artifacts',
    date: '2026-09-03',
    kind: 'capability',
    title: 'Apps now hang off a card, and you can have more than one',
    body: 'An app is an artifact of a card, listed under its tasks, instead of the card itself becoming a playground. Each app has its own drawer and its own thread — the card it was built from stays pinned at the top — so you can talk through an idea without touching the code, then press Update app when you want the whole conversation built. The model picker is back in that composer.',
  },
  {
    id: 'voice-transcripts-and-real-channels',
    date: '2026-08-25',
    kind: 'capability',
    title: 'Voice conversations are kept, and voice-made channels are real ones',
    body: 'What you and Kan say in voice mode is now transcribed live and saved to your conversation history when the session ends. Asking Kan for a channel by voice now builds the same thing the app would — columns that fit the purpose and starter shrooms, switched off until you enable them.',
  },
  {
    id: 'playground-apps-from-cards',
    date: '2026-08-24',
    kind: 'capability',
    title: 'Build an app from any card',
    body: 'Open a card’s Playground tab and Kan builds a working app from what the card’s thread says, then lets you refine it there. Apps can pull in real libraries now — three.js, d3, anything on npm or a GitHub repo — and a shroom can run the same build automatically.',
  },
  {
    id: 'record-survives-tab-switch',
    date: '2026-08-18',
    kind: 'fix',
    title: 'Recordings no longer freeze when you switch to the window you shared',
    body: 'Kan Record captured a still image for any take where you left the studio tab to work in the window you were sharing — which is most of them. It now keeps capturing while the tab is in the background, and warns you during the take if frames ever stop arriving instead of letting you find out on playback.',
  },
  {
    id: 'shroom-map',
    date: '2026-08-16',
    kind: 'capability',
    title: 'See the shape of your automations',
    body: 'A map of your shrooms — one per board, and one showing every board at once. Color says how each one starts: watching a column, on a schedule, or only when you run it. Lines show what feeds what, and a line turns red when the shroom downstream needs more cards than the one upstream can produce, which you could previously only discover by running it. Drag from a shroom\'s right dot onto another to chain them, or onto empty space to unchain.',
  },
  {
    id: 'shrooms-portable-scope-and-capabilities',
    date: '2026-08-16',
    kind: 'capability',
    title: 'Shrooms are portable now — write what to do, not which cards',
    body: 'A shroom no longer guesses what it may do by scanning its own instructions for words like "task" or "label", which is why "break this into steps" used to produce nothing. Tasks, tags, properties and assignment are settings you can see and change, and a shroom can declare it needs more than one card so a run that makes no sense is refused with a reason instead of quietly doing something odd. Write instructions about the card, not the column — the column is already a setting, and the same shroom now runs correctly from a thread, a selection, or a schedule.',
  },
  {
    id: 'slash-shrooms-in-card-thread',
    date: '2026-08-15',
    kind: 'workflow',
    title: 'Type / in a card thread to reach for a shroom',
    body: 'Start a message with a slash and you get a command list; /shrooms then lists the channel\'s shrooms. Picking one drops it into the thread as a card you can run on this card, open, or remove — without leaving the conversation. A shroom that can\'t act on a single card says so in a sentence instead of running and doing nothing.',
  },
  {
    id: 'shroom-web-ability',
    date: '2026-08-15',
    kind: 'capability',
    title: 'Shrooms can be sent to the web on purpose',
    body: 'A shroom now has a Web setting — Auto, Always, or Off — plus an optional line saying what to look for. Before, research only happened if your instructions happened to mention links or articles; now you can ask for it outright, or switch it off. A report shroom with Web on becomes a research mission: it goes and looks something up, then writes what it found back to the board.',
  },
  {
    id: 'shroom-model-selection',
    date: '2026-08-15',
    kind: 'capability',
    title: 'Pick which model a shroom runs on',
    body: 'Each shroom can be pinned to a specific model in its advanced settings, listed by provider. Use a cheap fast model for a tidy-up shroom and your best one for the shroom that writes. It needs a key for that provider — without one, the run quietly falls back to your default rather than failing.',
  },
  {
    id: 'shroom-run-posts-to-card-thread',
    date: '2026-08-15',
    kind: 'workflow',
    title: 'Running a shroom on a card leaves a record on the card',
    body: 'Running a shroom against a card used to be silent — things changed and nothing said why. The shroom now appears in that card\'s thread, with Run again, Open and Delete on it, so the run is part of the card\'s history and the same shroom is one tap away.',
  },
  {
    id: 'shrooms-trigger-on-ai-made-cards',
    date: '2026-08-14',
    kind: 'automation',
    title: 'Automatic shrooms now fire on AI-made cards too',
    body: 'A card a shroom had generated could never set off an automatic shroom again — drag one into a watched column and nothing happened, silently. Any card you move now triggers whatever is watching that column; the only thing a shroom still skips is a card it created itself. Cards run this way also show a working indicator while it happens, and the board updates the moment it finishes.',
  },
  {
    id: 'playground-generation-headroom-and-honest-errors',
    date: '2026-08-13',
    kind: 'fix',
    title: 'Bigger playground apps, and errors that say what actually happened',
    body: 'Long generations had well under half the time they can now use, and apps that outgrew one response were cut off. Both have much more room. Failures also used to be reported as "took too long and timed out" no matter the real cause — you now get the actual reason, so a real timeout means a real timeout.',
  },
  {
    id: 'gemini-3-7-flash-in-playground',
    date: '2026-08-13',
    kind: 'capability',
    title: 'Gemini 3.7 Flash is available in the playground',
    body: 'Google\'s newest Flash model is in the model picker and in the settings list if you bring your own key. It is markedly better at building web layouts, and Auto now sends cosmetic edits to it instead of Gemini 3 Flash — so small visual tweaks should land right more often, in fewer tries.',
  },
  {
    id: 'shroom-settings-save-and-show-steps',
    date: '2026-08-10',
    kind: 'fix',
    title: 'Shroom settings save, and multi-step shrooms show all their steps',
    body: 'Changing when a shroom runs quietly saved the previous setting instead of the new one, so shrooms set to "when a card lands in" could still be sitting on manual — worth reopening yours to check. Shrooms that do more than one thing, like modify a card and then move it, now show the whole sequence in the drawer and on the board instead of just the first action.',
  },
  {
    id: 'mention-kan-to-get-a-reply',
    date: '2026-08-10',
    kind: 'workflow',
    title: 'Mention Kan when you want him to answer',
    body: 'The Note / Ask Kan toggle is gone. Kan replies when you put @kan in the message and stays out of it otherwise — type it, tap the @kan under the box, or pick him from the @ list, where he is always the first name. Data sources like @mixpanel now only appear on channels that have them connected.',
  },
  {
    id: 'record-pick-your-microphone',
    date: '2026-08-06',
    kind: 'fix',
    title: 'Pick your microphone before you record',
    body: 'The record studio now shows which mic it is using right under the screen and webcam buttons, with a level bar that moves when you talk and a picker for switching devices. Screen-only recordings previously captured no voice at all unless you had turned the webcam on first — that is fixed, and your mic choice is remembered.',
  },
  {
    id: 'open-cards-awaiting-approval',
    date: '2026-08-01',
    kind: 'workflow',
    title: 'Open a card before you approve it',
    body: 'Cards a shroom made now open like any other card, so you can read the whole thread, images and tasks before deciding. The approve and reject buttons move to the bottom of the card, and the quick buttons stay on the board for clearing a run without opening anything.',
  },
  {
    id: 'shrooms-handle-long-cards',
    date: '2026-08-01',
    kind: 'fix',
    title: 'Shrooms now finish on long cards',
    body: 'A shroom running over a long card — a pasted article, a full transcript — used to run out of room mid-answer and quietly record a run that changed nothing, taking its email with it. It now has room to finish, and if a run genuinely can\'t complete you get a notification saying so instead of silence.',
  },
  {
    id: 'ask-kan-whats-new',
    date: '2026-07-31',
    kind: 'capability',
    title: 'Ask Kan what has changed',
    body: 'Kan now knows what has shipped recently, so you can ask "what\'s new?" in chat or out loud in voice mode instead of hunting for a changelog. The full history lives on the system log page.',
  },
  {
    id: 'analytics-breakdowns-and-followups',
    date: '2026-07-31',
    kind: 'capability',
    title: 'Analytics breakdowns, and questions about the answer',
    body: 'Asking for something "by user" or "per category" now reliably returns a table rather than a single total, and you can keep asking about what came back — which order was largest, whose email is on it — without running the query again.',
  },
  {
    id: 'playground-card-tab',
    date: '2026-07-30',
    kind: 'workflow',
    title: 'Playground is now a tab on every card',
    body: 'Build a working app against any card without converting it into a playground first — it sits next to Thread, Tasks and Info, with Build/Preview and publish controls in one bar. It reads the card\'s thread and tasks, so requirements you already wrote down get used.',
  },
  {
    id: 'share-destinations-and-notes',
    date: '2026-07-30',
    kind: 'workflow',
    title: 'Choose where shares land, and add a note',
    body: 'Sharing a link to Kanthink now lets you pick the channel and column and attach a note about why you saved it. Set a default once and it applies from your phone and your desktop.',
  },
  {
    id: 'sticky-column-sort',
    date: '2026-07-30',
    kind: 'fix',
    title: 'Column sort order sticks',
    body: 'Sorting a column newest-first is now a saved rule rather than a one-time shuffle, so new cards — including shared bookmarks — land where you expect instead of at the bottom.',
  },
  {
    id: 'voice-session-history',
    date: '2026-07-30',
    kind: 'workflow',
    title: 'Voice conversations stay up after you stop',
    body: 'Ending an audio session keeps the window open as browsable history, so the cards and drafts it produced are still there to tap through instead of vanishing.',
  },
  {
    id: 'bookmark-shroom-summaries',
    date: '2026-07-24',
    kind: 'automation',
    title: 'Shrooms can work your shared bookmarks',
    body: 'A shroom watching your bookmark inbox now wakes on anything you share to it — summarizing the link, tying it into your other channels, and emailing you the digest without you opening the app.',
  },
];

/** The most recent update, or null when the list is empty. */
export function latestProductUpdate(): ProductUpdate | null {
  return PRODUCT_UPDATES[0] ?? null;
}

/**
 * The same list, written for Kan rather than for a panel.
 *
 * Kan is asked "what's new?" in conversation far more often than anyone opens a
 * changelog, so these belong in the prompt. Capped because this rides along on
 * every turn — recent entries are what people mean by "new"; older ones are on
 * the system log page.
 */
export function buildProductUpdateContext(limit = 8): string {
  const entries = PRODUCT_UPDATES.slice(0, limit);
  if (entries.length === 0) return '';

  const lines = entries.map((u) => {
    const label = PRODUCT_UPDATE_KIND_LABELS[u.kind];
    return `- [${u.date}] ${label}: ${u.title} — ${u.body}`;
  });

  return `\n\n## RECENT KANTHINK UPDATES (reference only — do not raise unprompted)

This is background knowledge for answering a question, not a topic to steer toward. Treat it like a manual on the shelf: consult it when asked, otherwise ignore it completely.

DO NOT:
- Open a conversation, or a reply, by mentioning what is new.
- Announce, tease, promote or recommend anything from this list on your own initiative.
- Circle back to it, or work it into an answer about something else.
- Treat a passing mention of a feature as an invitation to list related updates.

DO use it when the user actually asks — "what's new?", "what changed?", "what features were added?", "is X available yet?" — or when they hit a problem that one of these updates directly solves.

${lines.join('\n')}

When you are answering such a question:
- Lead with the ones that change what the user can do, not the fixes.
- Summarize conversationally; never read the list verbatim or recite dates unless asked.
- This list is not exhaustive and only covers recent notable changes. If asked about something not here, say you don't have it in your notes rather than guessing — the full history is on the system log page at /system-log.`;
}

/**
 * Updates newer than the last one the user acknowledged.
 *
 * Position-based rather than date-based: an unrecognized id (an entry that was removed,
 * or a marker from a future build) means we can't place the user in the list, so we
 * show nothing as unseen rather than dumping the whole history back on them.
 */
export function unseenProductUpdates(lastSeenId: string | null): ProductUpdate[] {
  if (!lastSeenId) return PRODUCT_UPDATES;
  const index = PRODUCT_UPDATES.findIndex((u) => u.id === lastSeenId);
  if (index === -1) return [];
  return PRODUCT_UPDATES.slice(0, index);
}
