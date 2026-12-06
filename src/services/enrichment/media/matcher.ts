import { aliasKey } from '../../rules/text'

/**
 * Image → product matcher for catalog enrichment.
 *
 * Deliberately conservative: a visual or lexical resemblance is NOT a match.
 * A candidate is only promoted to `high` when a DISTINCTIVE signal agrees
 * (model code, exact name, or a distinctive folder token) AND the winner is
 * unambiguous. Everything else is reported for human review rather than
 * written to the catalog.
 */

export type Confidence = 'high' | 'medium' | 'low' | 'none'

export interface ProductRef {
  id: string
  /** Stable catalog key (legacyKey / base SKU). */
  key: string
  title: string
  brand?: string | null
  category?: string | null
}

export interface ImageRef {
  /** Absolute path on disk. */
  path: string
  /** File name without extension. */
  stem: string
  /** Folder segments below the batch root, nearest-last. */
  folders: string[]
  bytes: number
  /** md5 of file content — used for duplicate detection. */
  hash: string
}

export interface MatchSignal {
  name: 'filename_exact' | 'model_code' | 'folder_token' | 'token_overlap' | 'brand'
  weight: number
  detail: string
}

export interface MatchResult {
  image: ImageRef
  product: ProductRef | null
  score: number
  confidence: Confidence
  signals: MatchSignal[]
  /** Other products that scored within the ambiguity window. */
  rivals: string[]
  reason: string
}

/**
 * Words that carry no identifying power in this catalog. A match resting ONLY
 * on these is rejected — this is what stops "interior.jpg" from being attached
 * to "Usa metal TPC 61FV Interior".
 */
const STOPWORDS = new Set([
  'interior','exterior','alb','alba','negru','neagra','gri','maro','bej','rosu','verde','albastru',
  'mare','mic','mica','set','nou','noua','premium','standard','clasic','super','extra','plus','pro',
  'usa','usi','vopsea','adeziv','mortar','profil','placa','panou','banda','tub','sac','buc','kg','mm','cm','m',
  'pentru','din','cu','si','de','la','in','pe','pvc','metal','lemn','universal','decorativ','model',
])

const tokens = (s: string): string[] => aliasKey(s).split(' ').filter(Boolean)
const distinctive = (s: string): string[] => tokens(s).filter((t) => t.length > 2 && !STOPWORDS.has(t))

/**
 * Model-code-like tokens: contain a digit and are not pure measurements.
 * e.g. "dt5", "287m", "cm11", "111m", "tpc" + "31fe".
 */
function modelCodes(s: string): string[] {
  const out: string[] = []
  const raw = aliasKey(s)
  for (const t of raw.split(' ')) {
    if (!t) continue
    if (/\d/.test(t) && /[a-z]/.test(t) && t.length >= 2) out.push(t)
    else if (/^\d{2,4}$/.test(t)) out.push(t) // bare model numbers like "502", "225"
  }
  // also catch split codes: "dt 116" -> "dt116"
  const joined = raw.replace(/\b([a-z]{1,4}) (\d{1,4})\b/g, '$1$2')
  for (const t of joined.split(' ')) {
    if (/\d/.test(t) && /[a-z]/.test(t) && t.length >= 3 && !out.includes(t)) out.push(t)
  }
  return out
}

function jaccard(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0
  const A = new Set(a)
  const B = new Set(b)
  let inter = 0
  for (const x of A) if (B.has(x)) inter++
  return inter / (A.size + B.size - inter)
}

interface Scored {
  product: ProductRef
  score: number
  signals: MatchSignal[]
}

