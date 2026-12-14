import { lookup } from 'node:dns/promises'
import * as cheerio from 'cheerio'
import { isBlockedUrl } from '@/lib/web/tools'
import { extractPalette, normalizeHex } from '../palette'
import { smallRgba } from './images'

/**
 * Read a small business's website for the pieces a print design needs: its name, logo,
 * colors, phone, email, address and a few photos. Everything found is a suggestion —
 * the studio shows it and the person keeps what is right.
 */

export interface CrawlResult {
  url: string
  name?: string
  description?: string
  logos: string[]
  colors: string[]
  phone?: string
  email?: string
  address?: string
  images: string[]
  /** The page's own headings and sentences, in order. */
  text?: string
  /** Google Fonts the page loads. */
  fonts?: string[]
}

// Our own plain name. Dressed up the way crawlers do it ("Mozilla/5.0 (compatible; …"), a
// good many small-business hosts drop the connection.
const UA = 'KanthinkPrint/1.0'

/** An address inside a private network, however a public name got there. */
const PRIVATE_IP = /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::|64:ff9b:|f[cd]|fe[89ab])/i

async function assertPublicHost(url: string) {
  const found = await lookup(new URL(url).hostname.replace(/^\[|\]$/g, ''), { all: true })
  if (found.some((a) => PRIVATE_IP.test(a.address))) throw new Error('This address is not accessible')
}

/** Fetch with every redirect hop checked against the SSRF rules. */
export async function safeFetch(url: string, opts: { maxBytes: number; accept: string; timeoutMs?: number }): Promise<{ body: Buffer; type: string; finalUrl: string }> {
  let current = url
  for (let hop = 0; hop < 5; hop++) {
    const check = isBlockedUrl(current)
    if (check.blocked) throw new Error(check.reason ?? 'Blocked address')
    await assertPublicHost(current)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 10000)
    try {
      const res = await fetch(current, {
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'User-Agent': UA, Accept: opts.accept, 'Accept-Language': 'en-US,en;q=0.8' },
      })
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        current = new URL(res.headers.get('location')!, current).toString()
        continue
      }
      if (!res.ok) throw new Error(`The site answered ${res.status}.`)
      const declared = Number(res.headers.get('content-length') ?? 0)
      if (declared > opts.maxBytes) throw new Error('That file is too large.')
      const reader = res.body?.getReader()
      const parts: Uint8Array[] = []
      let total = 0
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          total += value.length
          if (total > opts.maxBytes) {
            await reader.cancel()
            throw new Error('That file is too large.')
          }
          parts.push(value)
        }
      }
      return { body: Buffer.concat(parts), type: res.headers.get('content-type') ?? '', finalUrl: current }
    } finally {
      clearTimeout(timer)
    }
  }
  throw new Error('Too many redirects.')
}

