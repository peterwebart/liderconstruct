/**
 * Catalog media enrichment — matcher & review report.
 *
 *   pnpm match:media <images-dir> [--source=payload|spreadsheet] [--file=<ods>] [--out=<dir>]
 *
 * DRY RUN ONLY: this command never writes to the catalog. It produces a review
 * report (summary + CSV + JSON) so matches can be approved before anything is
 * applied. Safe to run repeatedly; it is read-only by construction.
 *
 * Environment comes from the shared CLI bootstrap (ADR-0015).
 */
import './cli/env'

import fs from 'node:fs'
import path from 'node:path'

import { SpreadsheetAdapter } from '../services/import/adapters/SpreadsheetAdapter'
import { matchAll, type ProductRef } from '../services/enrichment/media/matcher'
import { collectImages, duplicateGroups, productsFromPayload } from '../services/enrichment/media/sources'
import { renderSummary, summarize, toCsv } from '../services/enrichment/media/report'

const args = process.argv.slice(2)
const imagesDir = args.find((a) => !a.startsWith('--'))
const opt = (name: string): string | undefined =>
  args.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=')

if (!imagesDir) {
  console.error('usage: pnpm match:media <images-dir> [--source=payload|spreadsheet] [--file=<ods>] [--out=<dir>]')
  process.exit(1)
}

const source = (opt('source') ?? 'payload') as 'payload' | 'spreadsheet'
const outDir = opt('out') ?? 'enrichment-report'

/** Catalog from a supplier spreadsheet — used for offline dry runs. */
function productsFromSpreadsheet(file: string): ProductRef[] {
  const sheets = new SpreadsheetAdapter('ods').read(file)
  const produse = sheets.find((s) => /produse/i.test(s.name)) ?? sheets[0]
  const out: ProductRef[] = []
  for (const row of produse.rows) {
    const r = row as Record<string, unknown>
    const title = typeof r['Denumire'] === 'string' ? r['Denumire'].trim() : ''
    if (!title) continue
    const variations = typeof r['Variații'] === 'string' ? r['Variații'] : ''
    const key = variations.split(',')[0]?.trim().replace(/\/\d+$/, '') || title
    out.push({
      id: key,
      key,
      title,
      brand: typeof r['Brand'] === 'string' ? r['Brand'].trim() : null,
      category: typeof r['Categorie'] === 'string' ? r['Categorie'].trim() : null,
    })
  }
  return out
}

async function main(): Promise<void> {
  let products: ProductRef[]
  if (source === 'spreadsheet') {
    const file = opt('file')
    if (!file) throw new Error('--source=spreadsheet requires --file=<path-to-ods>')
    products = productsFromSpreadsheet(file)
    console.log(`Catalog source: spreadsheet (${products.length} products)`)
  } else {
    const { getCliPayload } = await import('./cli/bootstrap')
    const payload = await getCliPayload()
    products = await productsFromPayload(payload as never)
    console.log(`Catalog source: Payload database (${products.length} products)`)
  }
  if (products.length === 0) throw new Error('Catalog is empty — nothing to match against.')

  const images = collectImages(imagesDir as string)
  console.log(`Images found: ${images.length}`)
  const dups = duplicateGroups(images)
  const results = matchAll(images, products)
  const summary = summarize(results, dups)

  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'report.csv'), toCsv(results, imagesDir as string))
  fs.writeFileSync(
    path.join(outDir, 'report.json'),
    JSON.stringify(
      {
        summary,
        duplicates: [...dups.values()].map((g) => g.map((i) => path.relative(imagesDir as string, i.path))),
        results: results.map((r) => ({
          image: path.relative(imagesDir as string, r.image.path),
          product: r.product?.title ?? null,
          sku: r.product?.key ?? null,
          confidence: r.confidence,
          score: r.score,
          signals: r.signals,
          rivals: r.rivals,
          reason: r.reason,
        })),
      },
      null,
      2,
    ),
  )
  fs.writeFileSync(path.join(outDir, 'summary.txt'), renderSummary(summary))
  console.log('\n' + renderSummary(summary))
  console.log(`\nReport written to ${outDir}/ (report.csv, report.json, summary.txt)`)
  console.log('DRY RUN — no catalog records were modified.')
}

void main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error('\n[match:media] failed:', e instanceof Error ? e.message : e)
    process.exit(1)
  },
)