function scorePair(img: ImageRef, p: ProductRef): Scored | null {
  const signals: MatchSignal[] = []
  let score = 0

  const pDist = distinctive(p.title)
  const pCodes = modelCodes(p.title)

  const stemKey = aliasKey(img.stem)
  const leaf = img.folders.at(-1) ?? ''
  const pathText = img.folders.join(' ')

  // 1. Filename equals the product name outright.
  if (stemKey && stemKey === aliasKey(p.title)) {
    score += 1.0
    signals.push({ name: 'filename_exact', weight: 1.0, detail: img.stem })
  }

  // 2. Model code shared between image path/name and product title.
  const imgCodes = [...new Set([...modelCodes(img.stem), ...modelCodes(pathText)])]
  const codeHit = imgCodes.filter((c) => pCodes.includes(c))
  if (codeHit.length > 0) {
    // A BARE number ("136") is far weaker evidence than an alphanumeric code
    // ("dt136", "ks18"): series prefixes differ while numbers collide, e.g.
    // folder "PU 136" vs product "DT 136". Bare-numeric-only hits are capped
    // below the auto-apply threshold so they land in review, not in the
    // catalog.
    const alnumHit = codeHit.filter((c) => /[a-z]/.test(c))
    const w = alnumHit.length > 0 ? 0.55 + 0.1 * Math.min(2, alnumHit.length - 1) : 0.3
    score += w
    signals.push({
      name: 'model_code',
      weight: w,
      detail: codeHit.join(',') + (alnumHit.length === 0 ? ' (numeric-only)' : ''),
    })
  }

  // 3. Distinctive folder token appearing in the product title.
  const leafDist = distinctive(leaf)
  const leafHit = leafDist.filter((t) => pDist.includes(t))
  if (leafHit.length > 0) {
    const w = 0.35 + 0.1 * Math.min(2, leafHit.length - 1)
    score += w
    signals.push({ name: 'folder_token', weight: w, detail: leafHit.join(',') })
  }

  // 4. Distinctive token overlap between filename and title.
  const stemDist = distinctive(img.stem)
  const ov = jaccard(stemDist, pDist)
  if (ov > 0 && stemDist.length > 0) {
    const w = 0.5 * ov
    score += w
    signals.push({ name: 'token_overlap', weight: Number(w.toFixed(3)), detail: `${ov.toFixed(2)}` })
  }

  // 5. Brand corroboration from the path (supporting only, never sufficient).
  if (p.brand) {
    const b = aliasKey(p.brand)
    if (b.length > 2 && (aliasKey(pathText).includes(b) || stemKey.includes(b))) {
      score += 0.15
      signals.push({ name: 'brand', weight: 0.15, detail: p.brand })
    }
  }

  if (score <= 0) return null

  // Guardrail: reject matches resting solely on non-distinctive evidence.
  const hasDistinctive = signals.some(
    (s) => s.name === 'filename_exact' || s.name === 'model_code' || s.name === 'folder_token',
  )
  if (!hasDistinctive && score < 0.45) return null

  return { product: p, score, signals }
}

export function matchImage(img: ImageRef, products: ProductRef[]): MatchResult {
  const scored: Scored[] = []
  for (const p of products) {
    const s = scorePair(img, p)
    if (s) scored.push(s)
  }
  scored.sort((a, b) => b.score - a.score)

  if (scored.length === 0) {
    return {
      image: img,
      product: null,
      score: 0,
      confidence: 'none',
      signals: [],
      rivals: [],
      reason: 'No distinctive signal matched any catalog product.',
    }
  }

  const best = scored[0]
  const rivals = scored.filter((s) => s !== best && s.score >= best.score - 0.12).slice(0, 3)
  const strong = best.signals.some(
    (s) => s.name === 'filename_exact' || s.name === 'model_code' || s.name === 'folder_token',
  )

  let confidence: Confidence
  let reason: string
  if (rivals.length > 0) {
    confidence = best.score >= 0.9 ? 'medium' : 'low'
    reason = `Ambiguous: ${rivals.length} product(s) scored within 0.12 of the winner.`
  } else if (best.score >= 0.8 && strong) {
    confidence = 'high'
    reason = `Unambiguous match on ${best.signals.map((s) => s.name).join('+')}.`
  } else if (best.score >= 0.5 && strong) {
    confidence = 'medium'
    reason = `Single distinctive signal (${best.signals.map((s) => s.name).join('+')}) but below the auto-apply threshold.`
  } else {
    confidence = 'low'
    reason = 'Weak/non-distinctive evidence only.'
  }

  return {
    image: img,
    product: best.product,
    score: Number(best.score.toFixed(3)),
    confidence,
    signals: best.signals,
    rivals: rivals.map((r) => `${r.product.key} ${r.product.title}`),
    reason,
  }
}

export function matchAll(images: ImageRef[], products: ProductRef[]): MatchResult[] {
  return images.map((img) => matchImage(img, products))
}
