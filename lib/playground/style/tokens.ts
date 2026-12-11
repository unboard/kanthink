import {
  DENSITIES,
  DEFAULT_LOOK,
  FACES,
  FONT_PAIRINGS,
  faceByFamily,
  LOOKS,
  PALETTES,
  RADII,
  fontsById,
  lookById,
  paletteById,
  type Density,
  type FontFace,
  type FontPairing,
  type Look,
  type Palette,
  type PaletteColors,
  type Radius,
} from './catalog'
import { bestText, contrast, fitForText, hexToOklch, hexToRgb, isHex, oklchToHex, rgbChannels, rgbToHex } from './color'

/**
 * An app's style: the choices, stored on the app, and everything derived from them.
 *
 * The choices are a handful of ids. Resolving them gives concrete colors, fonts and
 * a radius. Those are injected into the app's page at runtime as CSS variables and a
 * Tailwind config, and handed to the builder as a brief. Because the colors live in
 * variables rather than in the code, recoloring an app that was built with the
 * tokens is instant and costs nothing. No rebuild needed.
 */

export type AppStyle = {
  look: string
  /** A palette id, or 'brand' to build one from `brand`. */
  palette: string
  /**
   * Custom colors. `surface` is the page itself, when the builder (or the owner) chose
   * one: the rest of the neutrals are derived from it, so a sunny yellow page gets
   * yellowish cards rather than white boxes stuck on yellow.
   */
  brand?: { primary: string; highlight?: string | null; mode?: 'light' | 'dark'; surface?: string | null } | null
  fonts: string
  /**
   * Faces from the wider FACES list, chosen by the builder on an art-directed first
   * build. Overrides `fonts` while set; picking a pairing in the Style tab clears it.
   */
  faces?: { heading: string; body: string } | null
  /**
   * The art direction the builder wrote for this app on its first build: type, color,
   * layout, density and motion, in a paragraph. Every later build is held to it, the
   * way a look's direction holds an app built on a catalog look.
   */
  art?: string | null
  radius: Radius
  density: Density
  /** Build with the component kit rather than hand-rolling every control. */
  kit: boolean
  logoUrl?: string | null
  /** The owner's own words about how it should feel. */
  direction?: string | null
  /** Who made the current choice. Kan picks on the first build; anything you change is yours. */
  chosenBy: 'kan' | 'owner'
  /** Kan's reason, when Kan chose. */
  why?: string | null
}

export type ResolvedStyle = {
  style: AppStyle
  look: Look
  palette: Palette
  fonts: FontPairing
  radiusPx: number
  density: Density
}

const LIGHT_STATUS = { destructive: '#B42318', success: '#15803D', warning: '#B45309' }
const DARK_STATUS = { destructive: '#F87171', success: '#4ADE80', warning: '#FBBF24' }

