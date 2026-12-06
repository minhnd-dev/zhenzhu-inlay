# Inlay (by Zhenzhu) — Adaptive Immersion `i+1`

**Inlay** is an open-source (`AGPL-3.0`) Chrome MV3 extension that turns webpages you already read into graded `i+1` comprehensible input (85–90% known vocabulary + 1–2 new or due review words) for learning **Simplified Chinese (`ZH`)**, **Japanese (`JA`)**, **Korean (`KO`)**, **Spanish (`ES`)**, and **English (`EN`)** across **6 UI languages** (`EN`, `VI`, `ZH`, `JA`, `KO`, `ES`).

> The companion landing page (`apps/inlay-site`) and hosted backend proxy (`apps/inlay-cloud`) live in a separate repository; this repository contains only the open-source Chrome extension.

## Free Cloud, Inlay Pro, and your own API key

Inlay Free Cloud provides AI word lookups without an account. Sign in with email to try 10 Sentence i+1 translations. Inlay Pro pays for hosted Sentence and Paragraph translation. You can also use every immersion depth with your own supported provider or a compatible local model, without an Inlay subscription.

---

## Repository Layout

| Path | Role |
|---|---|
| `src/` | Chrome MV3 extension source — TypeScript, Svelte 5, IndexedDB (`idb`), `ts-fsrs`, `zod`. |
| `public/` | Static extension manifest (`manifest.json`) and lazy-loaded compressed v2 dictionary packs (`public/packs/*.json.gz`). |
| `scripts/` | Vite MV3 build (`build.mjs`), icon generator (`generate-icons.mjs`), dictionary pack builders (`dicts/`), and offline LLM fixture evals (`eval-*.mjs`). |
| `THIRD_PARTY_NOTICES.txt` | License notices and attributions for open-source dictionary datasets (`CC BY-SA 4.0`, `CC BY 4.0`, `MIT`). |

---

## Quickstart

Requires Node.js ≥ 22 (`24` in CI). Run all commands from the repository root:

```sh
npm install
npm run check:packs   # verify v2 pack SHA-256 integrity, schemas, and quality gates
npm run typecheck     # tsc --noEmit && svelte-check
npm run lint          # eslint
npm test              # vitest run (unit, IndexedDB integration, fault-injection)
npm run build         # builds Chrome MV3 bundle into dist/
npm audit --omit=dev  # production dependency vulnerability scan
```

### Load in Chrome & Test Locally

1. Run `npm run build` (or `npm run build:dev` if pointing Inlay Cloud at `http://localhost:8080`, or override via `INLAY_CLOUD_URL=...`).
2. Open `chrome://extensions` in Chrome, enable **Developer mode**, click **Load unpacked**, and select `dist/`.
3. Open the Inlay popup or Options page, pick your target language (`ZH`, `JA`, `KO`, `ES`, or `EN`) and proficiency preset (`HSK 1–6`, `JLPT N5–N1`, `TOPIK 1–6`, `CEFR A1–C1`), and configure your AI provider in **Options → AI**:
   - **Bring Your Own Key (BYOK):** Pick a provider independently for **Word sense** (Gemini Decisions, System One endpoint, or an LLM) and **Phrase & sentence translation** (Gemini, OpenAI, Anthropic, DeepSeek, OpenRouter, or custom OpenAI-compatible endpoints such as local Ollama `http://localhost:11434/v1`). Keys are stored per provider in `chrome.storage.local` and never leave the browser except to that provider.
   - **Inlay Cloud (optional):** Uses the configured hosted Inlay Cloud endpoint (`INLAY_CLOUD_URL` at build time) for managed word-sense disambiguation or Inlay Pro sentence immersion.
4. Test on real articles and SPAs, and verify sensitive defaults (such as `mail.google.com` and banking hosts) remain untouched.

---

## Offline LLM Fixture Evaluations

Fixture evals never run during `npm test`; run them manually when prompts, pack matchers, or pinned models change (API keys are read from env or gitignored `.env.local` and never logged):

```sh
# End-to-end en-to-ja pack + WSD benchmark (supports --dry-run offline or --live)
npm run eval:pack-e2e -- --dry-run
GEMINI_API_KEY=your_key npm run eval:pack-e2e -- --live --provider gemini

# Word/Phrase WSD benchmark
GEMINI_API_KEY=your_key npm run eval:wsd

# Two-stage i+1 triage + translate/simplify benchmark
GEMINI_API_KEY=your_key npm run eval:i1
```

---

## Architecture & Privacy Highlights

- **4-Level Immersion Slider & Zero-API Re-rendering:** `Word` → `Phrase` → `Sentence i+1` → `Paragraph`, with `Literal` and `Simplify` modes. Adjusting density, confidence threshold, or reading mode (`Auto fade / Always / Never`) re-renders from local L1 IndexedDB cache with zero outbound AI calls.
- **Local-First Lexicon Packs (`v2`):** Compressed Core + Concept Hub packs (`public/packs/*.json.gz`) are verified via SHA-256 and `zod` (`DecompressionStream('gzip')`) at load time and learner-filtered locally, rendering unambiguous `i+1`/due words completely offline (`$0` API cost) and bounding ambiguous WSD candidates per block.
- **Strict Never-Log Policy:** Webpage text, sentences, search queries, API keys, session tokens, and raw upstream error bodies are never logged (`src/shared/logger.ts` enforces forbidden keys). Untrusted webpage text is isolated inside `<untrusted_webpage_text>` delimiters and validated with `zod` before safe DOM updates.
- **Local Data Ownership:** `Known Words`, `Due` FSRS cards, `saved_sentences`, and `l1_cache` live in IndexedDB (`inlay_db`) with pre-migration backups, opt-in AnkiConnect sync (`http://127.0.0.1:8765`), and JSON/CSV export & import (explicitly excluding API keys, custom endpoints, and cloud session tokens).

---

## License

- **Extension Source Code & Scripts:** Licensed under the **GNU Affero General Public License v3.0 (`AGPL-3.0`)** — see [`LICENSE`](LICENSE).
- **Dictionary & Wordlist Data:** Open-source datasets remain under their respective licenses (`CC BY-SA 4.0`, `CC BY 4.0`, `MIT`) — see [`THIRD_PARTY_NOTICES.txt`](THIRD_PARTY_NOTICES.txt).
