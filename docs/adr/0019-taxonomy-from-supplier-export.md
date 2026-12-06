# ADR-0019 — Storefront taxonomy is generated from the supplier export

Status: accepted · 2026-12-05

## Context
The first import mapped free-text supplier categories to a hand-made internal
tree through an alias list (`category-aliases.json`). The December 2026 export
(`Produse` sheet) now carries the business's own, curated 3-level tree:
`Categorie › Subategorie nivel 1 › Subategorie nivel 2` (23 / 66 / 36 nodes,
2,332 products). Re-deriving or aliasing it would only reintroduce guessing.

## Decision
* The export is the source of truth. `pnpm taxonomy:build <file>` writes
  `src/seed/catalog-tree.json` (order = order of first appearance, i.e. the
  business's own ordering). The file is committed so changes are reviewable.
* `pnpm seed` upserts that tree as Section › Category › Subcategory. Node
  identity is **slug + level + parent**, so equal titles under different
  parents never merge. `displayOrder` follows the file order.
* The importer carries `categoryPath` per product and places it on the
  **deepest existing node** (`resolveCategoryByPath`); a missing deeper node
  falls back to its parent. The old alias map remains only as a fallback for
  exports with no tree.
* A level that repeats its parent's title ("Materiale hidroizolante ›
  Materiale hidroizolante") is dropped — it adds nothing and would collide on
  slug.
* The 2026 export merged "Ambalare kg/Litri" into one "Ambalare" column →
  variation attribute type `packaging` (migration `…_add_packaging_attribute_type`).
  Six new brands in the export were added to the brand seed.

## Consequences
* 2,332/2,332 products resolve to a node; the "pending categories" step is gone.
* Existing databases keep their old taxonomy nodes. Seed + re-import re-points
  products; stale empty nodes can be deleted in the admin (Catalog › Taxonomy).
* Source typo to fix upstream: subcategory "Amescuri uscate" (probably
  "Amestecuri uscate"). Reported, not silently corrected.