/** A logo URL we are willing to interpolate into a page. https, and nothing that can break out of an attribute. */
export function safeImageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const url = value.trim()
  if (url.length > 600 || !/^https:\/\/[^\s"'<>()\\`]+$/.test(url)) return null
  return url
}

/** The default for an app that has never had one, given a look. */
export function styleForLook(lookId: string, chosenBy: AppStyle['chosenBy'] = 'kan', why?: string | null): AppStyle {
  const look = lookById(lookId) ?? lookById(DEFAULT_LOOK)!
  return {
    look: look.id,
    palette: look.palette,
    fonts: look.fonts,
    radius: look.radius,
    density: look.density,
    kit: true,
    logoUrl: null,
    direction: null,
    faces: null,
    art: null,
    chosenBy,
    why: why ?? null,
  }
}

/**
 * Anything claiming to be a style, made safe. Unknown ids fall back to the look's
 * defaults rather than failing, so a catalog change never breaks a stored app.
 * Returns null when there is nothing usable at all.
 */
export function normalizeStyle(input: unknown): AppStyle | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Record<string, unknown>
  const look = lookById(typeof raw.look === 'string' ? raw.look : null)
  if (!look) return null
  const base = styleForLook(look.id)

  const brandRaw = raw.brand && typeof raw.brand === 'object' ? (raw.brand as Record<string, unknown>) : null
  const brand = brandRaw && isHex(brandRaw.primary)
    ? {
        primary: String(brandRaw.primary).toUpperCase(),
        highlight: isHex(brandRaw.highlight) ? String(brandRaw.highlight).toUpperCase() : null,
        mode: brandRaw.mode === 'dark' ? ('dark' as const) : ('light' as const),
        surface: isHex(brandRaw.surface) ? String(brandRaw.surface).toUpperCase() : null,
      }
    : null

  const palette = raw.palette === 'brand' && brand
    ? 'brand'
    : paletteById(typeof raw.palette === 'string' ? raw.palette : null)?.id ?? base.palette

  const direction = typeof raw.direction === 'string' ? raw.direction.trim().slice(0, 400) : ''
  const why = typeof raw.why === 'string' ? raw.why.trim().slice(0, 300) : ''
  const art = typeof raw.art === 'string' ? raw.art.trim().slice(0, 1200) : ''
  const facesRaw = raw.faces && typeof raw.faces === 'object' ? (raw.faces as Record<string, unknown>) : null
  const heading = faceByFamily(typeof facesRaw?.heading === 'string' ? facesRaw.heading : null)
  const body = faceByFamily(typeof facesRaw?.body === 'string' ? facesRaw.body : null)

  return {
    look: look.id,
    palette,
    brand,
    fonts: fontsById(typeof raw.fonts === 'string' ? raw.fonts : null)?.id ?? base.fonts,
    radius: RADII.some((r) => r.id === raw.radius) ? (raw.radius as Radius) : base.radius,
    density: DENSITIES.some((d) => d.id === raw.density) ? (raw.density as Density) : base.density,
    kit: raw.kit !== false,
    logoUrl: safeImageUrl(raw.logoUrl),
    direction: direction || null,
    // Both or neither: a heading face with no body to go with it isn't a choice.
    faces: heading && body ? { heading: heading.family, body: body.family } : null,
    art: art || null,
    chosenBy: raw.chosenBy === 'owner' ? 'owner' : 'kan',
    why: why || null,
  }
}

/**
 * A full palette from one or two brand colors.
 *
 * The neutrals are tinted slightly toward the brand hue so the page feels like it
 * belongs to the color rather than sitting next to it. The brand color itself is
 * kept unless text on it would fail contrast, and then only its lightness moves.
 */
export function brandPalette(
  primary: string,
  highlight?: string | null,
  mode: 'light' | 'dark' = 'light',
  surface?: string | null,
): Palette {
  const { h } = hexToOklch(primary)
  const n = (l: number, c: number) => oklchToHex({ l, c, h })
  const neutrals = surface && isHex(surface)
    ? surfaceNeutrals(surface)
    : mode === 'light'
      ? { background: n(0.975, 0.006), card: '#FFFFFF', muted: n(0.945, 0.012), border: n(0.895, 0.014), foreground: n(0.22, 0.02), mutedForeground: n(0.48, 0.02) }
      : { background: n(0.17, 0.012), card: n(0.21, 0.014), muted: n(0.25, 0.016), border: n(0.31, 0.018), foreground: n(0.95, 0.008), mutedForeground: n(0.74, 0.02) }
  const pageMode: 'light' | 'dark' = surface && isHex(surface) ? (hexToOklch(neutrals.background).l < 0.55 ? 'dark' : 'light') : mode

  const mutedForeground = fitForText(neutrals.mutedForeground, neutrals.background)
  const primaryForeground = bestText(primary)
  const safePrimary = fitForText(primary, primaryForeground)

  const hiBase = highlight && isHex(highlight)
    ? highlight
    : oklchToHex({ l: pageMode === 'light' ? 0.7 : 0.78, c: 0.14, h: (h + 150) % 360 })
  const highlightForeground = bestText(hiBase)
  const safeHighlight = fitForText(hiBase, highlightForeground)

  return {
    id: 'brand',
    name: 'Your colors',
    mode: pageMode,
    colors: {
      ...neutrals,
      mutedForeground,
      primary: safePrimary,
      primaryForeground,
      highlight: safeHighlight,
      highlightForeground,
    },
  }
}

/**
 * Every neutral, from the page color alone.
 *
 * The page is held to a range where text can always reach full contrast on it: a
 * light page stays light enough, a dark one dark enough, and a mid-tone is pushed to
 * whichever side it's nearer. Its hue and most of its chroma survive, which is the
 * point: cream, chalkboard green, sunny yellow, midnight blue. Text is then fitted
 * against the hardest surface it sits on, so it reads everywhere.
 */
