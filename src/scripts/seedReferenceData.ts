/**
 * Seeds the taxonomy (from src/seed/catalog-tree.json) + canonical Units +
 * Brands + registry attributes. Idempotent.
 * Run with:  pnpm seed  (env via the shared CLI bootstrap — src/scripts/cli)
 * The tree is derived from the supplier export, never from free-text aliases.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import type { Payload } from 'payload'

import type { Attribute, Brand, Category } from '../payload-types'
import { slugify } from '../services/import/normalizer'
import { runCli } from './cli/bootstrap'

const dirname = path.dirname(fileURLToPath(import.meta.url))
interface TaxNode {
  title: string
  children?: TaxNode[]
}

const LEVELS: Category['level'][] = ['section', 'category', 'subcategory', 'family']

interface SeedAttribute {
  key: string
  displayName: string
  dataType: Attribute['dataType']
  group: Attribute['group']
  isFilterable: boolean
  isSearchable: boolean
  isComparable: boolean
  displayPriority: number
}

interface SeedUnit {
  code: string
  label: string
  symbol?: string
  aliases: string[]
}
interface SeedBrand {
  name: string
  slug: string
  status: Brand['status']
  source: string
  aliases: string[]
}

async function seedAttributes(payload: Payload): Promise<number> {
  const attrs = JSON.parse(
    readFileSync(path.resolve(dirname, '../seed/attributes.json'), 'utf8'),
  ) as SeedAttribute[]
  for (const a of attrs) {
    const existing = await payload.find({ collection: 'attributes', where: { key: { equals: a.key } }, limit: 1, depth: 0 })
    const data = { ...a, appliesToVariation: false }
    if (existing.docs[0]) await payload.update({ collection: 'attributes', id: existing.docs[0].id, data, depth: 0 })
    else await payload.create({ collection: 'attributes', data, depth: 0 })
  }
  return attrs.length
}

async function seedUnits(payload: Payload): Promise<number> {
  const units = JSON.parse(readFileSync(path.resolve(dirname, '../seed/units.json'), 'utf8')) as SeedUnit[]
  for (const u of units) {
    const existing = await payload.find({ collection: 'units', where: { code: { equals: u.code } }, limit: 1, depth: 0 })
    const data = { code: u.code, label: u.label, symbol: u.symbol, aliases: u.aliases }
    if (existing.docs[0]) await payload.update({ collection: 'units', id: existing.docs[0].id, data, depth: 0 })
    else await payload.create({ collection: 'units', data, depth: 0 })
  }
  return units.length
}

async function seedBrands(payload: Payload): Promise<number> {
  const brands = JSON.parse(readFileSync(path.resolve(dirname, '../seed/brands.json'), 'utf8')) as SeedBrand[]
  for (const b of brands) {
    const existing = await payload.find({ collection: 'brands', where: { slug: { equals: b.slug } }, limit: 1, depth: 0 })
    const data = { name: b.name, slug: b.slug, status: b.status, source: b.source, aliases: b.aliases }
    if (existing.docs[0]) await payload.update({ collection: 'brands', id: existing.docs[0].id, data, depth: 0 })
    else await payload.create({ collection: 'brands', data, depth: 0 })
  }
  return brands.length
}

async function seedNode(
  payload: Payload,
  node: TaxNode,
  level: number,
  parent: number | null,
  displayOrder: number,
  seen: Set<number>,
): Promise<void> {
  const slug = slugify(node.title)
  // Identity = slug + level + parent, so identical titles under different
  // parents never merge (ADR-0019).
  const existing = await payload.find({
    collection: 'categories',
    where: {
      and: [
        { slug: { equals: slug } },
        { level: { equals: LEVELS[level] } },
        parent == null ? { parent: { exists: false } } : { parent: { equals: parent } },
      ],
    },
    limit: 1,
    depth: 0,
    locale: 'ro',
  })
  const data = { title: node.title, level: LEVELS[level], parent: parent ?? undefined, displayOrder }
  let id: number
  if (existing.docs[0]) {
    id = existing.docs[0].id
    await payload.update({ collection: 'categories', id, data, depth: 0, locale: 'ro' })
  } else {
    const created = await payload.create({
      collection: 'categories',
      data: { ...data, slug },
      depth: 0,
      locale: 'ro',
    })
    id = created.id
  }
  seen.add(id)
  let i = 0
  for (const child of node.children ?? []) await seedNode(payload, child, level + 1, id, (i++ + 1) * 10, seen)
}

/**
 * The taxonomy is generated from the supplier export (`pnpm taxonomy:build`)
 * and committed as src/seed/catalog-tree.json. Order = order of the export.
 */
function loadTree(): TaxNode[] {
  return JSON.parse(readFileSync(path.resolve(dirname, '../seed/catalog-tree.json'), 'utf8')) as TaxNode[]
}

/**
 * `pnpm seed --prune`: removes nodes from an OLDER taxonomy that are not in the
 * tree. A node is only deleted when it holds no products and has no children,
 * so run it after `pnpm import:catalog` has re-pointed products. Stale nodes can
 * otherwise shadow new ones that share a slug.
 */
async function pruneStaleNodes(payload: Payload, keep: Set<number>): Promise<number> {
  let removed = 0
  for (let pass = 0; pass < 6; pass++) {
    const all = await payload.find({ collection: 'categories', limit: 5000, pagination: false, depth: 0 })
    const parents = new Set(all.docs.map((c) => (typeof c.parent === 'number' ? c.parent : c.parent?.id)))
    let changed = false
    for (const c of all.docs) {
      if (keep.has(c.id) || parents.has(c.id)) continue
      const used = await payload.count({ collection: 'products', where: { category: { equals: c.id } } })
      if (used.totalDocs > 0) continue
      await payload.delete({ collection: 'categories', id: c.id })
      removed++
      changed = true
    }
    if (!changed) break
  }
  return removed
}

const countNodes = (ns: TaxNode[]): number => ns.reduce((n, x) => n + 1 + countNodes(x.children ?? []), 0)

void runCli('seed', async (payload) => {
  const units = await seedUnits(payload)
  const brands = await seedBrands(payload)
  const attributes = await seedAttributes(payload)
  const tree = loadTree()
  const seen = new Set<number>()
  let order = 0
  for (const section of tree) await seedNode(payload, section, 0, null, (order++ + 1) * 10, seen)
  const pruned = process.argv.includes('--prune') ? await pruneStaleNodes(payload, seen) : 0
  const cats = await payload.count({ collection: 'categories' })
  payload.logger.info(
    `Seed complete: ${units} units, ${brands} brands, ${attributes} registry attributes, ${cats.totalDocs} taxonomy nodes (tree has ${countNodes(tree)})${pruned ? `; pruned ${pruned} stale node(s)` : ''}.`,
  )
})
