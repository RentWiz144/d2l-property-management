# YouTube growth loop (The ChoZen Collection)

Channel `UCaeeKNjKXVfHay29EJasrNw`. Spec: `docs/superpowers/specs/2026-11-27-youtube-growth-system-design.md`.

## What the evidence showed (Nov 2026, public feed)
The 15 newest uploads were all Tribal Sherpa jacket ads: 4 titles re-uploaded up to 6 times, up to 4 a day, 0–5 views each, 0 likes.
Inferred (not proven): repeats and ad-only content kept YouTube from testing the Shorts with viewers.

## Rules
- **Cadence:** at most one Short per Detroit calendar day. Never the same file or title twice.
- **Shabbat:** nothing scheduled Friday 17:00 to Saturday 22:00 America/Detroit.
- **Mix:** at least 4 value Shorts for every product Short.
- **Pillars (first test, set by Amoz 2026-12-08):** `fitness50` Health & Fitness over 50 · `watchman` the plight of the Israelites, Amoz The Watchman teaching · `collection` ChoZen Collection brand content (not ads) · `product` for ads.
- **Format:** `plan.csv` column `format` is `ai` (Seedance clip) or `camera` (Amoz on camera), so the scorecard can compare them.
- **Packaging, every Short:** title ≤ 60 characters in plain search words; hook in the first 2 seconds (on screen or spoken); one subscribe reason; loop-friendly ending; no price or sale words in value Shorts. Brand law: "fringes", "ribband of blue", "Sabbath", English only; check every scripture reference for book, chapter and verse.
- **AI footage:** realistic people made by Seedance get YouTube's "altered or synthetic content" label at upload. The clips are silent: add sound and the hook text in the Shorts editor.

## The gate
Before any YouTube payload is proposed for ChoZen Publisher, by anyone or any scheduled task:
1. `node youtube/plan-check.js` exits 0 (Shabbat, cadence, mix, title length, duplicates, pillar, missing fields, format).
2. `node youtube/dedupe.js --check "<title>"` exits 0.
Limit: the gate knows the titles in the ledger (the 15 newest uploads at each snapshot) and in the plan. It cannot see older uploads or detect the same file under a new title, so never re-queue an old file.

## Weekly loop (Sunday, after sundown Saturday)
1. `node youtube/snapshot.js` (needs a machine that can reach youtube.com; the cloud cannot).
2. Amoz reads the subscriber count in YouTube Studio; add `date,subscribers` to `youtube/ledger/subs.csv`.
3. When Amoz says what he unlisted, add `video_id,status,date` rows to `youtube/ledger/status.csv`.
4. Fill `video_id` in `plan.csv` for every Short that went up.
5. `node youtube/scorecard.js` → `youtube/reports/<date>.md`. Name two changes for next week from it.
6. Write next week's rows in `plan.csv`; `node youtube/plan-check.js` must pass.
7. AI rows: add clips to `youtube/shorts/prompts.json`; `node brand/textures/generate.js --config youtube/shorts/prompts.json` (dry run, shows cost). Amoz runs `--confirm` himself and queues.

Verdicts: a Short counts once it is 72h old. A pillar needs 3+ counted Shorts and a baseline above 0. SCALE at 25%+ above baseline; KILL when below baseline two scorecards running; otherwise ITERATE.

## Hard stops
- The assistant changes nothing on YouTube and never calls ChoZen Publisher.
- No publishing, no paid spend, no bought views, subscribers or engagement.
- No scraping beyond the public feed without Amoz's say-so.
- Never `--confirm` a generation; that spends Amoz's money.
- No metric written that was not read from a source; gaps print as `n/a`.
