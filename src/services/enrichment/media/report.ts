import type { Confidence, ImageRef, MatchResult } from './matcher'

/** Review artefacts for the enrichment run (never written to the catalog). */

export interface EnrichmentSummary {
  imagesReceived: number
  uniqueImages: number
  duplicateFiles: number
  high: number
  medium: number
  low: number
  unmatched: number
  distinctProductsMatched: number
}

export function summarize(
  results: MatchResult[],
  duplicates: Map<string, ImageRef[]>,
): EnrichmentSummary {
  const count = (c: Confidence): number => results.filter((r) => r.confidence === c).length
  const products = new Set(
    results.filter((r) => r.product && r.confidence !== 'none').map((r) => r.product?.key),
  )
  return {
    imagesReceived: results.length,
    uniqueImages: results.length - [...duplicates.values()].reduce((n, v) => n + v.length - 1, 0),
    duplicateFiles: [...duplicates.values()].reduce((n, v) => n + v.length - 1, 0),
    high: count('high'),
    medium: count('medium'),
    low: count('low'),
    unmatched: count('none'),
    distinctProductsMatched: products.size,
  }
}

const csvCell = (v: unknown): string => {
  const s = String(v ?? '')
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(results: MatchResult[], root: string): string {
  const header = [
    'image','folder','product','sku','confidence','score','signals','category','action','reason','rivals',
  ].join(',')
  const rows = results.map((r) => {
    const action =
      r.confidence === 'high' ? 'apply' : r.confidence === 'none' ? 'skip-unmatched' : 'review'
    return [
      r.image.path.replace(root, '').replace(/^\//, ''),
      r.image.folders.join('/'),
      r.product?.title ?? '',
      r.product?.key ?? '',
      r.confidence,
      r.score,
      r.signals.map((s) => `${s.name}:${s.detail}`).join(' | '),
      r.product?.category ?? '',
      action,
      r.reason,
      r.rivals.join(' | '),
    ]
      .map(csvCell)
      .join(',')
  })
  return [header, ...rows].join('\n')
}

export function renderSummary(s: EnrichmentSummary): string {
  return [
    'CATALOG ENRICHMENT REPORT (DRY RUN — nothing written)',
    '',
    `Images received:            ${s.imagesReceived}`,
    `Unique images:              ${s.uniqueImages}`,
    `Duplicate files:            ${s.duplicateFiles}`,
    '',
    `High confidence (auto):     ${s.high}`,
    `Medium — needs review:      ${s.medium}`,
    `Low — needs review:         ${s.low}`,
    `Unmatched:                  ${s.unmatched}`,
    '',
    `Distinct products matched:  ${s.distinctProductsMatched}`,
    `Products updated:           0 (dry run)`,
    `New products created:       0 (never — enrichment only updates)`,
  ].join('\n')
}
