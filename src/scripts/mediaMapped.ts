/**
 * Catalogue image enrichment driven by mapping.csv (ADR-0020).
 *
 *   pnpm media:match <images-dir> --mapping=<mapping.csv> [--source=payload|spreadsheet] [--file=<ods>] [--out=<dir>]
 *   pnpm media:apply <images-dir> --mapping=<mapping.csv> [--tier=high[,medium]] [--twins=skip|all]
 *                    [--replace] [--limit=N] [--dry-run]
 *
 * `match` is read-only and writes a review report. `apply` uploads the matched
 * images to Payload's Media collection and links them to EXISTING products only
 * (never creates products). Safe to re-run: media are keyed by file name, and a
 * product's existing primary image is kept unless --replace is given.
 *
 * Environment comes from the shared CLI bootstrap (ADR-0015).
 */
import './cli/env'

import fs from 'node:fs'
import path from 'node:path'

import type { Payload } from 'payload'
import sharp from 'sharp'

import type { Confidence, ProductRef } from '../services/enrichment/media/matcher'
import {
  matchTitles,
  parseMappingCsv,
  planImages,
  prepareImages,
  type ProductImagePlan,
  type TitleMatch,
} from '../services/enrichment/media/titleMatcher'
import { SpreadsheetAdapter } from '../services/import/adapters/SpreadsheetAdapter'
import { mapLiderConstruct } from '../services/import/profiles/liderconstruct'

const [, , command, ...rest] = process.argv
const imagesDir = rest.find((a) => !a.startsWith('--'))
const opt = (n: string): string | undefined => rest.find((a) => a.startsWith(`--${n}=`))?.split('=').slice(1).join('=')
const flag = (n: string): boolean => rest.includes(`--${n}`)

const usage = (): never => {
  console.error(
    'usage:\n  pnpm media:match <images-dir> --mapping=<csv> [--source=payload|spreadsheet] [--file=<ods>] [--out=<dir>]\n' +
      '  pnpm media:apply <images-dir> --mapping=<csv> [--tier=high,medium] [--twins=skip|all] [--replace] [--limit=N] [--dry-run]',
  )
  process.exit(1)
}
if (!['match', 'apply'].includes(command ?? '') || !imagesDir || !opt('mapping')) usage()