/** An image found on a site: a remote URL fetched safely, or an inline SVG we carried as data. */
export async function loadRemoteImage(url: string): Promise<Buffer> {
  if (url.startsWith('data:image/svg+xml;base64,')) return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
  const res = await safeFetch(url, { maxBytes: 12 * 1024 * 1024, accept: 'image/*' })
  if (res.type && !/^image\//i.test(res.type) && !/octet-stream/i.test(res.type)) throw new Error('That address isn’t an image.')
  return res.body
}

/** A US/Canada number as people write it; anything else as found. */
export function formatPhone(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const digits = raw.replace(/\D/g, '')
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits
  if (ten.length === 10) return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`
  return raw.trim()
}

export function normalizeSiteUrl(input: string): string | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const u = new URL(withScheme)
    if (!u.hostname.includes('.')) return null
    return u.toString()
  } catch {
    return null
  }
}

const PHONE_RE = /(?:\+?1[\s.-]?)?\(?\b[2-9]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i

/** Site builders link shrunken copies. This is the address of the original, which may not be there. */
export function fullSize(src: string): string {
  try {
    const u = new URL(src)
    if (u.pathname.endsWith('/_next/image') && u.searchParams.get('url')) return fullSize(new URL(u.searchParams.get('url')!, u).toString())
    if (/wixstatic\.com$/.test(u.hostname)) u.pathname = u.pathname.replace(/(\/media\/[^/]+)\/v1\/.*/, '$1')
    if (/wsimg\.com$/.test(u.hostname)) return src.replace(/\/:\/.*/, '')
    if (/squarespace(-cdn)?\.com$/.test(u.hostname)) u.searchParams.set('format', '2500w')
    if (/shopify\.com$/.test(u.hostname) || u.pathname.includes('/cdn/shop/')) {
      u.pathname = u.pathname.replace(/_(\d+x\d*|x\d+)(_crop_\w+)?(?=\.\w+$)/, '')
      for (const k of ['width', 'height', 'crop']) u.searchParams.delete(k)
    }
    if (/^i\d\.wp\.com$/.test(u.hostname)) u.search = ''
    u.pathname = u.pathname.replace(/-\d{2,4}x\d{2,4}(?=\.(?:jpe?g|png|webp)$)/i, '').replace(/-p-\d{3,4}(?=\.(?:jpe?g|png|webp)$)/i, '')
    return u.toString()
  } catch {
    return src
  }
}

// What every WordPress site ships with, and what Bootstrap does: nobody chose these.
const STOCK = new Set('#ABB8C3 #F78DA7 #CF2E2E #FF6900 #FCB900 #7BDCB5 #00D084 #8ED1FC #0693E3 #9B51E0 #007BFF #0D6EFD #DC3545 #28A745 #198754 #FFC107 #17A2B8 #0DCAF0 #6C757D #0000EE #3498DB #6EC1E4 #61CE70 #54595F #7A7A7A'.split(' '))

/** A stylesheet's own colors, the ones it leans on first: named as the brand's, then on buttons and bars, then anywhere. */
export function cssColors(css: string): Map<string, number> {
  const found = new Map<string, number>()
  const vars = new Map<string, string>()
  const read = (v: string): string | null => {
    const hex = /#([0-9a-f]{6}|[0-9a-f]{3})\b/i.exec(v)
    if (hex) return normalizeHex(hex[0])
    const rgb = /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(v)
    return rgb ? normalizeHex('#' + rgb.slice(1, 4).map((n) => Math.min(255, +n).toString(16).padStart(2, '0')).join('')) : null
  }
  const add = (hex: string | null | undefined, by: number) => {
    if (!hex || STOCK.has(hex)) return
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    if (Math.max(r, g, b) - Math.min(r, g, b) < 30) return // grays, white, black
    found.set(hex, (found.get(hex) ?? 0) + by)
  }
  // Split rather than matched, so a stylesheet built to choke a pattern can't.
  const bare = css.split('/*').map((c, i) => (i ? (c.split('*/')[1] ?? '') : c)).join(' ')
  const rules = bare.split('}').flatMap((r) => {
    const [body, sel] = r.split('{').reverse()
    return sel === undefined ? [] : [[sel, body]]
  })
  const uses: [string, string, string][] = []
  for (const [sel, body] of rules)
    for (const part of body.split(';')) {
      const at = part.indexOf(':')
      if (at < 0) continue
      const prop = part.slice(0, at).trim().toLowerCase()
      const value = part.slice(at + 1).trim()
      if (prop.startsWith('--')) {
        const hex = read(value)
        if (hex) {
          vars.set(prop, hex)
          if (/primary|brand|accent|secondary|main|theme/.test(prop)) add(hex, 5)
        }
      } else if (/^(background|color|fill|border)/.test(prop)) uses.push([sel, prop, value])
    }
  for (const [sel, prop, value] of uses) {
    const named = /var\((--[\w-]+)/.exec(value)?.[1]
    add(named ? vars.get(named.toLowerCase()) : read(value), (prop.startsWith('background') ? 2 : 1) * (/btn|button|header|nav|footer|cta|hero/i.test(sel) ? 2 : 1))
  }
  return found
}

type JsonLd = Record<string, unknown>

function flattenLd(node: unknown, out: JsonLd[] = []): JsonLd[] {
  if (Array.isArray(node)) node.forEach((n) => flattenLd(n, out))
  else if (node && typeof node === 'object') {
    const obj = node as JsonLd
    out.push(obj)
    if (obj['@graph']) flattenLd(obj['@graph'], out)
  }
  return out
}

function ldString(v: unknown): string | undefined {
  if (typeof v === 'string') return v
  if (v && typeof v === 'object' && typeof (v as JsonLd).url === 'string') return (v as JsonLd).url as string
  return undefined
}

function ldAddress(v: unknown): string | undefined {
  if (typeof v === 'string') return v
  if (!v || typeof v !== 'object') return undefined
  const a = (Array.isArray(v) ? v[0] : v) as JsonLd
  const parts = [a.streetAddress, a.addressLocality, [a.addressRegion, a.postalCode].filter(Boolean).join(' ')]
    .filter((p): p is string => typeof p === 'string' && !!p.trim())
  return parts.length ? parts.join(', ') : undefined
}

function parsePage(html: string, base: string): CrawlResult & { contactUrl?: string; pages: string[]; sheets: string[] } {
  const $ = cheerio.load(html)
  const abs = (href: string | undefined) => {
    if (!href) return undefined
    if (href.startsWith('data:')) return href.startsWith('data:image/svg+xml') ? href : undefined
    try {
      return new URL(href, base).toString()
    } catch {
      return undefined
    }
  }

  const ld = $('script[type="application/ld+json"]')
    .toArray()
    .flatMap((el) => {
      try {
        return flattenLd(JSON.parse($(el).text()))
      } catch {
        return []
      }
    })
  const org = ld.find((n) => /Organization|LocalBusiness|Store|Restaurant|Service|Corporation/i.test(String(n['@type'] ?? '')))

  const title = $('title').first().text().trim()
  const name =
    (typeof org?.name === 'string' ? org.name : undefined) ??
    $('meta[property="og:site_name"]').attr('content') ??
    (title ? title.split(/\s[|–—-]\s/)[0].trim() : undefined)

  /** Where a picture really is: pages that load late keep the address off to one side. */
  const srcOf = (el: Parameters<typeof $>[0], widest = true) => {
    const $el = $(el)
    const set = ($el.attr('srcset') ?? $el.attr('data-srcset') ?? $el.attr('data-lazy-srcset') ?? $el.parent('picture').find('source').first().attr('srcset') ?? '')
      .split(/,\s+/)
      .map((v) => v.trim().split(/\s+/))
      .filter((v) => v[0] && !v[0].startsWith('data:'))
      .sort((x, y) => parseFloat(y[1] ?? '0') - parseFloat(x[1] ?? '0'))[0]?.[0]
    const late = $el.attr('data-src') ?? $el.attr('data-lazy-src') ?? $el.attr('data-original')
    const src = $el.attr('src')
    return abs((widest && set) || (late && (!src || src.startsWith('data:')) ? late : src) || set)
  }

  // Every picture that could be the logo, the likeliest first.
  const ranked = new Map<string, number>()
  const addLogo = (u: string | undefined, score: number) => {
    if (u) ranked.set(u, Math.max(ranked.get(u) ?? -99, score))
  }
  const words = (name ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3)
  addLogo(abs(ldString(org?.logo)), 5)
  $('img').each((i, el) => {
    const $el = $(el)
    const own = `${$el.attr('class') ?? ''} ${$el.attr('id') ?? ''} ${$el.attr('alt') ?? ''} ${$el.attr('src') ?? ''} ${$el.attr('data-src') ?? ''}`.toLowerCase()
    const around = `${$el.parent().attr('class') ?? ''} ${$el.parent().parent().attr('class') ?? ''} ${$el.closest('a').attr('class') ?? ''}`.toLowerCase()
    const top = $el.closest('header, nav, [class*="header" i], [id*="header" i], [class*="navbar" i]').length > 0
    const link = $el.closest('a').attr('href')
    const home = link !== undefined && (link === '/' || abs(link)?.replace(/\/$/, '') === new URL(base).origin)
    let score = (/logo|brand/.test(own) ? 4 : 0) + (/logo|brand/.test(around) ? 3 : 0) + (top ? 3 : 0) + (home ? 4 : 0) + (words.some((w) => ($el.attr('alt') ?? '').toLowerCase().includes(w)) ? 1 : 0) - Math.min(2, i / 20)
    // Other people's logos: who they work with, who reviews them, how to pay.
    if (/partner|client|sponsor|award|badge|review|certif|member|accredit|visa|paypal|google|facebook|yelp|bbb|angi|chamber/.test(own + around)) score -= 6
    if (score >= 4) addLogo(srcOf(el), score)
  })
  $('[class*="logo" i][style*="url("], [class*="logo" i] [style*="url("]').each((_, el) => addLogo(abs(($(el).attr('style') ?? '').match(/url\(["']?([^"')]+)/)?.[1]), 6))
  // Inline SVG logos have no URL; carry them as a data URL and rasterize on import.
  $('[class*="logo" i] svg, svg[class*="logo" i], a[href="/"] svg, header a svg').slice(0, 3).each((i, el) => {
    const $el = $(el)
    // One that only points at a drawing elsewhere on the page gets that drawing.
    const use = $el.find('use').first()
    const ref = use.attr('href') ?? use.attr('xlink:href')
    if (ref?.startsWith('#')) {
      const sym = $('symbol').filter((_, n) => $(n).attr('id') === ref.slice(1)).first()
      if (!sym.length) return
      if (!$el.attr('viewBox') && sym.attr('viewBox')) $el.attr('viewBox', sym.attr('viewBox')!)
      use.replaceWith(sym.html() ?? '')
    } else if (ref) return
    const markup = $.html(el)
    // A menu or search icon is a few strokes; a name drawn out is not.
    if (markup.length > 200_000 || (markup.match(/\sd="([^"]*)"/g) ?? []).join('').length < 260) return
    const withNs = markup.includes('xmlns=') ? markup : markup.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"')
    addLogo(`data:image/svg+xml;base64,${Buffer.from(withNs).toString('base64')}`, ($el.closest('[class*="logo" i]').length ? 9 : 7) - i)
  })
  addLogo(abs($('link[rel~="apple-touch-icon"]').last().attr('href')), 1)
  addLogo(abs($('link[rel~="icon"][href$=".svg"]').attr('href')), 0.5)
  const once = new Set<string>()
  const logos = [...ranked.entries()]
    .sort((x, y) => y[1] - x[1])
    .map(([u]) => u)
    .filter((u) => !once.has(fullSize(u)) && !!once.add(fullSize(u)))

  const images: string[] = []
  const addImage = (u?: string) => {
    if (!u || once.has(fullSize(u))) return
    if (/\.(svg|gif)(\?|$)/i.test(u) || /(pixel|tracking|spacer|icon|sprite|avatar|badge)/i.test(u)) return
    once.add(fullSize(u))
    images.push(u)
  }
  addImage(abs($('meta[property="og:image"]').attr('content')))
  $('main img, section img, article img, img').each((_, el) => {
    const $el = $(el)
    const w = Number($el.attr('width') ?? 0)
    if ((w && w < 240) || /partner|client|sponsor|award|badge|certif/i.test(`${$el.attr('class') ?? ''} ${$el.attr('alt') ?? ''}`)) return
    addImage(srcOf(el))
  })

  $('[style*="background"]').each((_, el) => {
    addImage(abs(($(el).attr('style') ?? '').match(/url\(["']?([^"')]+)/)?.[1]))
  })
  // Pages drawn by script keep their pictures in data. Their addresses are still in there.
  if (images.length < 4) {
    for (const m of html.replace(/\\u002F|\\\//gi, '/').matchAll(/https?:\/\/[^\s"'\\<>()]+?\.(?:jpe?g|png|webp)(?:\?[^\s"'\\<>()]*)?/gi)) {
      if (images.length >= 10) break
      addImage(m[0].replace(/&amp;/g, '&'))
    }
  }

  const theme = normalizeHex($('meta[name="theme-color"]').attr('content') ?? '')
  const css = $('style').text() + ' ' + $('[style]').toArray().map((el) => `x{${$(el).attr('style')}}`).join(' ')
  const counts = cssColors(css)
  if (theme) counts.set(theme, (counts.get(theme) ?? 0) + 4)
  const colors = [...counts.entries()].sort((x, y) => y[1] - x[1]).map(([hex]) => hex)
  // The site's own stylesheets say more than the page does; a plugin's say nothing.
  const sheets = $('link[rel~="stylesheet"]')
    .toArray()
    .map((el) => abs($(el).attr('href')))
    .filter((h): h is string => !!h && !/fonts\.g|font-?awesome|bootstrap|swiper|slick|jquery|block-library|woocommerce|lightbox|animate|icons?[./-]|cookie|recaptcha/i.test(h) && !(/\/plugins\//.test(h) && !/elementor|builder|divi/i.test(h)))
    .sort((x, y) => Number(/uploads|custom|theme|style|main|global/i.test(y)) - Number(/uploads|custom|theme|style|main|global/i.test(x)))
    .slice(0, 5)

  const tel = $('a[href^="tel:"]').first().attr('href')?.replace(/^tel:/, '')
  const mail = $('a[href^="mailto:"]').first().attr('href')?.replace(/^mailto:/, '').split('?')[0]
  const fonts = $('link[href*="fonts.googleapis.com"]')
    .toArray()
    .flatMap((el) => [...($(el).attr('href') ?? '').matchAll(/family=([^&:]+)/g)].flatMap((m) => decodeURIComponent(m[1].replace(/\+/g, ' ')).split('|').map((f) => f.split(':')[0].trim()).filter(Boolean)))
  $('script, style, noscript').remove()
  const lines = new Set<string>()
  $('h1, h2, h3, h4, p, li, blockquote').each((_, el) => {
    if ($(el).closest('nav, footer, [class*="cookie" i]').length) return
    const line = $(el).text().replace(/\s+/g, ' ').trim()
    if (line.length > 3 && line.length < 400) lines.add(line)
  })
  const text = $('body').text().replace(/\s+/g, ' ')

  const contactHref = $('a')
    .toArray()
    .map((el) => $(el).attr('href'))
    .find((h) => !!h && /contact|location|visit|about/i.test(h))

  // The pages a shop says the most on.
  const here = new URL(base)
  const pages = [
    ...new Set(
      $('a[href]')
        .toArray()
        .map((el) => ({ href: abs($(el).attr('href')), label: `${$(el).text()} ${$(el).attr('href')}` }))
        .filter((l) => l.href && /about|story|menu|service|product|shop|collection|gallery|portfolio|work/i.test(l.label))
        .map((l) => l.href!.split('#')[0])
        .filter((h) => h !== base && new URL(h).host === here.host && !/\.(pdf|jpe?g|png|zip)$/i.test(h) && !/login|account|cart|privacy|terms/i.test(h)),
    ),
  ].slice(0, 3)

  return {
    url: base,
    pages,
    sheets,
    name: name?.slice(0, 120),
    description: ($('meta[name="description"]').attr('content') ?? $('meta[property="og:description"]').attr('content'))?.trim().slice(0, 300),
    logos: logos.slice(0, 8),
    colors: colors.slice(0, 6),
    phone: formatPhone((typeof org?.telephone === 'string' ? org.telephone : undefined) ?? (tel ? decodeURIComponent(tel) : undefined) ?? text.match(PHONE_RE)?.[0]),
    email: (typeof org?.email === 'string' ? org.email : undefined) ?? mail ?? text.match(EMAIL_RE)?.[0],
    address: ldAddress(org?.address) ?? ($('address').first().text().replace(/\s+/g, ' ').trim() || undefined),
    images: images.slice(0, 14),
    text: [...lines].join('\n').slice(0, 5000),
    fonts: [...new Set(fonts)].slice(0, 4),
    contactUrl: abs(contactHref),
  }
}

/** `deep` also reads a few more of its pages, for the words and pictures a front page leaves out. */
export async function crawlSite(input: string, deep = false): Promise<CrawlResult> {
  const url = normalizeSiteUrl(input)
  if (!url) throw new Error('That doesn’t look like a website address.')
  const open = (u: string) => safeFetch(u, { maxBytes: 3 * 1024 * 1024, accept: 'text/html,application/xhtml+xml' })
  // Plenty of small sites only answer with the www, or only without it.
  const page = await open(url).catch((e) => {
    if (/answered|blocked|accessible/i.test(String(e?.message))) throw e
    const other = new URL(url)
    other.hostname = other.hostname.startsWith('www.') ? other.hostname.slice(4) : `www.${other.hostname}`
    return open(other.toString()).catch(() => Promise.reject(e))
  })
  if (!/html/i.test(page.type)) throw new Error('That address isn’t a web page.')
  const found = parsePage(page.body.toString('utf8'), page.finalUrl)

  const same = (u: string) => new URL(u).host === new URL(page.finalUrl).host
  const get = async (u: string) => {
    const r = await safeFetch(u, { maxBytes: 3 * 1024 * 1024, accept: 'text/html', timeoutMs: 7000 })
    return parsePage(r.body.toString('utf8'), r.finalUrl)
  }
  const ok = <T,>(all: PromiseSettledResult<T>[]) => all.flatMap((x) => (x.status === 'fulfilled' ? [x.value] : []))
  // Contact details often live one click in. Any of these can fail without costing the read.
  const contact = (!found.phone || !found.address || !found.email) && found.contactUrl && same(found.contactUrl) ? [found.contactUrl] : []
  const [contacts, more, sheets] = await Promise.all([
    Promise.allSettled(contact.map(get)).then(ok),
    Promise.allSettled(deep ? found.pages.map(get) : []).then(ok),
    Promise.allSettled(found.sheets.map((u) => safeFetch(u, { maxBytes: 1024 * 1024, accept: 'text/css', timeoutMs: 5000 }).then((r) => r.body.toString('utf8')))).then(ok),
  ])
  for (const c of contacts) {
    found.phone ??= c.phone
    found.email ??= c.email
    found.address ??= c.address
  }
  for (const m of more) {
    found.phone ??= m.phone
    found.address ??= m.address
    found.text = [found.text, m.text?.slice(0, 1500)].filter(Boolean).join('\n')
    found.images = [...new Set([...found.images, ...m.images.slice(0, 5)])].slice(0, 20)
    if (found.logos.length < 8) found.logos = [...new Set([...found.logos, ...m.logos])].slice(0, 8)
  }
  if (sheets.length) {
    const counts = cssColors(sheets.join('\n'))
    // What the page itself says about color comes first in a tie.
    found.colors.forEach((c, i) => counts.set(c, (counts.get(c) ?? 0) + 6 - i))
    found.colors = [...counts.entries()].sort((x, y) => y[1] - x[1]).map(([hex]) => hex).slice(0, 6)
  }

  // The logo's own colors beat whatever the stylesheet happens to repeat most.
  for (const logo of found.logos.slice(0, 2)) {
    try {
      const palette = extractPalette(await smallRgba(await loadRemoteImage(logo)), 4, 4)
      if (palette.length) {
        found.colors = [...palette, ...found.colors.filter((c) => !palette.includes(c))].slice(0, 9)
        break
      }
    } catch {
      // Try the next candidate.
    }
  }

  const { contactUrl: _drop, pages: _pages, sheets: _sheets, ...result } = found
  void _drop
  void _pages
  void _sheets
  return result
}
