# TMX fixtures (AlgoLoc dialect)

AlgoLoc is the **source of truth** for what we write and how we score context matches.

| File | Purpose |
| --- | --- |
| `algoloc-canonical.tmx` | AlgoLoc export shape: TMX 1.4 plaintext, branding, `x-context-pre` / `x-context-post` |
| `variant-trados-context-aliases.tmx` | Import aliases for Trados-style context props |
| `variant-oasis-sample-lite.tmx` | Extra notes/props + third `<tuv>` ignored safely |
| `variant-tuv-order-and-langs.tmx` | Documents order-based source/target tuv selection |

Manual cross-tool smoke (Pandoria / Pandaterm): see `docs/MATURITY_MANUAL_QA.md`.
