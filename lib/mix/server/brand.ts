import { eq } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { db } from '@/lib/db'
import { printBrands } from '@/lib/db/schema'
import type { BrandKit, PrintBrand } from '@/lib/print/types'
import { isOwnImageUrl } from '@/lib/print/server/images'
import { cleanBrandKit, listBrands, now, toBrand } from '@/lib/print/server/store'
import type { Site } from '../types'

/**
 * A website only has to be read once. What it said becomes a brand kit, the same kind the
 * print studio uses, so every mix after this one starts already knowing the shop. A kit
 * they've already worked on keeps everything they chose; only its blanks are filled.
 */

const plain = (s?: string) => (s ?? '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '')

export async function rememberBrand(userId: string, site: Site, images: { url: string; w: number; h: number; logo?: boolean }[]): Promise<PrintBrand> {
  const asset = (i: (typeof images)[number]) => ({ id: nanoid(8), url: i.url, width: i.w, height: i.h })
  const logo = images.find((i) => i.logo)
  const read: BrandKit = {
    website: site.web,
    logo: logo ? asset(logo) : null,
    colors: site.colors.map((hex) => ({ hex })),
    details: { business: site.name || undefined, tagline: site.about || undefined, phone: site.phone || undefined, website: site.web },
    assets: images.filter((i) => !i.logo).map(asset),
    inspiration: [],
    about: site.text,
    fonts: site.fonts,
  }
  const had = (await listBrands(userId)).find((b) => [b.data.website, b.data.details.website].some((w) => plain(w) === plain(site.web)))
  if (!had) {
    const at = now()
    const [row] = await db
      .insert(printBrands)
      .values({ id: nanoid(12), userId, name: (site.name || site.web).slice(0, 120), data: JSON.stringify(cleanBrandKit(read, isOwnImageUrl)), createdAt: at, updatedAt: at })
      .returning()
    return toBrand(row)
  }
  const d = had.data
  const filled: BrandKit = {
    ...d,
    logo: d.logo ?? read.logo,
    colors: d.colors.length ? d.colors : read.colors,
    details: { ...read.details, ...Object.fromEntries(Object.entries(d.details).filter(([, v]) => !!v)) },
    assets: d.assets.length ? d.assets : read.assets,
    about: read.about || d.about,
    fonts: read.fonts?.length ? read.fonts : d.fonts,
  }
  const [row] = await db.update(printBrands).set({ data: JSON.stringify(cleanBrandKit(filled, isOwnImageUrl)), updatedAt: now() }).where(eq(printBrands.id, had.id)).returning()
  return toBrand(row)
}
