# Foundy Flashcards

**Learn smarter. Remember longer.**

Foundy Flashcards is a free, privacy-first flashcard app by **DevFoundy**. It helps students memorise information through active recall, spaced repetition (FSRS) and interactive revision — with no tracking and no limits. It works fully offline with no account; signing in with Google is optional and adds cloud backup, sync across devices, and deck sharing.

**Live app:** https://foundyflashcards.is-local.org/

---

## Features

- **Decks & folders** — unlimited decks with descriptions, colours, icons, subject tags and folders. Duplicate, archive, merge, export and delete (with confirmation). Grid and list views, search, filter and sort. Select several decks to study them together.
- **Card editor** — question, answer, hint, explanation, tags, accepted alternative answers and optional images. Markdown and KaTeX maths (`$F = ma$`) with a live preview. "Save & add another" plus keyboard shortcuts for fast entry. Edit, duplicate, delete, flag and reorder (drag or arrows).
- **Foundy QuickImport** — paste text or drop a **TXT, Markdown, DOCX, PDF, CSV or Foundy JSON** file. A deterministic, fault-tolerant parser turns `QUESTION:` / `ANSWER:` blocks into cards, validates each one independently and shows a review screen where you can fix, select, de-duplicate and import. Downloadable TXT/DOCX/CSV templates and a copy-ready prompt for any AI assistant.
- **Six study modes**
  - *Classic* — flip cards (Space), previous/next, shuffle, reverse, mark for revision.
  - *Spaced repetition* — FSRS scheduling with Again/Hard/Good/Easy and the predicted next interval for each.
  - *Written answers* — typed answers compared with configurable normalisation and aliases, with manual override.
  - *Multiple choice* — distractors drawn from the deck, never duplicated, graceful with small decks.
  - *Match* — timed matching game with mistakes, completion stats and restart.
  - *Exam* — configurable question count, time limit and question type, with a full review and "revise missed cards".
- **Session results** — reviewed, correct, incorrect, accuracy, duration, cards needing revision and deck mastery progress.
- **Progress** (statistics) — daily/weekly/monthly activity, accuracy trend, streaks, total study time, mastery distribution, difficult cards, deck performance, upcoming workload and a revision calendar. Every number comes from your own study history.
- **Backups** — export a deck (JSON/CSV/TXT), all decks, or a complete backup including study history, scheduling, folders and preferences. Restores are validated first and can **merge** or **replace**.
- **Google account (optional)** — sign in with Google, no new password. Decks, folders, cards, images, FSRS progress, study history and settings sync automatically between devices, with a live sync status, automatic retries, and changes queued while offline. Signing out removes the account's data from shared computers.
- **Sharing** — press Share, choose *Private*, *Anyone with the link* or *Public*, copy the link. Viewers can study the deck or save their own copy with independent progress; they can never edit yours. Revoke at any time; the link stays the same.
- **Explore** — a public library of decks from other students: search, filter by subject and tag, featured and recent decks, preview before saving, and reporting with automatic hiding for review.
- **Bring your local cards along** — on first sign-in, preview and import the cards already on the device, with duplicate detection and progress kept. The local library is never deleted.
- **Offline PWA** — installable, works fully offline (studying, creating and importing). Updates never touch your data.
- **Works on every device** — phones (portrait and landscape), tablets and desktops from 320px to 1920px wide. A thumb-reach bottom bar on phones, 44px tap targets on touch screens, swipe and tap in study sessions, 16px inputs so iOS doesn't zoom, and safe-area support for notched phones.
- **Simple by default** — each screen leads with its main action (Study, Add cards, Import); folders, filters, multi-select, exam settings and advanced options sit behind "Filters", "Select" and "More options".
- **Accessible** — keyboard navigation, visible focus, screen-reader labels, accessible dialogs, reduced-motion support, colour-independent feedback, light/dark/system themes and seven accent colours.

## Technology

React 18 · TypeScript (strict) · Vite · Tailwind CSS · Framer Motion · Lucide · Dexie.js (IndexedDB) · Firebase (Auth, Firestore, Storage — optional, lazy-loaded) · ts-fsrs · Recharts · Mammoth.js · PDF.js · Papa Parse · marked + DOMPurify · KaTeX · docx · vite-plugin-pwa (Workbox) · Vitest.