export function surfaceNeutrals(surface: string) {
  const s = hexToOklch(surface)
  const dark = s.l < 0.55
  const l = dark ? Math.min(Math.max(s.l, 0.12), 0.32) : Math.min(Math.max(s.l, 0.84), 0.995)
  const c = Math.min(s.c, dark ? 0.09 : 0.13)
  const at = (dl: number, cm: number) => oklchToHex({ l: Math.min(0.995, Math.max(0.05, l + dl)), c: c * cm, h: s.h })
  const background = oklchToHex({ l, c, h: s.h })
  const card = dark ? at(0.045, 1) : at(Math.min(0.06, 0.995 - l), 0.55)
  const muted = dark ? at(0.09, 1) : at(-0.045, 1.1)
  const border = dark ? at(0.15, 0.9) : at(-0.11, 1.1)
  // Text starts at a comfortable lightness and moves away from the page (darker on a
  // light page, lighter on a dark one) until it reads on the hardest surface it sits
  // on: muted, which is darker than the page when the page is light and lighter
  // when it's dark.
  const ink = (start: number, cm: number, min: number) => {
    const cc = Math.min(0.05, c * cm)
    for (let step = 0; step <= 60; step++) {
      const lt = dark ? Math.min(1, start + step * 0.015) : Math.max(0, start - step * 0.015)
      const hex = oklchToHex({ l: lt, c: cc, h: s.h })
      if (contrast(hex, muted) >= min) return hex
    }
    return dark ? '#FFFFFF' : '#000000'
  }
  const foreground = ink(dark ? 0.96 : 0.2, 0.5, 7)
  const mutedForeground = ink(dark ? 0.78 : 0.45, 0.8, 4.5)
  return { background, card, muted, border, foreground, mutedForeground }
}

export function resolveStyle(style: AppStyle): ResolvedStyle {
  const look = lookById(style.look) ?? lookById(DEFAULT_LOOK)!
  const palette = style.palette === 'brand' && style.brand
    ? brandPalette(style.brand.primary, style.brand.highlight, style.brand.mode, style.brand.surface)
    : paletteById(style.palette) ?? paletteById(look.palette) ?? PALETTES[0]
  const fonts = facesPairing(style.faces) ?? fontsById(style.fonts) ?? fontsById(look.fonts) ?? FONT_PAIRINGS[0]
  const radiusPx = RADII.find((r) => r.id === style.radius)?.px ?? 8
  return { style, look, palette, fonts, radiusPx, density: style.density }
}

/** A pairing made from two faces the builder chose, or null when they aren't both known. */
export function facesPairing(faces: AppStyle['faces']): FontPairing | null {
  const heading = faceByFamily(faces?.heading)
  const body = faceByFamily(faces?.body)
  if (!heading || !body) return null
  const mono = body.fallback === 'monospace' ? body : faceByFamily('JetBrains Mono')!
  const strip = ({ family, weights, fallback }: FontFace) => ({ family, weights, fallback })
  return {
    id: 'custom',
    name: heading.family === body.family ? heading.family : `${heading.family} + ${body.family}`,
    heading: strip(heading),
    body: strip(body),
    mono: strip(mono),
    note: 'Chosen for this app.',
  }
}

// --- What goes into the page -------------------------------------------------

export type TokenColors = PaletteColors & { destructive: string; destructiveForeground: string; success: string; warning: string }

export function tokenColors(palette: Palette): TokenColors {
  const status = palette.mode === 'dark' ? DARK_STATUS : LIGHT_STATUS
  return {
    ...palette.colors,
    destructive: status.destructive,
    destructiveForeground: bestText(status.destructive),
    success: status.success,
    warning: status.warning,
  }
}

const CSS_VARS: Array<[string, keyof TokenColors]> = [
  ['background', 'background'],
  ['foreground', 'foreground'],
  ['card', 'card'],
  ['card-foreground', 'foreground'],
  ['popover', 'card'],
  ['popover-foreground', 'foreground'],
  ['muted', 'muted'],
  ['muted-foreground', 'mutedForeground'],
  ['secondary', 'muted'],
  ['secondary-foreground', 'foreground'],
  ['accent', 'muted'],
  ['accent-foreground', 'foreground'],
  ['primary', 'primary'],
  ['primary-foreground', 'primaryForeground'],
  ['highlight', 'highlight'],
  ['highlight-foreground', 'highlightForeground'],
  ['border', 'border'],
  ['input', 'border'],
  ['ring', 'primary'],
  ['destructive', 'destructive'],
  ['destructive-foreground', 'destructiveForeground'],
  ['success', 'success'],
  ['warning', 'warning'],
]

