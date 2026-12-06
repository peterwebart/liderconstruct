# ADR-0020 — Product images are matched by original page title (mapping.csv)

Status: accepted · 2026-12-05

## Context
1,497 images were exported from the previous site as six zips, renamed
`NN-NNNN-<slug>.jpg` (names truncated at 80 chars), with a `mapping.csv` giving
each file's `original_filename` — the old product page's title slug. Folder- or
filename-based matching (ADR for `match:media`) is weaker than that title.

## Decision
`src/services/enrichment/media/titleMatcher.ts` (pure, unit-testable):
* Clean the original title: drop extension, `foto-N` shot suffix, site
  boilerplate, and the category words the old site appended (learned per folder,
  not hard-coded).
* Score against catalogue titles with IDF-weighted overlap (65% product
  coverage / 35% image coverage); each numeric token the image has and the
  product lacks costs 0.12 (so 9,5 mm never lands on 12,5 mm).
* **high** (auto-apply): score ≥ 0.80, margin to a *different-title* runner-up
  ≥ 0.10, no numeric conflict. **medium/low**: reported for review, never
  applied by default. **Identical-title twins** cannot be separated by name and
  are always reported, never guessed (`--twins=all` opts in).
* Several high matches on one product: strongest group = main image, others =
  gallery; `foto-1` is the main shot.
* `media:apply` is idempotent (Media keyed by file name), links only existing
  products, keeps an existing primary image unless `--replace`, and re-encodes
  the rare JPEG that is a few bytes short before upload.

## Result on the December 2026 data
972 high / 246 medium / 246 low / 33 none → 859 products get a main image,
113 gallery shots. Not covered by this image set: Uși (764), Pardoseli (201),
Jaluzele (23), Tavane casetate (17).

## Consequences
The storefront previously rendered no images at all (`imageUrl: null` in the
search service and card loader, empty gallery). Images are now resolved in one
batched Media query per page (`src/lib/media.ts`) and flow to cards, search
results, the product gallery, JSON-LD `image` and the Open Graph image.
