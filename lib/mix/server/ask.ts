import { GoogleGenAI, ThinkingLevel, Type, type Schema } from '@google/genai'
import type { LayerCtx } from '@/lib/print/server/layers'
import sharp from 'sharp'
import { fetchOwnImage } from '@/lib/print/server/images'
import { Nb3Error } from '@/lib/print/server/nb3'

/** The Mix's text calls: JSON back against a schema, with what it cost. */

export type Ctx = LayerCtx

export const FAST = 'gemini-3.8-flash'
export const DESIGNER = 'gemini-4-neon'
/** USD per 1M tokens; matches lib/ai/modelCatalog.ts. */
const RATES: Record<string, { input: number; output: number }> = {
  [FAST]: { input: 0.75, output: 3.75 },
  [DESIGNER]: { input: 3, output: 15 },
}

export type Part = { text: string } | { inlineData: { mimeType: string; data: string } }

export async function ask<T>(ctx: Ctx, model: string, parts: Part[], schema: Schema, temperature: number, thinking: 'low' | 'medium' = 'medium'): Promise<{ value: T; cents: number }> {
  const client = new GoogleGenAI({ apiKey: ctx.apiKey })
  const res = await client.models.generateContent({
    model,
    contents: [{ role: 'user', parts }],
    config: { responseMimeType: 'application/json', responseSchema: schema, temperature, thinkingConfig: { thinkingLevel: thinking === 'low' ? ThinkingLevel.LOW : ThinkingLevel.MEDIUM }, abortSignal: AbortSignal.timeout(240_000) },
  })
  const u = res.usageMetadata
  const r = RATES[model] ?? RATES[DESIGNER]
  const cents = (((u?.promptTokenCount ?? 0) * r.input + ((u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0)) * r.output) / 1e6) * 100
  try {
    return { value: JSON.parse(res.text ?? '') as T, cents }
  } catch {
    throw new Nb3Error('The design came back incomplete. Try again.')
  }
}

export const S = (description?: string): Schema => ({ type: Type.STRING, ...(description ? { description } : {}) })
export const N = (description?: string): Schema => ({ type: Type.NUMBER, ...(description ? { description } : {}) })
export const B = (description?: string): Schema => ({ type: Type.BOOLEAN, ...(description ? { description } : {}) })
export const E = (...values: string[]): Schema => ({ type: Type.STRING, enum: values })
export const A = (items: Schema, description?: string): Schema => ({ type: Type.ARRAY, items, ...(description ? { description } : {}) })
export const O = (properties: Record<string, Schema>, required = Object.keys(properties)): Schema => ({
  type: Type.OBJECT,
  properties,
  required,
  propertyOrdering: Object.keys(properties),
})

/** Someone's pictures, numbered and small enough to send. */
export async function pictureParts(urls: string[], raw?: Buffer[]): Promise<Part[]> {
  const bufs = raw ?? (await Promise.all(urls.map(fetchOwnImage)))
  const jpegs = await Promise.all(bufs.map((b) => sharp(b).rotate().resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 86 }).toBuffer()))
  return jpegs.flatMap((j, i): Part[] => [{ text: `Picture ${i + 1}:` }, { inlineData: { mimeType: 'image/jpeg', data: j.toString('base64') } }])
}

export const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** What someone's picture is, said the same way to every model that sorts them. */
export const PICTURE_ROLES =
  'logo: their own logo. photo: a photo of their own work, place, people or product, good enough to print. object: a product or thing already cut out. inspiration: something noticed out in the world (a wall, a plant, a sign, a poster, a texture) or a casual snapshot: worth taking from, not worth printing. junk: an icon, badge, screenshot, banner full of words, or stock filler'
