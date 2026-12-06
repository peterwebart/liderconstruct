import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import type { ImageRef, ProductRef } from './matcher'

/**
 * Input adapters for the media matcher. The matcher itself is pure, so the
 * catalog can come from Payload (normal operation) or from a supplier
 * spreadsheet (offline dry-run, before the data is imported). No parallel
 * product store is created — these only read.
 */

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.jfif'])

/** Recursively collect images under `root`, recording folder context. */
export function collectImages(root: string): ImageRef[] {
  const out: ImageRef[] = []
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
        continue
      }
      const ext = path.extname(entry.name).toLowerCase()
      if (!IMAGE_EXT.has(ext)) continue
      const rel = path.relative(root, full)
      const folders = path.dirname(rel).split(path.sep).filter((s) => s && s !== '.')
      const buf = fs.readFileSync(full)
      out.push({
        path: full,
        stem: path.basename(entry.name, ext),
        folders,
        bytes: buf.length,
        hash: createHash('md5').update(buf).digest('hex'),
      })
    }
  }
  walk(root)
  return out
}

/** Group images that are byte-identical. Returns hash -> paths. */
export function duplicateGroups(images: ImageRef[]): Map<string, ImageRef[]> {
  const byHash = new Map<string, ImageRef[]>()
  for (const i of images) {
    byHash.set(i.hash, [...(byHash.get(i.hash) ?? []), i])
  }
  return new Map([...byHash.entries()].filter(([, v]) => v.length > 1))
}

/** Catalog from the live Payload database (normal operation). */
export async function productsFromPayload(payload: {
  find: (args: Record<string, unknown>) => Promise<{ docs: Record<string, unknown>[] }>
}): Promise<ProductRef[]> {
  const res = await payload.find({
    collection: 'products',
    limit: 100000,
    pagination: false,
    depth: 1,
    select: { title: true, legacyKey: true, brand: true, category: true },
  })
  return res.docs.map((d) => {
    const brand = d.brand as { name?: string } | number | null | undefined
    const category = d.category as { title?: string } | number | null | undefined
    return {
      id: String(d.id),
      key: String(d.legacyKey ?? d.id),
      title: String(d.title ?? ''),
      brand: typeof brand === 'object' && brand ? (brand.name ?? null) : null,
      category: typeof category === 'object' && category ? (category.title ?? null) : null,
    }
  })
}