const csvCell = (v: unknown): string => {
  const s = String(v ?? '')
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function productsFromSpreadsheet(file: string): ProductRef[] {
  const ext = path.extname(file).slice(1).toLowerCase() || 'ods'
  return mapLiderConstruct(new SpreadsheetAdapter(ext).read(file)).products.map((p) => ({
    id: p.legacyKey,
    key: p.legacyKey,
    title: p.title,
    brand: p.brandSource,
    category: p.categoryPath.at(-1) ?? null,
  }))
}

async function productsFromDb(payload: Payload): Promise<ProductRef[]> {
  const res = await payload.find({
    collection: 'products',
    limit: 100000,
    pagination: false,
    depth: 0,
    select: { title: true, legacyKey: true },
  })
  return res.docs.map((d) => ({
    id: String(d.id),
    key: String(d.legacyKey ?? d.id),
    title: String(d.title ?? ''),
  }))
}

function writeReport(outDir: string, matches: TitleMatch[], products: ProductRef[], plans: ProductImagePlan[]): string {
  fs.mkdirSync(outDir, { recursive: true })
  const header = 'image,zip,group_shot,confidence,action,score,margin,product_sku,product_title,twins,runner_up,reason,source_title'
  const rows = matches.map((m) => {
    const action = m.confidence === 'high' ? 'apply' : m.confidence === 'none' ? 'skip-unmatched' : 'review'
    return [
      m.image.file,
      m.image.zip,
      m.image.shot,
      m.confidence,
      action,
      m.score,
      m.margin,
      m.product?.key ?? '',
      m.product?.title ?? '',
      m.twins.map((t) => `${t.key} ${t.title}`).join(' | '),
      m.runnerUp,
      m.reason,
      m.image.tokens.join(' '),
    ]
      .map(csvCell)
      .join(',')
  })
  fs.writeFileSync(path.join(outDir, 'matches.csv'), [header, ...rows].join('\n'))

  const withImage = new Set(plans.map((p) => p.product.key))
  fs.writeFileSync(
    path.join(outDir, 'products-without-image.csv'),
    ['sku,title', ...products.filter((p) => !withImage.has(p.key)).map((p) => `${csvCell(p.key)},${csvCell(p.title)}`)].join('\n'),
  )

  const count = (c: Confidence): number => matches.filter((m) => m.confidence === c).length
  const summary = [
    'IMAGE ↔ PRODUCT MATCH REPORT (read-only)',
    '',
    `Images in mapping:               ${matches.length}`,
    `Catalogue products:              ${products.length}`,
    '',
    `High (auto-apply):               ${count('high')}`,
    `Medium (review):                 ${count('medium')}`,
    `Low (review):                    ${count('low')}`,
    `No match:                        ${count('none')}`,
    '',
    `Products that would get images:  ${plans.length}`,
    `Products without an image:       ${products.length - plans.length}`,
    `Gallery images (extra shots):    ${plans.reduce((n, p) => n + p.gallery.length, 0)}`,
  ].join('\n')
  fs.writeFileSync(path.join(outDir, 'summary.txt'), summary + '\n')
  return summary
}

async function loadMatches(products: ProductRef[]): Promise<TitleMatch[]> {
  const rows = parseMappingCsv(fs.readFileSync(opt('mapping') as string, 'utf8'))
  const missing = rows.filter((r) => !fs.existsSync(path.join(imagesDir as string, r.newFilename)))
  if (missing.length) {
    console.warn(`WARNING: ${missing.length} mapped file(s) not found in ${imagesDir} (e.g. ${missing[0].newFilename}). They are skipped.`)
  }
  const present = rows.filter((r) => !missing.includes(r))
  return matchTitles(prepareImages(present), products)
}

async function runMatch(): Promise<void> {
  let products: ProductRef[]
  if ((opt('source') ?? 'payload') === 'spreadsheet') {
    const file = opt('file')
    if (!file) throw new Error('--source=spreadsheet requires --file=<ods>')
    products = productsFromSpreadsheet(file)
  } else {
    const { getCliPayload } = await import('./cli/bootstrap')
    products = await productsFromDb(await getCliPayload())
  }
  const matches = await loadMatches(products)
  const plans = planImages(matches)
  const out = opt('out') ?? 'enrichment-report'
  console.log(writeReport(out, matches, products, plans))
  console.log(`\nReport: ${out}/ (matches.csv, products-without-image.csv, summary.txt)\nREAD-ONLY — nothing was written to the catalogue.`)
}

async function runApply(): Promise<void> {
  const tiers = (opt('tier') ?? 'high').split(',') as Confidence[]
  const dry = flag('dry-run')
  const replace = flag('replace')
  const limit = opt('limit') ? Number(opt('limit')) : Infinity
  const { getCliPayload } = await import('./cli/bootstrap')
  const payload = await getCliPayload()

  const products = await productsFromDb(payload)
  const idByKey = new Map(products.map((p) => [p.key, Number(p.id)]))
  const matches = await loadMatches(products)

  // Twins (identical titles): optionally attach to every twin.
  let working = matches
  if ((opt('twins') ?? 'skip') === 'all') {
    working = matches.flatMap((m) =>
      m.twins.length && tiers.includes(m.confidence) ? [m, ...m.twins.map((t) => ({ ...m, product: t, twins: [] as ProductRef[] }))] : [m],
    )
  } else {
    working = matches.filter((m) => m.twins.length === 0)
  }
  const plans = planImages(working, tiers).slice(0, limit)
  console.log(`Plan: ${plans.length} product(s), tiers=${tiers.join('+')}${dry ? ' [DRY RUN]' : ''}`)

  const mediaId = new Map<string, number>()
  const repaired: string[] = []
  const failed: { sku: string; reason: string }[] = []
  const ensureMedia = async (file: string, alt: string): Promise<number> => {
    const known = mediaId.get(file)
    if (known) return known
    const found = await payload.find({ collection: 'media', where: { filename: { equals: file } }, limit: 1, depth: 0 })
    if (found.docs[0]) {
      mediaId.set(file, found.docs[0].id)
      return found.docs[0].id
    }
    const full = path.join(imagesDir as string, file)
    const upload = (data: Buffer): Promise<{ id: number }> =>
      payload.create({
        collection: 'media',
        data: { alt },
        file: { data, mimetype: 'image/jpeg', name: file, size: data.length },
        locale: 'ro',
      })
    let doc: { id: number }
    try {
      doc = await upload(fs.readFileSync(full))
    } catch {
      // A few exports are cut a few bytes short; libvips refuses them. Re-encode
      // tolerantly (visually identical) and retry once.
      repaired.push(file)
      doc = await upload(await sharp(full, { failOn: 'none' }).jpeg({ quality: 90, mozjpeg: true }).toBuffer())
    }
    mediaId.set(file, doc.id)
    return doc.id
  }

  let linked = 0
  let kept = 0
  let uploaded = 0
  for (const plan of plans) {
    const id = idByKey.get(plan.product.key)
    if (id == null) continue
    const doc = await payload.findByID({ collection: 'products', id, depth: 0 })
    const hasPrimary = Boolean(doc.primaryImage)
    if (hasPrimary && !replace) {
      kept++
      continue
    }
    if (dry) {
      linked++
      continue
    }
    try {
      const before = mediaId.size
      const primary = await ensureMedia(plan.primary, plan.product.title)
      const gallery: number[] = []
      for (const g of plan.gallery) gallery.push(await ensureMedia(g, plan.product.title))
      uploaded += mediaId.size - before
      await payload.update({
        collection: 'products',
        id,
        data: { primaryImage: primary, gallery },
        depth: 0,
        draft: false,
      })
      linked++
    } catch (e) {
      failed.push({ sku: plan.product.key, reason: e instanceof Error ? e.message : String(e) })
    }
    if (linked % 100 === 0) console.log(`  …${linked}/${plans.length}`)
  }
  if (repaired.length) console.log(`Re-encoded ${repaired.length} slightly truncated file(s): ${repaired.join(', ')}`)
  if (failed.length) {
    console.log(`FAILED for ${failed.length} product(s):`)
    for (const f of failed.slice(0, 20)) console.log(`  ${f.sku}: ${f.reason}`)
  }
  console.log(
    `${dry ? 'WOULD LINK' : 'Linked'}: ${linked} product(s); kept existing image on ${kept}; uploaded ${uploaded} new media file(s).`,
  )
}

void (command === 'match' ? runMatch() : runApply()).then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(`\n[media:${command}] failed:`, e instanceof Error ? e.message : e)
    process.exit(1)
  },
)