## Getting started

Requirements: Node.js 20+ (22 recommended, see `.nvmrc`).

```bash
npm install
npm run dev          # http://localhost:5173
```

### Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the development server with hot reload |
| `npm run typecheck` | Strict TypeScript check |
| `npm test` | Run the Vitest suite once |
| `npm run test:watch` | Run tests in watch mode |
| `npm run build` | Typecheck and create a production build in `dist/` |
| `npm run preview` | Serve the production build locally |
| `node scripts/generate-icons.mjs` | Regenerate the PWA icons |

### Production build

```bash
npm run build                                   # served from /
BASE_PATH=/Foundy-Flashcards/ npm run build     # served from a sub-path (GitHub Pages project site)
```

Optional build-time variables (see `.env.example`): `BASE_PATH`, `VITE_DEVFOUNDY_URL` (shows a link on the About page), `VITE_SOURCE_URL`, and the `VITE_FIREBASE_*` values that turn on sign-in, sync and sharing. Without them the build is the local-only app.

### Cloud features

See **[docs/FIREBASE_SETUP.md](docs/FIREBASE_SETUP.md)** for the Firebase console setup, security rules and indexes, Storage CORS, moderators, the deployment checklist and how sync works. `npm run test:rules` runs the Firestore security-rules tests against the Firebase Emulator (Java 21+).

### Data safety

Releases must not change the Dexie schema, Firestore document shapes or rules without an approved, reversible migration. `src/db/compat.test.ts` checks that databases from earlier schema versions open unchanged. Deleted decks and cards stay in "Recently deleted" on that device for 30 days. Study reminders only work while the app is open.

### Production status

