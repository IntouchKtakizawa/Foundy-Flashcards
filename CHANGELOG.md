# Changelog

All notable changes to Foundy Flashcards are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [1.2.0] — study experience upgrade

No database version, index, Firestore rule or document-shape changes. Existing decks, cards, progress and settings are read as they are; upgrade and rollback were checked against synthetic data.

### Added
- Recently deleted: deleted decks and cards can be restored for 30 days on the device that deleted them (up to 50 entries), with an Undo on deletion.
- Study: order choice (sequential, shuffled, hardest first), optional session goal, review of incorrect answers, and an explanation of how review dates are chosen.
- Review calendar (past answers and scheduled reviews) and optional study reminders that work only while the app is open.
- Library: bulk card editing, local drafts in the card editor.
- Import: more robust `QUESTION:` / `ANSWER:` parsing and round-trip export, preview and duplicate handling.

### Changed
- Redesigned dashboard, library, editor and study screens with DevFoundy orange as the default accent.

### Fixed
- A card image too large to sync (Cloud Storage off) could be erased when another device edited the card.
- A review on another device could cancel a pending card deletion.
- Edits could be lost against a device with a faster clock; a restored card could be deleted again by sync.
- Sign-out could report everything saved when sync had never started.
- A "replace" backup restore dropped the share link of published decks.

## [Unreleased] — cloud platform
- Production Firebase project `foundyflashcards` activated: Google sign-in, cloud sync, sharing and Explore are enabled in the live build via GitHub Actions repository variables (Spark plan, no Analytics, Cloud Storage left off). Firestore rules and indexes deployed.

Optional Google accounts, cloud sync, sharing and a public library. Without
Firebase configured, the app builds and behaves exactly as before.

### Added
- **Sign in with Google** (Firebase Authentication), remembered across restarts, with profile picture, a public author name and sign-out that removes the account's data from shared devices.
- **Cloud sync** of decks, folders, cards, images (Cloud Storage), FSRS progress, study history and settings. Offline-first: changes are captured in IndexedDB as they happen, queued while offline, uploaded with retries and back-off, and other devices' changes arrive in realtime. Card content and study progress merge independently; the newest edit wins; losing edits are kept and restorable.
- **Per-account workspaces**: each account has its own local database; the signed-out library is untouched.
- **Import local cards on first sign-in** with preview, duplicate detection, progress kept, and a safety snapshot.
- **Sharing**: private / unlisted / public links that never change, shared snapshots without study progress, study without saving, save a personal copy, revoke or delete.
- **Explore**: search, subjects, tags, featured and recent decks, previews, and reports with automatic hiding at 3 reports.
- **Dashboard**: sync status, recently studied, shared with me, my published decks.
- **Safety snapshots** before migrations, replace-restores, statistics resets and deleting all data.
- Firestore/Storage security rules, indexes, emulator rules tests, `firebase.json` and docs/FIREBASE_SETUP.md.

### Changed
- "Delete all data", "Reset statistics" and replace-restores now delete record by record, so the change reaches other devices.
- Duplicating a deck no longer copies its sharing settings.
- The production CSP allows Google/Firebase endpoints only when cloud features are configured.
- On phones, the bottom bar shows Explore instead of Import (Import stays on Home and My decks).

## [1.1.0] — 2026-11-24

Simpler to use, and built for every screen from a 320px phone to a 1920px desktop.

### Changed
- **Navigation:** five main places — Home, My decks, Study, Import cards, Progress. Settings and About moved to the bottom of the sidebar; on phones Settings is a gear in the top bar. "Create deck" is now a button on Home and My decks, not a menu item.
- **Home:** one clear next step ("3 cards to review → Start review", "Start learning", or "You're all caught up"), with streak and today's target underneath. Your decks list each have a Study button. The five stat tiles moved to Progress; recent sessions sit in a collapsible section.
- **First run:** three plain choices — Import cards, Create a deck, Try a starter deck. This also fixes the "Import cards" button being cut off at some desktop widths.
- **My decks:** search is always visible; folder, status, tag, sort and layout live behind a Filters button; checkboxes only appear after tapping Select. Folder chips show only if you use folders.
- **Deck page:** one big Study button (with other study modes in its menu), then Add card and Import. The four stat tiles became a single summary line. Each card row has Edit plus a ⋯ menu (mark, duplicate, move up/down, delete) instead of six small icons.
- **Study:** a simpler hub (pick decks → pick a mode → Start) with extra options under "More options". Sessions are distraction-free on phones (no top or bottom bar), answer and rating buttons sit in a sticky bar in thumb reach, Classic mode supports swipe left/right, and spaced-repetition cards reveal on tap.
- **Import, card editor, new deck and Settings:** the essentials up front; format guides, templates, extra card fields, deck options and advanced settings are behind "More options" sections.
- Plainer wording throughout ("to review" instead of "due", "learned" instead of "mastered" on summaries, "Progress" instead of "Statistics").

### Fixed
- Horizontal scrolling on Home and Import at 320px.
- Tap targets are at least 44px on touch screens (buttons, menus, checkboxes, switches, toggles, row actions).
- Text inputs are 16px on phones so iOS Safari no longer zooms in when you tap a field.
- Safe-area insets for notched phones (top bar, bottom bar, dialogs, landscape sides); toasts and the update prompt no longer cover the bottom bar.
- Dialogs fit small and landscape screens (dynamic viewport height, full-width buttons on phones).

No data changes: the IndexedDB schema is unchanged and existing decks, cards and history carry over.

## [1.0.0] — 2026-11-24

First public release.

### Added
- Dashboard with real totals, due cards, accuracy, study streak, daily target, recommended decks, recently opened decks, recent sessions, weekly activity chart and a first-run onboarding with an optional starter deck.
- Deck management: create, edit, colours, icons, folders, tags, duplicate, archive, merge, delete with confirmation, export (JSON/CSV/TXT), grid/list views, search, filter, sort and multi-deck study.
- Card editor with Markdown, KaTeX maths, images, hints, explanations, tags, accepted answers, live preview, "save & add another" and keyboard shortcuts; card duplicate, delete, flag, move and reorder.
- Foundy QuickImport: paste or upload TXT, Markdown, DOCX, PDF, CSV and Foundy JSON; fault-tolerant parser with per-card validation, duplicate detection, line numbers, inline fixing with instant revalidation, selective import, error report download, copy skipped content and import into a new or existing deck. TXT/DOCX/CSV templates and an AI prompt.
- Study modes: classic flashcards, FSRS spaced repetition, written answers, multiple choice, match and exam, plus a session results screen.
- Statistics: activity (daily/weekly/monthly), accuracy trend, streaks, study time, mastery distribution, difficult cards, deck performance, upcoming workload and revision calendar, with explanations of every metric.
- Complete backups (decks, cards, scheduling, history, folders, preferences) with validation and merge/replace restore; export of individual or all decks.
- Settings for theme, accent colour, animations, default mode, daily target, new cards per day, card order, retention, answer sensitivity, keyboard shortcuts and data management.
- Installable offline PWA with update prompt.
- IndexedDB schema v2 with migration, persistent-storage request, error boundaries, toasts, skeleton loading states and accessible dialogs/menus.
- Automated tests for the parser, file formats, FSRS scheduling, answer comparison, multiple choice, analytics, Markdown sanitisation, persistence and backup/restore.
- GitHub Actions workflow that tests and deploys to GitHub Pages on every push, a manual `npm run deploy:gh-pages` fallback, and Cloudflare Pages headers.
