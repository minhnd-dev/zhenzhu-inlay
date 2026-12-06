# Open-Source Two-Layer Dictionary Packs & Level Wordlists

Inlay separates proficiency wordlists and compact bilingual lexicon packs so the extension bundle stays lightweight.

## Assets & Wordlists

1. **English Phrase List** (`src/shared/data/en-phrases.json`): noun phrases of 2–4 words from Open English WordNet 2025 (`CC BY 4.0`) that are not a kind of their last word (such as `hot dog` or `ice cream`), plus capitalized names (`White House`). `src/core/word-boundaries.ts` treats them as one word so `dog` is not replaced inside `hot dog`. Extra names absent from WordNet (such as `New York`) live in `src/core/en-phrases-extra.ts`.
2. **Proficiency Level Wordlists** (`src/shared/data/{hsk,ja,ko,es,en}-levels.json`): Compact lemma arrays (`5,500–7,900` words per language) used locally for level presets (`HSK 1–6`, `JLPT N5–N1`, `TOPIK 1–6`, `CEFR A1–C1` for English; Spanish uses frequency bands shown as `≈ A1–C1`).
3. **Target Core Pack (`v2`)** (`public/packs/core-<target>.json.gz`): Authoritative target vocabulary (`lemma`, `reading`, `levelIdx`, `posStr`, `glossEn`).
4. **Directional Pair Packs (`v2`)** (`public/packs/<source>-to-<target>.json.gz`): Concept Hub compiled directional senses (`targetId` links into `core-<target>`) filtered per learner at runtime before WSD. Manifest and SHA-256 integrity hashes live in `src/shared/data/pack-manifest.json`.

## Data Sources & Licenses

See [`../../THIRD_PARTY_NOTICES.txt`](../../THIRD_PARTY_NOTICES.txt) for full attribution details:

- **Chinese (`zh`)**: CC-CEDICT + Complete HSK Vocabulary (`CC BY-SA 4.0` / `MIT`)
- **Japanese (`ja`)**: Open Anki JLPT Decks (`MIT / CC BY-SA`) + JMdict / EDRDG (`CC BY-SA 4.0`) + English Wiktionary (`CC BY-SA 4.0`) + Open English WordNet 2025 (`CC BY 4.0`)
- **Korean (`ko`)**: Combined Korean Vocabulary List (`MIT`) / Kaikki & Wiktionary (`CC BY-SA 4.0`)
- **Spanish (`es`)**: Hermit Dave FrequencyWords `es_50k` (`CC BY-SA 4.0`)
- **English (`en`)**: OLP CEFR-J & Octanove (`CC BY-SA 4.0`) + Open English WordNet 2025 (`CC BY 4.0`)

Extension code and build scripts are licensed under `AGPL-3.0`; distributed dictionary packs carry `CC BY-SA 4.0` / `CC BY 4.0` attributions.

## Verify & Rebuild Packs

```sh
# 1. Verify bundled v2 pack integrity, schemas, sizes, and regression fixtures
npm run check:packs

# 2. Rebuild v2 Japanese packs from cached Wiktionary/JMdict/OEWN dumps in .dict-cache/
node scripts/dicts/v2/extract-en-wiktionary.mjs <dump-path> .dict-cache/v2
node scripts/dicts/v2/build-core-ja.mjs src/shared/data/ja-levels.json .dict-cache/jmdict-eng.json .dict-cache/v2
node scripts/dicts/v2/build-concepts-ja.mjs \
  .dict-cache/v2/en-entries.jsonl \
  .dict-cache/v2/core-ja.json \
  .dict-cache/v2/ja-source2-senses.json \
  .dict-cache/oewn-2025.xml.gz \
  .dict-cache/v2 \
  public/packs \
  src/shared/data/pack-manifest.json

# 3. Regenerate proficiency level lists or English phrase list
node scripts/dicts/build-levels.mjs
node scripts/dicts/build-en-phrases.mjs
```