The live site (<https://foundyflashcards.is-local.org/>) is built with the `foundyflashcards` Firebase project (Spark plan; Authentication + Firestore only, Storage and Analytics off). The `VITE_FIREBASE_*` and `VITE_PUBLIC_APP_URL` values are GitHub Actions repository variables; the Firebase web config is public by design and protected by the Firestore rules in this repo. Add the custom domain under *Authentication → Settings → Authorized domains*.

## Deployment

The app is a static site and uses hash-based routing, so deep links work on any static host without rewrite rules.

**GitHub Pages** — `.github/workflows/deploy.yml` typechecks, tests, builds with `BASE_PATH=/<repo>/` and deploys automatically on every push to `main` (*Settings → Pages → Source: GitHub Actions*). Pull requests are typechecked, tested and built but not deployed. For a manual deploy without Actions, `npm run deploy:gh-pages` publishes `dist/` to a `gh-pages` branch instead.

**Firebase Hosting** (recommended with cloud features) — `firebase deploy --only hosting` serves `dist/`, keeps Google sign-in on your own domain (most reliable on Safari/iOS), and `firebase.json` already sets rewrites and headers. GitHub Pages works too, using popup sign-in; add the Firebase values as repository variables. Details in [docs/FIREBASE_SETUP.md](docs/FIREBASE_SETUP.md).

**Cloudflare Pages** — build command `npm run build`, output directory `dist`, environment variable `NODE_VERSION=22`. `public/_headers` adds security headers.

## Foundy QuickImport format

```text
QUESTION: What is osmosis?
ANSWER: The net movement of water molecules through a partially permeable membrane.

QUESTION: What is the function of a ribosome?
ANSWER: Protein synthesis.
HINT: Think about proteins.
EXPLANATION: Ribosomes translate messenger RNA into polypeptide chains.
TAGS: Biology, Cells
ALIASES: protein production | making proteins
```

- Markers are case-insensitive, allow spaces around the colon (`Question :`) and may be numbered, bulleted or bold (`1. QUESTION:`, `- **Answer:**`).
- `Q:` / `A:` work too (enabled automatically when the document uses `Q:`).
- Questions and answers can span multiple lines and keep Markdown and maths.
- `HINT`, `EXPLANATION`, `TAGS` (comma separated) and `ALIASES` (accepted written answers, `|` separated) are optional.
- **CSV:** a header row with `question, answer, hint, explanation, tags` (also `front/back`, `term/definition`) or positional columns.
- **PDF:** must contain selectable text — scanned PDFs need OCR first, and the app says so clearly.

Each card is validated independently: a document with 100 cards and 7 mistakes imports 93 and lists the 7 with line numbers so you can fix them in place. See [docs/IMPORT_PARSER.md](docs/IMPORT_PARSER.md) for the parser architecture.

## Privacy architecture

- **Signed out (default):** all data is stored locally in IndexedDB (via Dexie). Nothing is sent anywhere, and the Firebase SDK isn't even downloaded.
- **Signed in (optional):** each Google account has its own local database and its own private area in Firestore (`users/{uid}`), readable only by that account under `firestore.rules`. Shared decks are separate snapshots of card content. Study progress and private decks are never in them. Authors appear under a public name they choose; email addresses are never shown. Signing out removes the account's data from the device unless the student keeps it.
- Files are read with the File API and parsed in the browser (PDF.js worker and Mammoth are bundled). Nothing is uploaded.
- No analytics or trackers. Fonts are self-hosted. With cloud features enabled, the only third-party requests go to Google/Firebase, and the CSP allows only those.
- Imported content is untrusted: Markdown is rendered through DOMPurify, a strict Content-Security-Policy is injected into production builds, JSON and backups are schema-checked, and oversized files are rejected.
- The app asks the browser for persistent storage. Clearing site data still deletes everything, so the app reminds users to export backups.

## Keeping your flashcards safe

Because Foundy stores your data in your browser, treat a full backup as your recovery copy:

- Export a complete backup before clearing browser data, changing devices, or reinstalling the browser.
- Keep a copy somewhere separate from your browser (for example, your Documents folder or a trusted personal drive).
- Restore using **merge** to combine existing data, or **replace** only when you intend to overwrite it. Export your current data first if in doubt.
- Keep using the same browser profile and site address for normal study sessions. Private browsing sessions may discard local data when closed.

## Project structure

```text
src/
  components/   UI primitives, layout, deck, card, import and study components
  cloud/        Firebase (lazy-loaded): auth, Firestore sync adapter, images, sharing
  db/           Dexie schema + migrations, per-account workspaces (database.ts) and data services (repo.ts)
  sync/         offline-first sync engine, change tracking, merge rules, guest→account migration
  lib/
    parser/     QuickImport parser, validation, CSV/JSON readers, file extractors
    srs/        FSRS adapter and mastery levels
    study/      answer comparison, multiple-choice generation, study links
    analytics/  pure statistics functions
    backup/     backup, restore, export and safety snapshots
    sharing/    share links, search tokens, publish checks, saving shared copies
    markdown/   safe Markdown + maths rendering
    templates/  TXT/CSV/DOCX templates and the AI prompt
  pages/        route-level screens
  state/        preferences, toasts and live data hooks
  types/        domain types
```

The architecture leaves room for future features (optional AI generation, sync, community decks, classrooms, audio cards, image occlusion) without a rewrite: storage is isolated behind `db/repo.ts`, scheduling behind `lib/srs`, and import formats behind `lib/parser/extractors.ts`.

## Known limitations

- Without signing in, data lives in one browser on one device; use backups or sign in with Google to move between devices.
- Sharing is by link (and the public library); there is no "share with a specific person" invitation. "Shared with me" lists decks you opened or saved from a link.
- Conflicting edits of the *same* card on two devices resolve to the newest; the other version is kept under Settings → Account → conflicts rather than merged line by line.
- Moderation is report-based with automatic hiding after 3 reports and manual review by moderators; there is no automated content scanning (it would need Cloud Functions).
- Scanned/image-only PDFs are not OCR'd. Legacy `.doc` files are not supported (use `.docx`).
- Written-answer marking is text comparison only — it cannot judge meaning, so a manual override is always available.
- Images are stored inside the database (downscaled to 1200 px) and count towards browser storage quota.
- Very large imports are capped at 10,000 cards per document.

## Contributing

1. Fork the repository and create a branch.
2. `npm install`, then make your change with tests where it affects logic (`src/**/*.test.ts`).
3. Run `npm run typecheck && npm test && npm run build` before opening a pull request.
4. Keep the privacy guarantees: no network requests, trackers or external services for core features.

Bug reports and suggestions are welcome via GitHub issues.

## Licence

MIT © DevFoundy — see [LICENSE](LICENSE). Third-party libraries are listed with their licences on the in-app About page.
