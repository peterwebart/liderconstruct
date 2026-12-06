import type { Confidence, ProductRef } from './matcher'

/**
 * Title-based image → product matcher (ADR-0020).
 *
 * The image library was exported from the previous site together with a
 * mapping.csv whose `original_filename` is the old product page's title slug
 * (e.g. "Gips-carton-12-5-mm-Antifoc-Knauf-gipsocarton-magazin-…-preturi.png").
 * That is far stronger evidence than the (truncated, renumbered) file name or a
 * folder, so matching is done on the cleaned ORIGINAL title against the new
 * catalogue titles.
 *
 * Conservative by construction: a product is only auto-attached ("high") when
 * the title agrees almost completely, no numeric token disagrees (so 9,5 mm is
 * never attached to a 12,5 mm product) and the runner-up is clearly worse.
 * Identical-title twins cannot be told apart by name, so they are reported
 * separately instead of guessed.
 */

export interface MappingRow {
  newFilename: string
  zipNumber: string
  categoryFolder: string
  originalRelativePath: string
  originalFilename: string
}

export interface MappedImage {
  file: string
  zip: string
  categoryFolder: string
  originalFilename: string
  /** Cleaned title tokens used for matching. */
  tokens: string[]
  /** Images of the same product page share a group; `shot` orders them (1 = main). */
  groupKey: string
  shot: number
}

export interface TitleMatch {
  image: MappedImage
  product: ProductRef | null
  /** Other products with an identical title (cannot be distinguished by name). */
  twins: ProductRef[]
  score: number
  margin: number
  confidence: Confidence
  runnerUp: string
  reason: string
}

const SITE_NOISE = 'magazin materiale de constructii catalog de preturi'

export function norm(s: string): string[] {
  const t = s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/([a-z])(\d)/g, '$1 $2')
  return t.split(' ').filter(Boolean)
}
const SITE_TOKENS = new Set(norm(SITE_NOISE))
const isNum = (t: string): boolean => /^\d+$/.test(t)

/** Parse mapping.csv (RFC-4180-ish; quoted cells supported). */
export function parseMappingCsv(text: string): MappingRow[] {
  const rows: string[][] = []
  let cell = ''
  let row: string[] = []
  let q = false
  const src = text.replace(/^﻿/, '')
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (q) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') q = false
      else cell += c
    } else if (c === '"') q = true
    else if (c === ',') {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(cell)
      cell = ''
      if (row.some((x) => x !== '')) rows.push(row)
      row = []
    } else cell += c
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }
  const [head, ...body] = rows
  const idx = (n: string): number => head.indexOf(n)
  const need = ['new_filename', 'zip_number', 'category_folder', 'original_relative_path', 'original_filename']
  for (const n of need) if (idx(n) < 0) throw new Error(`mapping.csv: missing column "${n}"`)
  return body.map((r) => ({
    newFilename: r[idx('new_filename')],
    zipNumber: r[idx('zip_number')],
    categoryFolder: r[idx('category_folder')],
    originalRelativePath: r[idx('original_relative_path')],
    originalFilename: r[idx('original_filename')],
  }))
}

/**
 * Cleans titles: strips extension, "foto-N" suffix and the site boilerplate,
 * then removes the category words the old site appended to every title. Those
 * are learned per folder (a trailing token that ends ≥8% of that folder's
 * titles, and ≥4 titles) rather than hard-coded.
 */
export function prepareImages(rows: MappingRow[]): MappedImage[] {
  const items = rows.map((r) => {
    let stem = r.originalFilename.replace(/\.[a-z0-9]+$/i, '')
    const m = /[-_ ]?foto[-_ ]?(\d+)$/i.exec(stem)
    const shot = m ? Number(m[1]) : 1
    if (m) stem = stem.slice(0, m.index)
    const tokens = norm(stem).filter((t) => !SITE_TOKENS.has(t))
    return { r, tokens, shot }
  })

  const byFolder = new Map<string, typeof items>()
  for (const it of items) byFolder.set(it.r.categoryFolder, [...(byFolder.get(it.r.categoryFolder) ?? []), it])
  for (const group of byFolder.values()) {
    for (let pass = 0; pass < 8; pass++) {
      const counts = new Map<string, number>()
      for (const it of group) {
        if (it.tokens.length > 2) {
          const last = it.tokens[it.tokens.length - 1]
          counts.set(last, (counts.get(last) ?? 0) + 1)
        }
      }
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
      if (!top || top[1] < 4 || top[1] / group.length < 0.08) break
      for (const it of group) {
        if (it.tokens.length > 2 && it.tokens[it.tokens.length - 1] === top[0]) it.tokens.pop()
      }
    }
  }

  return items.map((it) => ({
    file: it.r.newFilename,
    zip: it.r.zipNumber,
    categoryFolder: it.r.categoryFolder,
    originalFilename: it.r.originalFilename,
    tokens: it.tokens,
    groupKey: `${it.r.categoryFolder}::${it.tokens.join(' ')}`,
    shot: it.shot,
  }))
}

