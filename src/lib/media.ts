import type { Payload } from 'payload'

/**
 * Media URL resolution for storefront reads. Products store the Media id
 * (depth 0 everywhere for speed), so pages resolve the handful of images they
 * actually render in ONE batched query instead of populating relations.
 */
export interface MediaUrls {
  id: number
  /** Original upload. */
  url: string
  /** 640 px — listing cards. */
  card: string
  /** 1280 px — product gallery / OG image. */
  feature: string
  alt: string | null
}

interface MediaDocLike {
  id: number
  url?: string | null
  alt?: string | null
  sizes?: { card?: { url?: string | null }; feature?: { url?: string | null } } | null
}

export async function loadMediaUrls(
  payload: Payload,
  ids: (number | null | undefined)[],
  locale: 'ro' | 'ru' = 'ro',
): Promise<Map<number, MediaUrls>> {
  const wanted = [...new Set(ids.filter((n): n is number => typeof n === 'number'))]
  const out = new Map<number, MediaUrls>()
  if (wanted.length === 0) return out
  const res = await payload.find({
    collection: 'media',
    where: { id: { in: wanted } },
    limit: wanted.length,
    pagination: false,
    depth: 0,
    locale,
  })
  for (const d of res.docs as MediaDocLike[]) {
    if (!d.url) continue
    out.set(d.id, {
      id: d.id,
      url: d.url,
      card: d.sizes?.card?.url || d.url,
      feature: d.sizes?.feature?.url || d.url,
      alt: d.alt ?? null,
    })
  }
  return out
}

/** Relationship value → id (depth 0 gives a number, populated gives an object). */
export const relId = (v: unknown): number | null =>
  typeof v === 'number' ? v : typeof v === 'object' && v !== null && 'id' in v ? Number((v as { id: number }).id) : null