function fontStack(face: FontFace): string {
  return `'${face.family}', ${face.fallback === 'serif' ? 'ui-serif, Georgia, serif' : face.fallback === 'monospace' ? 'ui-monospace, monospace' : 'ui-sans-serif, system-ui, sans-serif'}`
}

/** One Google Fonts stylesheet for every face the style uses. */
export function googleFontsHref(fonts: FontPairing): string {
  const families = new Map<string, Set<number>>()
  for (const face of [fonts.heading, fonts.body, fonts.mono]) {
    const set = families.get(face.family) ?? new Set<number>()
    face.weights.forEach((w) => set.add(w))
    families.set(face.family, set)
  }
  const params = [...families.entries()]
    .map(([family, weights]) => `family=${family.replace(/ /g, '+')}:wght@${[...weights].sort((a, b) => a - b).join(';')}`)
    .join('&')
  return `https://fonts.googleapis.com/css2?${params}&display=swap`
}

export function radiusScale(px: number): Record<string, string> {
  const r = (m: number) => `${Math.round(px * m)}px`
  return { none: '0px', sm: r(0.5), DEFAULT: r(0.75), md: r(1), lg: r(1.25), xl: r(1.5), '2xl': r(2), '3xl': r(2.5), full: '9999px' }
}

/** The :root variables and the handful of base rules every styled app gets. */
export function styleCss(resolved: ResolvedStyle): string {
  const colors = tokenColors(resolved.palette)
  const vars = CSS_VARS.map(([name, key]) => `--${name}: ${rgbChannels(colors[key])};`).join(' ')
  const numeric = resolved.look.id === 'ledger' ? 'font-variant-numeric: tabular-nums;' : ''
  return [
    `:root { ${vars} --radius: ${resolved.radiusPx}px; --font-heading: ${fontStack(resolved.fonts.heading)}; --font-body: ${fontStack(resolved.fonts.body)}; --font-mono: ${fontStack(resolved.fonts.mono)}; color-scheme: ${resolved.palette.mode}; }`,
    `html, body { background: rgb(var(--background)); color: rgb(var(--foreground)); }`,
    `body { font-family: var(--font-body); -webkit-font-smoothing: antialiased; ${numeric} }`,
    `h1, h2, h3 { font-family: var(--font-heading); text-wrap: balance; }`,
    `p { text-wrap: pretty; }`,
    `::selection { background: rgb(var(--primary) / 0.22); }`,
    `:focus-visible { outline: 2px solid rgb(var(--ring)); outline-offset: 2px; }`,
  ].join('\n')
}

/** Assigned to `tailwind.config` straight after the Play CDN loads. */
export function tailwindConfig(resolved: ResolvedStyle): Record<string, unknown> {
  const c = (name: string) => `rgb(var(--${name}) / <alpha-value>)`
  return {
    theme: {
      extend: {
        colors: {
          background: c('background'),
          foreground: c('foreground'),
          card: { DEFAULT: c('card'), foreground: c('card-foreground') },
          popover: { DEFAULT: c('popover'), foreground: c('popover-foreground') },
          muted: { DEFAULT: c('muted'), foreground: c('muted-foreground') },
          secondary: { DEFAULT: c('secondary'), foreground: c('secondary-foreground') },
          accent: { DEFAULT: c('accent'), foreground: c('accent-foreground') },
          primary: { DEFAULT: c('primary'), foreground: c('primary-foreground') },
          highlight: { DEFAULT: c('highlight'), foreground: c('highlight-foreground') },
          destructive: { DEFAULT: c('destructive'), foreground: c('destructive-foreground') },
          success: c('success'),
          warning: c('warning'),
          border: c('border'),
          input: c('input'),
          ring: c('ring'),
        },
        fontFamily: {
          heading: ['var(--font-heading)'],
          sans: ['var(--font-body)'],
          mono: ['var(--font-mono)'],
        },
        borderRadius: radiusScale(resolved.radiusPx),
      },
    },
  }
}

