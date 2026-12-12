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

const UA = 'Mozilla/5.0 (compatible; KanthinkPrint/1.0; +https://kanthink.com)'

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
        headers: { 'User-Agent': UA, Accept: opts.accept },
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

function parsePage(html: string, base: string): CrawlResult & { contactUrl?: string; pages: string[] } {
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

  const logos: string[] = []
  const addLogo = (u?: string) => {
    if (u && !logos.includes(u)) logos.push(u)
  }
  addLogo(abs(ldString(org?.logo)))
  $('header img, nav img, [class*="logo" i] img, img[class*="logo" i], img[id*="logo" i], img[alt*="logo" i], img[src*="logo" i]').each((_, el) => {
    const widest = ($(el).attr('srcset') ?? '')
      .split(/,\s+/)
      .map((s) => s.trim().split(/\s+/))
      .sort((a, b) => parseFloat(b[1] ?? '0') - parseFloat(a[1] ?? '0'))[0]?.[0]
    addLogo(abs(widest || ($(el).attr('src') ?? $(el).attr('data-src'))))
  })
  // Inline SVG logos have no URL; carry them as a data URL and rasterize on import.
  const inlineSvg = $('[class*="logo" i] svg, a[href="/"] svg').first()
  if (inlineSvg.length) {
    const markup = $.html(inlineSvg)
    if (markup.length < 200_000) {
      const withNs = markup.includes('xmlns=') ? markup : markup.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"')
      addLogo(`data:image/svg+xml;base64,${Buffer.from(withNs).toString('base64')}`)
    }
  }
  addLogo(abs($('link[rel~="apple-touch-icon"]').attr('href')))
  addLogo(abs($('link[rel~="icon"][href$=".svg"]').attr('href')))

  const images: string[] = []
  const addImage = (u?: string) => {
    if (!u || images.includes(u) || logos.includes(u)) return
    if (/\.(svg|gif)(\?|$)/i.test(u) || /(pixel|tracking|spacer|icon|sprite|avatar|badge)/i.test(u)) return
    images.push(u)
  }
  addImage(abs($('meta[property="og:image"]').attr('content')))
  $('main img, section img, article img, img').each((_, el) => {
    const $el = $(el)
    const w = Number($el.attr('width') ?? 0)
    if (w && w < 300) return
    const srcset = $el.attr('srcset')
    const best = srcset ? srcset.split(',').map((s) => s.trim().split(/\s+/)[0]).pop() : undefined
    addImage(abs(best ?? $el.attr('src') ?? $el.attr('data-src')))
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

  const colors: string[] = []
  const theme = normalizeHex($('meta[name="theme-color"]').attr('content') ?? '')
  if (theme) colors.push(theme)
  // WordPress ships the same twelve preset colors on every site; they aren't this one's.
  const css = ($('style').text() + ' ' + $('[style]').toArray().map((el) => $(el).attr('style')).join(' ')).replace(/--wp--preset--[^;}]+/g, '')
  const counts = new Map<string, number>()
  for (const m of css.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    const hex = normalizeHex(m[0])
    if (!hex) continue
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    const spread = Math.max(r, g, b) - Math.min(r, g, b)
    if (spread < 30) continue // grays, white, black — not brand colors
    counts.set(hex, (counts.get(hex) ?? 0) + 1)
  }
  for (const [hex] of [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4)) {
    if (!colors.includes(hex)) colors.push(hex)
  }

  const tel = $('a[href^="tel:"]').first().attr('href')?.replace(/^tel:/, '')
  const mail = $('a[href^="mailto:"]').first().attr('href')?.replace(/^mailto:/, '').split('?')[0]
  const fonts = $('link[href*="fonts.googleapis.com"]')
    .toArray()
    .flatMap((el) => [...($(el).attr('href') ?? '').matchAll(/family=([^&:]+)/g)].flatMap((m) => decodeURIComponent(m[1].replace(/\+/g, ' ')).split('|')))
  $('script, style, noscript').remove()
  const lines = new Set<string>()
  $('h1, h2, h3, h4, p, li, blockquote').each((_, el) => {
    if ($(el).closest('nav, footer, [class*="cookie" i]').length) return
    const line = $(el).text().replace(/\s+/g, ' ').trim()
    if (line.length > 3 && line.length < 400) lines.add(line)
  })
  const text = $('body').text().replace(/\s+/g, ' ')

  const title = $('title').first().text().trim()
  const name =
    (typeof org?.name === 'string' ? org.name : undefined) ??
    $('meta[property="og:site_name"]').attr('content') ??
    (title ? title.split(/\s[|–—-]\s/)[0].trim() : undefined)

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
    name: name?.slice(0, 120),
    description: ($('meta[name="description"]').attr('content') ?? $('meta[property="og:description"]').attr('content'))?.trim().slice(0, 300),
    logos: logos.slice(0, 6),
    colors: colors.slice(0, 5),
    phone: formatPhone((typeof org?.telephone === 'string' ? org.telephone : undefined) ?? (tel ? decodeURIComponent(tel) : undefined) ?? text.match(PHONE_RE)?.[0]),
    email: (typeof org?.email === 'string' ? org.email : undefined) ?? mail ?? text.match(EMAIL_RE)?.[0],
    address: ldAddress(org?.address) ?? ($('address').first().text().replace(/\s+/g, ' ').trim() || undefined),
    images: images.slice(0, 10),
    text: [...lines].join('\n').slice(0, 5000),
    fonts: [...new Set(fonts)].slice(0, 4),
    contactUrl: abs(contactHref),
  }
}

