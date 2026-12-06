# LiderConstruct

Construction-materials e-commerce storefront for the Moldovan market — a rebuild
of a legacy Drupal 7 catalog on a modern stack.

- **Framework:** Next.js 15 (App Router, React 19)
- **CMS / backend:** Payload CMS 3 (admin, collections, access control)
- **Database:** PostgreSQL (with `unaccent` + `pg_trgm` extensions)
- **Styling:** Tailwind CSS 4
- **Language:** TypeScript (strict)
- **Package manager:** pnpm (via corepack)
- **Primary content language:** Romanian (Russian locale planned)

---

## Prerequisites

- **Node.js** ≥ 20.9 (the app targets the current LTS; 22.x recommended)
- **pnpm** — enable via corepack: `corepack enable`
- **Docker** (optional, for the local Postgres) or a PostgreSQL 16 instance you manage
- The **supplier price spreadsheet** (`.ods`) — this is **not** in the repository
  (see [Importing the catalog](#importing-the-catalog))

---

## Quick start (local development)

### 1. Install dependencies

```bash
pnpm install
```

### 2. Configure environment

Copy the example and fill in values:

```bash
cp .env.example .env.local
```

At minimum you must set `PAYLOAD_SECRET` (any long random string) and
`DATABASE_URI`. All variables and precedence rules are documented in
`.env.example`. `.env.local` is gitignored — never commit real secrets.

### 3. Start PostgreSQL

**Option A — Docker (recommended):** brings up Postgres 16 with the required
extensions already created, on host port **5433**:

```bash
docker compose up -d db
```

Matching `DATABASE_URI` for this container:

```
DATABASE_URI=postgres://lider:StrongPassword123!@localhost:5433/liderconstruct
```

**Option B — your own Postgres:** create a database, then enable the extensions
once:

```sql
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
```

### 4. Generate types and start the dev server

```bash
pnpm generate:types
pnpm dev
```

- Storefront: <http://localhost:3000>
- Admin panel: <http://localhost:3000/admin> (create the first user on first visit)

On first boot Payload creates its schema in the database automatically.

---

## Seeding reference data

Seed the canonical units, brands, attribute registry, and category taxonomy
before importing the catalog:

```bash
pnpm seed
```

Expected result: units, brands, the attribute registry and the category
taxonomy (from `src/seed/catalog-tree.json`) are created. Safe to re-run — it
upserts. The taxonomy is generated from the supplier export itself
(see ADR-0019):

```bash
pnpm taxonomy:build "/path/to/price-export.ods"   # rewrites src/seed/catalog-tree.json; review the git diff
```

**Order for a fresh database:** `pnpm migrate` → `pnpm seed` → `pnpm import:catalog <file> full` → `pnpm media:apply …` (below).

**Upgrading a database that already has the OLD taxonomy:** run the same sequence, then `pnpm seed --prune` once at the end. It deletes only old nodes that are not in the new tree, hold no products and have no children.

---

## Importing the catalog

The supplier spreadsheet is **not** tracked in Git. Point the importer at a
local file path:

```bash
# Dry run first (default, makes no changes) — review the report:
pnpm import:catalog "/path/to/price-export.ods" dry_run

# Then the real import:
pnpm import:catalog "/path/to/price-export.ods" full
```

Modes: `dry_run` (default, safe), `full`, `product_only`, `price_only`,
`stock_only`. The importer normalizes, validates, de-duplicates, matches
categories/brands/units, and writes products + variations. A run snapshot is
recorded so imports are reversible.

> **Note:** Each product is placed on the deepest node of its own
> `Categorie › Subcategorie nivel 1 › nivel 2` path (ADR-0019) — no alias
> mapping is needed. Duplicate base-SKU rows are merged automatically (reported
> as warnings). Products without a brand import flagged for review.

### Product images

Images come from the old-site export plus its `mapping.csv` (ADR-0020). Matching
is by the original product title, never by guesswork; run it read-only first:

```bash
# 1. Read-only report (writes enrichment-report/, touches nothing):
pnpm media:match <images-dir> --mapping=<mapping.csv>

# 2. Attach the high-confidence matches (idempotent; keeps images already set):
pnpm media:apply <images-dir> --mapping=<mapping.csv>
#    options: --tier=high,medium  --twins=all  --replace  --limit=N  --dry-run
```

`<images-dir>` is the folder holding the extracted `liderconstruct-images-0N.zip`
files (all JPGs side by side). Images are uploaded to Payload Media (alt text =
product title; card/feature sizes generated) and linked as the product's main
image, extra shots as its gallery. Products are never created by this step.

### Importing from inside the app container

If you run the full stack in Docker (`--profile app`), drop the `.ods` into
`./data` (mounted read-only at `/import`) and run:

```bash
docker compose exec app pnpm import:catalog /import/price-export.ods full
```

---

## Useful scripts

| Script | Purpose |
| --- | --- |
| `pnpm dev` | Start the dev server (Next + Payload admin) |
| `pnpm build` | Production build |
| `pnpm start` | Run the production build |
| `pnpm lint` | Lint |
| `pnpm generate:types` | Regenerate `src/payload-types.ts` from the schema |
| `pnpm seed` | Seed reference data (units, brands, attributes, taxonomy) |
| `pnpm import:catalog <file> [mode]` | Import the supplier catalog |
| `pnpm taxonomy:build <file>` | Regenerate the category tree JSON from the export |
| `pnpm media:match` / `media:apply` | Match / attach product images (see above) |
| `pnpm migrate` / `migrate:status` / `migrate:create` / `migrate:down` | Payload database migrations |

All standalone scripts load environment variables through a shared CLI
bootstrap, so they respect the same `.env` precedence as `next dev` (real env
vars always win — required for hosted environments).

---

## Full local stack (optional)

To run the app in a container alongside Postgres (mirrors the production image):

```bash
docker compose --profile app up --build
```

This uses the `Dockerfile`. See the note in `coolify.md`: the container files
are provided as a starting point and should be validated in your environment.

---

## Deployment

Production runs on **Coolify** (Hetzner). See **[coolify.md](./coolify.md)** for
the full deployment guide: environment variables, database extension setup, and
the seed/import workflow on the server.

---

## Project conventions

- **Infrastructure vs. application:** application code lives here; server
  provisioning, SSH, and deployment operations are managed separately.
- **Architecture decisions** are recorded as ADRs under `docs/adr/`.
- **Design-first:** UI was specified and reviewed before implementation; a
  component gallery lives at `/dev/components` (non-indexed) for visual review.
