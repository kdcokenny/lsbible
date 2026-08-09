# LS Bible corpus

`lsbible.sql` is generated from `https://read.lsbible.org` with the repository's TypeScript SDK:

```sh
bun run corpus:fetch
```

The acquisition is sequential, rate-limited, retryable, and checkpointed. The generated SQL is the deployment artifact imported into D1. It contains all 31,102 verses plus formatting metadata and a SHA-256 content hash.

The Legacy Standard Bible text is used here with permission from the LS Bible team. It is not relicensed under this repository's MIT license.