/** What the app itself can read: window.kanthinkStyle. */
export function runtimeStyleInfo(resolved: ResolvedStyle, appName: string) {
  const colors = tokenColors(resolved.palette)
  return {
    look: resolved.look.id,
    mode: resolved.palette.mode,
    density: resolved.density,
    logoUrl: resolved.style.logoUrl ?? null,
    appName,
    colors: { primary: colors.primary, highlight: colors.highlight, background: colors.background, foreground: colors.foreground },
  }
}

// --- What goes to the builder -------------------------------------------------

/**
 * The rules every styled app is built under. Written as instructions to a
 * designer rather than as a list of bans, and each one names what to do instead.
 *
 * These used to forbid most of what gives an app a character of its own (motion,
 * any gradient, caps labels) and told every build to lean on the kit for layout, so
 * every app came out as the same header, the same centered column and the same
 * stack of cards in one of four fonts. What's left here is the machine-made stuff
 * only; the look itself belongs to the art direction.
 */
export const DESIGN_GUARDRAILS = `DESIGN QUALITY. These make an app look machine-made. Avoid them, and do the alternative instead:
- The house skeleton: a header bar with a logo monogram, a centered max-width column, and a stack of rounded cards, each with a title and a description. Apps here used to all look like that. Lay out the screen for THIS app: decide what the hero is (the board, the dial, the receipt, the canvas, the product) and give it most of the screen.
- Gradient text (bg-clip-text text-transparent) and purple-to-blue gradients. A gradient is fine when the direction is made of one (a sky, candy, a sunset, a glossy button); never as filler.
- Decoration standing in for hierarchy: glows, colored shadows, glassmorphism (backdrop-blur over translucent white), a shadow on every card. Hierarchy comes from size, weight, color and space.
- Cards inside cards, a colored left border stripe on every card, a grid of identical stat cards. Lists, tables, tiles, rules and open space are often better than cards.
- A marketing hero on a tool. The first screen IS the thing, ready to use.
- Emoji as icons in the interface chrome (✨🚀💡 in headings and buttons). Use lucide-react icons, or draw it (inline SVG, shapes). Emoji are fine as content and as game pieces.
- Motion with no reason behind it. Motion belongs to the direction: a game or a kid's app can be springy and alive, a tool answers an action in 150–250ms. Wrap anything that loops or travels in motion-safe:.
- Timid type. A display face set at text-lg is wasted. Use a real scale: when the direction is bold, the headline or the number that matters can be text-5xl and up.
- Gray text on a colored background. Text on primary uses text-primary-foreground, and on highlight uses text-highlight-foreground.
- Hype copy: "Unlock", "Supercharge", "Seamless", "Elevate", "Effortless", exclamation marks everywhere. Labels say exactly what happens ("Add bill", "Check answers"). Use sentence case unless the direction is a poster or a scoreboard.
- Tailwind's raw palette (blue-500, gray-100, slate-*) and pure #000 / #FFF for interface chrome. The tokens are the palette. Raw or arbitrary colors are for content that is inherently colored: illustrations, game pieces, chart series, a product's own colors.
Also: one primary button per screen; secondary actions are outline or ghost. Body text is at least text-sm, and at least text-base for long reading. Numbers that line up use tabular-nums. Empty states are one plain sentence plus the action that fills them.`

