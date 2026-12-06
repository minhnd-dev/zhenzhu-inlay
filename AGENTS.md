# Inlay Chrome Extension (`zhenzhu-inlay`)

**Quality tier**: production

Open-source (`AGPL-3.0`) Adaptive Immersion (`i+1`) Chrome MV3 extension (TypeScript, Svelte 5, Vite, IndexedDB, `ts-fsrs`, `zod`, Vitest).
> Note: The companion landing page (`apps/inlay-site`) and closed-source Go backend (`apps/inlay-cloud`) live separately in `zhenzhu-monorepo`.

## Repository Layout
- `src/` — Extension UI (`popup/`, `options/`, `onboarding/`), MV3 service worker (`background/`), content script (`content/`), deterministic NLP/lemmatizers/pack matcher (`core/`), schemas/i18n/storage (`shared/`), and test helpers (`test-support/`).
- `public/` — MV3 `manifest.json` and lazy-loaded compressed v2 dictionary packs (`public/packs/*.json.gz`).
- `scripts/` — Build (`build.mjs`), icon generator (`generate-icons.mjs`), dictionary pack scripts (`dicts/`), and manual LLM fixture evals (`eval-*.mjs`).
- `THIRD_PARTY_NOTICES.txt` — Attributions for JMdict, Wiktionary, OEWN, CC-CEDICT, and HSK datasets (`CC BY-SA 4.0`, `CC BY 4.0`, `MIT`).

## Commands

Run all commands from this repository root:

```sh
npm install
npm run check:packs   # verify v2 pack SHA-256 manifest, schemas, and quality gate
npm run typecheck     # tsc --noEmit && svelte-check
npm run lint          # eslint
npm test              # vitest run (unit + IndexedDB integration + fault-injection)
npm run build         # Chrome MV3 production bundle in dist/
npm audit --omit=dev  # production dependency vulnerability scan
```

## Non-negotiable Rules
- **Privacy / Logging:** NEVER log user webpage text, sentences, search queries, API keys, Turnstile tokens, session tokens, or upstream LLM error bodies that may echo user text. Log only request IDs, hashed keys, counts, sizes, latencies, status codes, and booleans (`src/shared/logger.ts`).
- **Boundaries:** Parse all untrusted inputs (LLM JSON, DOM messages, `chrome.storage`, IndexedDB, CSV/Anki imports, compressed dictionary packs, HTTP bodies) with `zod`. Core logic never touches raw JSON/maps.
- **Bounded Calls:** Every `fetch` has an explicit timeout (`AbortSignal.timeout(...)`). Retries apply only to retryable errors (`429`, `503`, transient network) on idempotent operations with capped exponential backoff + jitter (max 3 attempts) and `Retry-After` handling.
- **Data Integrity:** User `Known Words`, saved sentences, and FSRS cards live in IndexedDB (`inlay_db`) with JSON/CSV backup/export (stripping secrets and custom URLs) and forward-only versioned migrations. Pair assertions protect vocab/FSRS and pack `targetId` state transitions.
- **Open-Source Repo Hygiene:** NEVER commit `.env`, `.env.local`, `.dict-cache/`, `dist/`, `node_modules/`, raw dictionary dumps, or proprietary cloud/deployment docs.

## Release Checklist
1. Pass all `definition-of-done` checks (`check:packs`, `typecheck`, `lint`, `test`, `build`, `npm audit --omit=dev`).
2. Run offline LLM fixture evals (`npm run eval:pack-e2e -- --dry-run`, and live evals when prompts/models/packs change).
3. Verify unpacked `dist/` in Chrome at smallest/largest popup & options widths, light and dark mode, enlarged text, and on protected pages (`chrome://`, Gmail, `<code>`/`<pre>`, SPA pages).
4. Record previous good version tag before uploading zip to Chrome Web Store.
