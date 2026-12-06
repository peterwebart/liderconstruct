import { aliasKey } from './normalizer'

/**
 * Taxonomy resolution by source path (ADR-0019).
 *
 * The 2026 supplier export carries its own 3-level tree
 * (Categorie > Subcategorie nivel 1 > nivel 2). A product is placed on the
 * DEEPEST node its path reaches, so no alias guessing is involved. Keys are
 * normalised per level and joined with ">" so a title can never collide
 * across levels.
 */
export const categoryPathKey = (path: readonly string[]): string => path.map(aliasKey).join('>')

/** Resolve the deepest existing node for `path`, falling back to shorter prefixes. */
export function resolveCategoryByPath(
  path: readonly string[],
  nodes: ReadonlyMap<string, number>,
): { id: number; depth: number } | undefined {
  for (let i = path.length; i >= 1; i--) {
    const id = nodes.get(categoryPathKey(path.slice(0, i)))
    if (id != null) return { id, depth: i }
  }
  return undefined
}