/** How to use the kit, for the builder. Kept in step with public/kit/v1.js. */
export const KIT_PROMPT = `COMPONENT KIT (optional): import from 'kit'. It's in the import map and takes this app's tokens, fonts and corners.
Use it for controls that take real work to hand-roll well: Dialog, Sheet, Toaster/toast, Select, Slider, Switch, Tabs, Table, Tooltip. It is NOT a layout system. Don't build the screen out of AppHeader + Page + Card stacks: that skeleton is exactly why every app here used to look the same. Lay the screen out yourself, and give kit pieces a className (it merges, a later class wins) so they fit the direction rather than the other way round. A game, a toy or anything with a strong look usually wants its own buttons.
  import { Button, Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter, Input, Textarea, Label, Field, Select, Checkbox, Switch, RadioGroup, Badge, Tabs, TabsList, TabsTrigger, TabsContent, Dialog, Sheet, Toaster, toast, Progress, Separator, Skeleton, Avatar, Alert, EmptyState, Stat, Table, THead, TBody, TR, TH, TD, Segmented, Slider, Spinner, Tooltip, Kbd, AppHeader, Logo, Page, cn } from 'kit';
  <Button variant="default|secondary|outline|ghost|destructive|link" size="sm|md|lg|icon" loading={bool}>  (any <button> props)
  <Card> <CardHeader><CardTitle/><CardDescription/></CardHeader> <CardContent/> <CardFooter/> </Card>
  <Field label="Amount" hint="optional help" error={msg}><Input type="number" .../></Field>  (Input/Textarea/Select take normal input props; Select takes <option> children)
  <Checkbox checked onChange={(checked)=>{}} label="..."/>   <Switch checked onChange={(on)=>{}} label="..."/>
  <RadioGroup value onChange={(v)=>{}} options={[{value,label,hint?}]}/>   <Segmented value onChange options={[{value,label}]}/>
  <Slider value min max step onChange={(n)=>{}}/>   <Progress value={0-100}/>   <Badge variant="default|secondary|outline|highlight|success|warning|destructive">
  <Tabs value onChange={(v)=>{}}><TabsList><TabsTrigger value="a">A</TabsTrigger></TabsList><TabsContent value="a">…</TabsContent></Tabs>
  <Dialog open onClose title description footer={…}>…</Dialog>   <Sheet open onClose side="right|bottom" title>…</Sheet>
  Render <Toaster/> once at the root, then call toast("Saved") or toast({ title, description, variant: "success|destructive" }).
  <Alert variant="default|destructive|success" title>…</Alert>   <EmptyState icon={<LucideIcon/>} title action={<Button/>}>one line</EmptyState>
  <Stat label value hint trend="up|down"/>   <Table><THead><TR><TH>…</TH></TR></THead><TBody><TR><TD align="right">…</TD></TR></TBody></Table>
  <Logo size={32}/> shows the owner's logo, or a monogram. <AppHeader/> and <Page/> exist for plain admin-style screens only.
  cn(...classes) joins class names. Every component takes className to extend it.`

/** The token names, which never change: the values behind them are the style. */
function tokenGuide(colors?: TokenColors, mode?: string): string {
  const v = (hex: string) => (colors ? ` (${hex})` : '')
  return [
    `Color: the host page defines these Tailwind colors (shadcn token names). Use them for every surface, text and control, and opacity modifiers work (bg-primary/10):`,
    `  bg-background text-foreground: the page${colors ? ` (${colors.background} / ${colors.foreground}), ${mode} mode` : ''}`,
    `  bg-card text-card-foreground: raised surfaces`,
    `  bg-muted text-muted-foreground: quiet fills and secondary text`,
    `  bg-primary text-primary-foreground: the main action, selection and focus${colors ? v(colors.primary) : ''}`,
    `  bg-highlight text-highlight-foreground: the accent${colors ? v(colors.highlight) : ''}`,
    `  bg-accent: hover fill for ghost and list items. border-border, border-input, ring-ring.`,
    `  text-destructive / bg-destructive, text-success, text-warning: state only.`,
    `Use the tokens, not raw Tailwind colors, for the interface: the owner can recolor the app without a rebuild only through them. Raw and arbitrary colors (bg-[#E4572E]) are for content that is inherently colored.`,
  ].join('\n')
}

export function stylePrompt(resolved: ResolvedStyle): string {
  const colors = tokenColors(resolved.palette)
  const density = DENSITIES.find((d) => d.id === resolved.density)!
  const radius = RADII.find((r) => r.px === resolved.radiusPx)?.name ?? 'Soft'
  const { style, look, fonts } = resolved
  const lines = [
    `STYLE SYSTEM: this app has a chosen style. It overrides any palette, font or corner notes in ESTABLISHED DESIGN DECISIONS.`,
    style.art
      ? `Art direction (set for this app on its first build; hold to it): ${style.art}`
      : `Look: ${look.name}. ${look.direction}`,
    style.direction ? `The owner's own direction (follow it): "${style.direction}"` : '',
    ``,
    tokenGuide(colors, resolved.palette.mode),
    `Type: font-heading for headings and display numbers (${fonts.heading.family}), font-sans for everything else (${fonts.body.family}, already the default), font-mono for code and IDs (${fonts.mono.family}). Don't set font-family any other way or load other fonts.`,
    `Corners: ${radius}. The rounded-* scale is already mapped to this style, so use rounded-sm/md/lg/xl/full normally and never arbitrary radius values.`,
    `Spacing: ${density.prompt}`,
    style.logoUrl
      ? `Logo: the owner uploaded one. window.kanthinkStyle.logoUrl, or <Logo/> from the kit. Show it once. Don't recolor or crop it.`
      : `Logo: none uploaded. Don't invent one; the app's name set in font-heading is enough.`,
    ``,
    style.kit ? KIT_PROMPT : `COMPONENTS: the owner turned the kit off, so build controls by hand with the tokens above.`,
    ``,
    DESIGN_GUARDRAILS,
  ]
  return lines.filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n')
}