/** `deep` also reads a few more of its pages, for the words and pictures a front page leaves out. */
export async function crawlSite(input: string, deep = false): Promise<CrawlResult> {
  const url = normalizeSiteUrl(input)
  if (!url) throw new Error('That doesn’t look like a website address.')
  const page = await safeFetch(url, { maxBytes: 3 * 1024 * 1024, accept: 'text/html,application/xhtml+xml' })
  if (!/html/i.test(page.type)) throw new Error('That address isn’t a web page.')
  const found = parsePage(page.body.toString('utf8'), page.finalUrl)

  // Contact details often live one click in.
  if ((!found.phone || !found.address || !found.email) && found.contactUrl && new URL(found.contactUrl).host === new URL(page.finalUrl).host) {
    try {
      const contact = await safeFetch(found.contactUrl, { maxBytes: 2 * 1024 * 1024, accept: 'text/html' })
      const more = parsePage(contact.body.toString('utf8'), contact.finalUrl)
      found.phone ??= more.phone
      found.email ??= more.email
      found.address ??= more.address
    } catch {
      // A missing contact page is not worth failing the whole read over.
    }
  }

  if (deep) {
    const more = await Promise.allSettled(
      found.pages.map(async (p) => {
        const r = await safeFetch(p, { maxBytes: 3 * 1024 * 1024, accept: 'text/html', timeoutMs: 7000 })
        return parsePage(r.body.toString('utf8'), r.finalUrl)
      }),
    )
    for (const m of more) {
      if (m.status !== 'fulfilled') continue
      found.phone ??= m.value.phone
      found.address ??= m.value.address
      found.text = [found.text, m.value.text?.slice(0, 1500)].filter(Boolean).join('\n')
      found.images = [...new Set([...found.images, ...m.value.images.slice(0, 5)])].slice(0, 18)
    }
  }

  // The logo's own colors beat whatever the stylesheet happens to repeat most.
  for (const logo of found.logos.slice(0, 2)) {
    try {
      const palette = extractPalette(await smallRgba(await loadRemoteImage(logo)), 4, 4)
      if (palette.length) {
        found.colors = [...palette, ...found.colors.filter((c) => !palette.includes(c))].slice(0, 6)
        break
      }
    } catch {
      // Try the next candidate.
    }
  }

  const { contactUrl: _drop, pages: _pages, ...result } = found
  void _drop
  void _pages
  return result
}
