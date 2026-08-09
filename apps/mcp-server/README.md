# LSBible MCP Server (Cloudflare Workers)

Stateless MCP v2 server backed by a self-hosted, read-only LS Bible corpus in Cloudflare D1. Production requests never call `read.lsbible.org`.

## Architecture

```text
MCP client
    │ Streamable HTTP
    ▼
Cloudflare Worker
    │ D1 Sessions API
    ▼
D1: indexed verses + FTS5 search
```

The source website is used only by the explicit, operator-run corpus acquisition script. That script calls the repository's TypeScript SDK sequentially, validates every chapter against `BIBLE_STRUCTURE`, checkpoints progress, and emits a deterministic D1 SQL import.

### Why D1

| Option | Fit | Decision |
| --- | --- | --- |
| D1 | Compound reference indexes, range reads, SQLite FTS5, migrations, local emulation, optional global read replicas | Selected |
| Workers KV | Excellent edge cache, but eventually consistent and has no full-text/secondary indexes | Not a source of truth |
| R2 | Durable object storage, but the Worker would need to download/scan an object or maintain a separate search index | Not needed |
| Workers Static Assets | Good immutable delivery, but search would still require loading/scanning the corpus in Worker memory | Not needed |

D1's primary key preserves canonical Bible order. An indexed `(book_number, chapter, verse)` path serves chapter and reference reads; an external-content FTS5 table serves safely quoted phrase search with English stemming. The Worker creates a `first-unconstrained` D1 session for each request so read replicas can serve this immutable workload when replication is enabled.

## Local development

From the repository root:

```bash
bun install
bun run --cwd packages/typescript-sdk build
bun run --cwd apps/mcp-server db:migrate:local
bun run --cwd apps/mcp-server db:import:local
bun run --cwd apps/mcp-server dev
```

The MCP endpoint is `http://localhost:8787/mcp`; `/` is a basic Worker health check.

Refresh the checked-in corpus only when the authorized upstream content changes:

```bash
bun run --cwd apps/mcp-server corpus:fetch
```

Acquisition defaults to one request at a time with a 250 ms delay, exponential retry with jitter, and a gitignored checkpoint. Increase the delay with `LSBIBLE_REQUEST_DELAY_MS` if requested by the source operator.

## Verification

```bash
bun run --cwd apps/mcp-server test
bun run --cwd apps/mcp-server type-check
bun run --cwd apps/mcp-server lint

bunx wrangler d1 execute BIBLE_DB --local --command \
  "SELECT value FROM corpus_metadata WHERE key = 'verse_count'"
```

The expected corpus count is `31102`.

## First production deployment

Create and populate D1 before switching the Worker, so the public MCP never sees an empty database:

```bash
cd apps/mcp-server

# Creates the remote database and adds its ID to your local Wrangler config.
bunx wrangler d1 create lsbible-mcp-corpus \
  --binding BIBLE_DB \
  --update-config

bun run db:migrate:remote
bun run db:import:remote

# Confirm the corpus before deploying the runtime cutover.
bunx wrangler d1 execute BIBLE_DB --remote --command \
  "SELECT key, value FROM corpus_metadata ORDER BY key"

bun run deploy
```

The committed binding omits an account-specific database ID, following Wrangler's automatic-provisioning configuration. For this migration, explicitly creating and populating the database first avoids an empty interval during cutover. Do not commit an account-specific ID unless that is already the repository's infrastructure convention.

After deployment, enable D1 Global Read Replication in the database's Cloudflare dashboard settings. The Worker already uses the required Sessions API. The corpus is immutable at runtime, so replica lag does not create a read-after-write concern during normal MCP traffic.

## Corpus refresh

The generated import starts by replacing all verses and finishes by updating corpus metadata, including a SHA-256 hash. D1 file imports are transactional, so a failed import rolls back rather than leaving a partial corpus.

```bash
bun run corpus:fetch
bun run db:import:local
bun run test
bun run db:import:remote
```

Use D1 Time Travel before a production refresh if you need a named rollback point, and verify `verse_count` and `content_sha256` after import.

## MCP capabilities

### Tools

1. `get_verse` — fetch a single verse
2. `get_passage` — fetch a canonical range, including cross-chapter/book ranges
3. `get_chapter` — fetch an entire chapter
4. `search_bible` — safely quoted full-text phrase search with English stemming, returning up to 100 canonical results plus total/distribution metadata

### Resources

1. `bible://books` — list all 66 books
2. `bible://structure/{book}` — return the chapter/verse structure for a book

### Prompts

1. `bible_study`
2. `cross_reference`

## Security and operations

- Browser `Origin` and request `Host` values are restricted to the configured hostname.
- D1 is read-only from the Worker; corpus writes are an operator-run deployment step.
- Wrangler observability is enabled. Use `bunx wrangler tail` and D1 metrics/Insights for runtime and query monitoring.
- The LS Bible text is used with permission from the LS Bible team and is not relicensed under the repository's MIT license.

## References

- [Cloudflare D1 best practices](https://developers.cloudflare.com/d1/best-practices/)
- [D1 FTS5 support](https://developers.cloudflare.com/d1/sql-api/sql-statements/)
- [D1 import and export](https://developers.cloudflare.com/d1/best-practices/import-export-data/)
- [D1 indexes](https://developers.cloudflare.com/d1/best-practices/use-indexes/)
- [D1 global read replication](https://developers.cloudflare.com/d1/best-practices/read-replication/)
- [Wrangler automatic provisioning](https://developers.cloudflare.com/workers/wrangler/configuration/#automatic-provisioning)
- [LSBible TypeScript SDK](../../packages/typescript-sdk/README.md)