// --- Art direction: the first build designs its own look ----------------------

/**
 * What the builder returns, on a first build, as its art direction. It sits in the
 * same response as the code, so the model that writes the app is the one that
 * designs it, in the same breath and at no extra cost.
 */
export const ART_SCHEMA = {
  type: 'object',
  description: 'Your art direction for this app. Decide it before writing the code; the code is written against it.',
  properties: {
    direction: {
      type: 'string',
      description: 'One paragraph, written for whoever builds the next version: the idea behind the look, then type, color, layout (what the hero is and how the first screen is arranged), density, and motion. Specific enough that a stranger would rebuild the same app.',
    },
    why: { type: 'string', description: 'One short plain sentence for the app\'s owner: what you went for and why it fits.' },
    look: { type: 'string', enum: LOOKS.map((l) => l.id), description: 'The nearest kind of app, from this list. Only used for automatic checks; it does not set the look.' },
    background: { type: 'string', description: 'The page color, as #RRGGBB. Light or dark follows from it.' },
    primary: { type: 'string', description: 'The main action and selection color, #RRGGBB.' },
    highlight: { type: 'string', description: 'The accent color, #RRGGBB.' },
    heading: { type: 'string', enum: FACES.map((f) => f.family) },
    body: { type: 'string', enum: FACES.filter((f) => f.text).map((f) => f.family) },
    radius: { type: 'string', enum: RADII.map((r) => r.id) },
    density: { type: 'string', enum: DENSITIES.map((d) => d.id) },
  },
  required: ['direction', 'why', 'look', 'background', 'primary', 'highlight', 'heading', 'body', 'radius', 'density'],
}

export type ArtDirection = {
  direction?: string
  why?: string
  look?: string
  background?: string
  primary?: string
  highlight?: string
  heading?: string
  body?: string
  radius?: string
  density?: string
}

/** The builder's art direction as a stored style, or null when it isn't usable. */
export function styleFromArt(art: unknown): AppStyle | null {
  if (!art || typeof art !== 'object') return null
  const raw = art as ArtDirection
  // Models sometimes drop the '#'. Store the canonical form, which the color pickers expect.
  const hex = (v: unknown) => (isHex(v) ? rgbToHex(hexToRgb(v)!) : undefined)
  const a = { ...raw, primary: hex(raw.primary), highlight: hex(raw.highlight), background: hex(raw.background) }
  if (!a.primary || !a.background) return null
  const look = lookById(a.look) ?? lookById(DEFAULT_LOOK)!
  return normalizeStyle({
    look: look.id,
    palette: 'brand',
    brand: { primary: a.primary, highlight: isHex(a.highlight) ? a.highlight : null, surface: a.background, mode: hexToOklch(a.background).l < 0.55 ? 'dark' : 'light' },
    fonts: look.fonts,
    faces: { heading: a.heading, body: a.body },
    radius: a.radius,
    density: a.density,
    kit: true,
    art: a.direction,
    why: a.why,
    chosenBy: 'kan',
  })
}

/** A look one of the owner's recent apps already has, so the next one goes elsewhere. */
export type TakenLook = { title: string; idea: string; background: string; heading: string; body: string }

/** What a stored style looks like, briefly, for the next first build to steer away from. */
export function takenLook(title: string, raw: unknown): TakenLook | null {
  const style = normalizeStyle(raw)
  if (!style) return null
  const resolved = resolveStyle(style)
  const idea = style.art ? style.art.split(/(?<=\.)\s/)[0].slice(0, 160) : `${resolved.look.name} look.`
  return { title: title.slice(0, 60), idea, background: resolved.palette.colors.background, heading: resolved.fonts.heading.family, body: resolved.fonts.body.family }
}

