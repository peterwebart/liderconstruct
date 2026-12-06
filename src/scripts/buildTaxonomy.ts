/**
 * Builds the storefront taxonomy from the supplier export's own tree.
 *
 *   pnpm taxonomy:build <file.ods> [--out=src/seed/catalog-tree.json]
 *
 * Pure file → file (no DB, no Payload). Order follows first appearance in the
 * export, which is the order the business arranged the catalogue in. Review the
 * diff of the generated JSON in git; `pnpm seed` then upserts it (ADR-0019).
 */
import fs from 'node:fs'
import path from 'node:path'

import { SpreadsheetAdapter } from '../services/import/adapters/SpreadsheetAdapter'
import { mapLiderConstruct } from '../services/import/profiles/liderconstruct'

interface TreeNode {
  title: string
  count: number
  children?: TreeNode[]
}

const args = process.argv.slice(2)
const file = args.find((a) => !a.startsWith('--'))
const out = args.find((a) => a.startsWith('--out='))?.slice(6) ?? 'src/seed/catalog-tree.json'
if (!file) {
  console.error('usage: pnpm taxonomy:build <file.ods> [--out=<json>]')
  process.exit(1)
}

const ext = path.extname(file).slice(1).toLowerCase() || 'ods'
const { products } = mapLiderConstruct(new SpreadsheetAdapter(ext).read(file))

const roots: TreeNode[] = []
let unplaced = 0
for (const p of products) {
  if (p.categoryPath.length === 0) {
    unplaced++
    continue
  }
  let level = roots
  for (const title of p.categoryPath) {
    let node = level.find((n) => n.title.toLowerCase() === title.toLowerCase())
    if (!node) {
      node = { title, count: 0 }
      level.push(node)
    }
    node.count++
    if (p.categoryPath.indexOf(title) < p.categoryPath.length - 1) node.children ??= []
    level = node.children ?? []
    if (!node.children) break
  }
}

const count = (ns: TreeNode[]): number => ns.reduce((n, x) => n + 1 + count(x.children ?? []), 0)
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, JSON.stringify(roots, null, 2) + '\n')
console.log(`Taxonomy: ${roots.length} sections, ${count(roots)} nodes total → ${out}`)
if (unplaced) console.warn(`WARNING: ${unplaced} product(s) have no category path and will be unplaced.`)