export function matchTitles(images: MappedImage[], products: ProductRef[]): TitleMatch[] {
  const prod = products.map((p) => ({ p, toks: norm(p.title) }))
  const df = new Map<string, number>()
  for (const x of prod) for (const t of new Set(x.toks)) df.set(t, (df.get(t) ?? 0) + 1)
  const N = prod.length
  const idf = (t: string): number => Math.log((N + 1) / ((df.get(t) ?? 0) + 1)) + 0.2
  const sum = (s: Iterable<string>): number => {
    let w = 0
    for (const t of s) w += idf(t)
    return w
  }

  // Group results are computed once per group (same tokens ⇒ same answer).
  const cache = new Map<string, Omit<TitleMatch, 'image'>>()

  const compute = (tokens: string[]): Omit<TitleMatch, 'image'> => {
    const A = new Set(tokens)
    const wA = sum(A)
    const scored: { p: ProductRef; toks: string[]; score: number; numClash: boolean }[] = []
    for (const x of prod) {
      const B = new Set(x.toks)
      const inter = [...A].filter((t) => B.has(t))
      if (inter.length === 0) continue
      const wi = sum(inter)
      let s = 0.65 * (wi / sum(B)) + 0.35 * (wi / wA)
      const aNumMissing = [...A].filter((t) => isNum(t) && !B.has(t)).length
      const bNumMissing = [...B].filter((t) => isNum(t) && !A.has(t)).length
      s = Math.max(0, s - 0.12 * aNumMissing - 0.06 * bNumMissing)
      scored.push({ p: x.p, toks: x.toks, score: s, numClash: aNumMissing > 0 })
    }
    scored.sort((a, b) => b.score - a.score)
    if (scored.length === 0 || scored[0].score < 0.35) {
      return { product: null, twins: [], score: scored[0]?.score ?? 0, margin: 0, confidence: 'none', runnerUp: '', reason: 'No catalogue title is close enough.' }
    }
    const best = scored[0]
    const sameTitle = (t: string[]): boolean => t.join(' ') === best.toks.join(' ')
    const twins = scored.filter((s) => s !== best && sameTitle(s.toks) && s.score >= best.score - 1e-9).map((s) => s.p)
    const other = scored.find((s) => s !== best && !sameTitle(s.toks))
    const margin = best.score - (other?.score ?? 0)
    const runnerUp = other ? `${other.p.key} ${other.p.title} (${other.score.toFixed(2)})` : ''

    let confidence: Confidence
    let reason: string
    if (twins.length > 0) {
      confidence = best.score >= 0.8 ? 'medium' : 'low'
      reason = `${twins.length + 1} catalogue products share this exact title — cannot be told apart by name.`
    } else if (best.score >= 0.8 && margin >= 0.1 && !best.numClash) {
      confidence = 'high'
      reason = 'Title agrees; no numeric conflict; runner-up clearly worse.'
    } else if (best.score >= 0.6 && margin >= 0.05) {
      confidence = 'medium'
      reason = best.numClash ? 'A number in the image title is absent from the product.' : 'Good title overlap but below the auto-apply bar.'
    } else {
      confidence = 'low'
      reason = margin < 0.05 ? 'Runner-up scores almost as well (ambiguous).' : 'Weak title overlap.'
    }
    return { product: best.p, twins, score: Number(best.score.toFixed(3)), margin: Number(margin.toFixed(3)), confidence, runnerUp, reason }
  }

  return images.map((image) => {
    let r = cache.get(image.groupKey)
    if (!r) {
      r = compute(image.tokens)
      cache.set(image.groupKey, r)
    }
    return { image, ...r }
  })
}

/** Per product: main image + gallery, from the confident matches only. */
export interface ProductImagePlan {
  product: ProductRef
  primary: string
  gallery: string[]
  /** Distinct source groups that matched this product with high confidence. */
  groups: number
}

export function planImages(matches: TitleMatch[], tiers: Confidence[] = ['high']): ProductImagePlan[] {
  const byProduct = new Map<string, TitleMatch[]>()
  for (const m of matches) {
    if (!m.product || !tiers.includes(m.confidence)) continue
    byProduct.set(m.product.key, [...(byProduct.get(m.product.key) ?? []), m])
  }
  const out: ProductImagePlan[] = []
  for (const list of byProduct.values()) {
    // Strongest group first, then shot order (foto-1 is the main picture).
    list.sort((a, b) => b.score - a.score || a.image.groupKey.localeCompare(b.image.groupKey) || a.image.shot - b.image.shot)
    const [first, ...rest] = list
    out.push({
      product: first.product as ProductRef,
      primary: first.image.file,
      gallery: rest.map((m) => m.image.file),
      groups: new Set(list.map((m) => m.image.groupKey)).size,
    })
  }
  return out
}