/** The brief for a first build: design this app's look, then build it on the tokens. */
export function artDirectionPrompt(ownerDirection?: string | null, taken: TakenLook[] = []): string {
  const faces = FACES.map((f) => `  ${f.family}: ${f.mood}${f.text ? '' : ' (headings only)'}`).join('\n')
  return [
    `ART DIRECTION: this is the app's first build, and you are its designer as well as its engineer. There is no house style. Decide what this particular app should look like, the way a good designer would for this exact subject, audience and job, and commit to it. A times-tables game for a seven-year-old, a bill splitter, a bakery's order page and a synth toy should look nothing alike: different type, different color, different layout, different density, different motion.`,
    ownerDirection ? `The owner's own direction (follow it): "${ownerDirection}"` : '',
    ``,
    `Decide, in this order, and return it in "art":`,
    `- The idea: one image the look comes from. A chalkboard, a stadium scoreboard at night, a candy wrapper, a cockpit, a neon sign, a swimming pool, a synth panel, a seed packet, a comic page, a hospital wristband. It should come from the subject, not from software.`,
    `- Type: a heading face and a body face from the list below. Pick for personality; contrast between the two is good. The host loads them.`,
    `- Color: the page background, a primary and a highlight, as hex. Colors that belong to the subject. Near-white with a blue button is one option among hundreds, and so is warm cream "paper" with a serif: both are defaults, not choices, so use them only when the subject truly is printed paper. Dark pages, saturated pages, deep or vivid colors are all fine; the host derives cards, borders and text from your background and keeps everything readable.`,
    `- Layout: the shape of the first screen. A full-bleed board, a single receipt-like column, a split, a big dial, a wall of tiles, a magazine spread, a toolbar around a canvas. Decide the hero and give it most of the screen.`,
    `- Density and corners: compact, comfortable or airy; square to pillowy. Match the subject (a ledger is crisp and tight; a toddler's app is big and round).`,
    `- Motion: what moves, when, and how it feels.`,
    taken.length
      ? `\nThe same person's recent apps already look like this. Don't repeat any of them: a different idea, a different page color family, different faces.\n${taken.map((t) => `  - ${t.title}: ${t.idea} Page ${t.background}; ${t.heading} / ${t.body}.`).join('\n')}`
      : '',
    ``,
    `Then write the code against the tokens, so it matches and the owner can recolor it later:`,
    tokenGuide(),
    `Type: font-heading for headings and display numbers, font-sans for everything else (already the default), font-mono for code and IDs. Don't set font-family any other way or load other fonts.`,
    `Corners: use rounded-sm/md/lg/xl/full normally; the scale is mapped to your radius. Never arbitrary radius values.`,
    `Arbitrary values for layout and size are fine (text-[88px], grid-cols-[1fr_2fr]); they're part of making it yours.`,
    ``,
    `FACES:`,
    faces,
    ``,
    KIT_PROMPT,
    ``,
    DESIGN_GUARDRAILS,
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n')
}

/** A compact description for the Style tab and for Kan's own notes. */
export function describeStyle(resolved: ResolvedStyle): string {
  return `${resolved.look.name} · ${resolved.palette.name} · ${resolved.fonts.name}`
}

/** True when the code was written against the tokens, so recoloring reaches it. */
export function usesTokens(code: string | null | undefined): boolean {
  if (!code) return false
  return /from\s+['"]kit['"]/.test(code) || /\b(bg|text|border)-(primary|background|foreground|muted|card)\b/.test(code)
}

export { LOOKS, PALETTES, FONT_PAIRINGS, RADII, DENSITIES, contrast }

/** Every face in the catalog, for the Style tab's pickers to render each choice in its own type. */
export function catalogueFontsHref(): string {
  const families = new Map<string, Set<number>>()
  for (const pairing of FONT_PAIRINGS) {
    for (const face of [pairing.heading, pairing.body]) {
      const set = families.get(face.family) ?? new Set<number>()
      face.weights.forEach((w) => set.add(w))
      families.set(face.family, set)
    }
  }
  const params = [...families.entries()]
    .map(([family, weights]) => `family=${family.replace(/ /g, '+')}:wght@${[...weights].sort((a, b) => a - b).join(';')}`)
    .join('&')
  return `https://fonts.googleapis.com/css2?${params}&display=swap`
}

export function fontCss(face: FontFace): string {
  return fontStack(face)
}
