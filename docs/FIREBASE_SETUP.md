# Cloud features: Firebase setup and deployment

Foundy Flashcards works fully offline without any of this. Configuring a
Firebase project turns on:

- **Google sign-in** (Firebase Authentication), remembered across restarts
- **Cloud sync** of decks, folders, cards, images, FSRS progress, study history and settings (Cloud Firestore + Cloud Storage)
- **Sharing**: private / unlisted / public links for decks
- **Explore**: the public community library, with reports and moderation

If the `VITE_FIREBASE_*` variables are empty at build time, the app is
identical to the local-only version: the Firebase SDK is never downloaded and
the strict Content-Security-Policy allows no third-party connections.

---

## 1. Create the Firebase project

1. <https://console.firebase.google.com> → **Add project**. (Google Analytics is not used; you can turn it off.)
2. **Build → Authentication → Get started → Sign-in method → Google → Enable.** Set the public-facing name ("Foundy Flashcards") and a support email.
3. **Authentication → Settings → Authorized domains**: add every host the app is served from, e.g.
   - `localhost` (already there)
   - `YOUR-GITHUB-USER.github.io` (GitHub Pages)
   - `foundyflashcards.com` (custom domain)
   - `YOUR-PROJECT.web.app` / `YOUR-PROJECT.firebaseapp.com` (Firebase Hosting, already there)
4. **Build → Firestore Database → Create database** in **production mode**. Choose a region close to your students. The region can't be changed later.
5. **Build → Storage → Get started** (needed for card images). On the free Spark plan, new projects may need the Blaze plan for Cloud Storage; without Storage the app still works, but card images stay on the device they were added on and are left out of shared decks.
6. **Project settings → General → Your apps → Add app → Web.** Copy the config values into `.env.local` (see `.env.example`):

   ```bash
   VITE_FIREBASE_API_KEY=…
   VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
   VITE_FIREBASE_PROJECT_ID=your-project
   VITE_FIREBASE_APP_ID=…
   VITE_FIREBASE_MESSAGING_SENDER_ID=…
   VITE_FIREBASE_STORAGE_BUCKET=your-project.firebasestorage.app
   VITE_PUBLIC_APP_URL=https://foundyflashcards.com   # optional, used in share links
   ```

   These values are not secrets. **Never** put a service-account key or any Admin SDK credential in a `VITE_` variable or anywhere in the frontend.

7. (Recommended) **App Check** with reCAPTCHA Enterprise reduces abuse of your API key from other sites. It needs a site key and a small code change (`initializeAppCheck`), which is not enabled by default.

## 2. Deploy the security rules and indexes

```bash
npm i -g firebase-tools        # or use npx firebase-tools
firebase login
firebase use --add             # pick your project (writes .firebaserc, which is git-ignored)
firebase deploy --only firestore:rules,firestore:indexes,storage
```

- `firestore.rules`: private libraries, public decks, reports, last-writer-wins guard.
- `firestore.indexes.json`: the composite indexes Explore needs, plus index exemptions for large fields (card text, review logs, shared card chunks) that keep documents under Firestore's index-entry limits and save cost.
- `storage.rules`: private card images, and shared-deck images that only the deck owner can upload.

`storage.rules` reads Firestore (to check who owns a shared deck), so Cloud Storage needs permission to read Firestore. The first `firebase deploy` of these rules asks to grant it; answer **yes**. You can also grant it in the console (Storage → Rules shows a prompt when it's missing). Without it, uploading images to shared decks is refused.

Indexes take a few minutes to build. Until they finish, Explore shows "This search needs a database index that is still being built".

## 3. Allow image downloads (Storage CORS)

The app downloads card images into IndexedDB so they work offline. Browsers need a CORS rule on the bucket. Edit the origins in `storage.cors.json`, then:

```bash
gcloud storage buckets update gs://YOUR-BUCKET --cors-file=storage.cors.json
# or: gsutil cors set storage.cors.json gs://YOUR-BUCKET
```

Without it, images still show online (as links) but are not stored for offline use.

## 4. Moderators

Moderators can hide, restore and feature public decks and read reports. They have the custom claim `admin: true`. Set it from a trusted machine, never from the app:

```bash
npm i --no-save firebase-admin
GOOGLE_APPLICATION_CREDENTIALS=/secure/path/service-account.json node scripts/set-moderator.mjs teacher@example.com
```

In the Firestore console a moderator can then:
- read `publicDecks/{slug}/reports/*`
- set `hidden: false` to restore a deck that was auto-hidden after **3 reports** (the threshold is in `firestore.rules` and `src/cloud/config.ts`)
- set `featured: true` to show a deck in Explore's Featured row

Auto-hiding is done by the reporters' own writes, checked by the rules (one report per student per deck), so it works without Cloud Functions. Notifications, appeal flows or automated content scanning would need a backend (Cloud Functions on the Blaze plan) and are not included.

## 5. Deploy the app

### Recommended: Firebase Hosting

Google sign-in is most reliable when the app and its auth helper run on the **same domain**. Safari and iOS home-screen apps block third-party storage, which can break redirect sign-in on other hosts. With Firebase Hosting, the auth helper (`/__/auth/…`) is served from your own domain:

```bash
npm run build            # with your .env.local / CI variables
firebase deploy --only hosting
```

Then set `VITE_FIREBASE_AUTH_DOMAIN` to your hosting domain (for example `foundyflashcards.com` once it's connected in Hosting, or `your-project.web.app`) and rebuild. `firebase.json` already rewrites all paths to `index.html`, and the service worker skips `/__/` so it never caches the auth helper.

### GitHub Pages (supported)

The included workflow (`.github/workflows/deploy.yml`) builds with the Firebase variables if you add them as **repository variables** (*Settings → Secrets and variables → Actions → Variables*): `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_STORAGE_BUCKET` and optionally `VITE_PUBLIC_APP_URL`.

On GitHub Pages the app signs in with a **popup**, which works in all major desktop and mobile browsers. If a browser blocks the popup, the app falls back to a redirect, and that redirect can fail on Safari/iOS when the auth domain is a different site. Students on those devices should allow popups, or you can host on Firebase Hosting as above.

### Share links

Links look like `https://YOUR-HOST/#/deck/cell-biology-k3x9qa`. The hash form works on every static host (GitHub Pages, Cloudflare Pages, Firebase Hosting) without server rewrites, and the random suffix makes each link unique and unguessable. A deck keeps its link forever, across renames and when switching between private, unlisted and public.

## 6. Local development with emulators

```bash
npx firebase-tools emulators:start           # needs Java 21+
VITE_FIREBASE_USE_EMULATORS=true npm run dev # with demo VITE_FIREBASE_* values, e.g. projectId demo-foundy
npm run test:rules                           # Firestore security-rules tests (emulator)
```

---

## How sync works (for maintainers)

- **Offline first.** The UI only reads and writes IndexedDB (Dexie). Nothing waits for the network.
- **One database per account.** Signed out, the original `foundy-flashcards` database is used. Each Google account gets `foundy-flashcards-u-{uid}`. Switching accounts remounts the app, so no data or state crosses between accounts. Signing out removes the account's copy from the device unless the student keeps it for a personal device.
- **Change capture.** Dexie hooks mark each changed record dirty *inside the same transaction as the change* (`src/sync/tracking.ts`), so every write path is covered: repo functions, imports, backup restores, migrations. Deletes become tombstones. Opening a deck doesn't create an upload.
- **Cards are split.** Content goes in `users/{uid}/cards` and FSRS progress in `users/{uid}/progress`. A text edit on one device and a review on another merge cleanly, and progress never enters shared decks.
- **Conflicts.** Each record (and each card's content and progress separately) carries a logical modification time. The newer version wins, and `firestore.rules` refuses stale writes. A local edit that loses is kept in a *conflicts* list (Settings → Account) and can be restored. An edit made after a delete brings the record back; one made before it is removed with it (and is also kept as a conflict).
- **Cost.** Pulls are incremental (`serverUpdatedAt > cursor`) with realtime listeners while the app is open. Review logs are grouped into one document per day. Shared decks store cards in chunks of ~250 per document, so opening a 300-card deck costs a couple of reads.
- **Migration.** On first sign-in, students can import the signed-out library: preview, duplicate detection (by id, then by normalised question + answer inside a same-named deck), progress kept, and a safety snapshot first. The signed-out library itself is never modified.

## Deployment checklist

- [ ] Google sign-in enabled; support email set
- [ ] Every serving domain is in **Authorized domains**
- [ ] Firestore created in production mode; `firebase deploy --only firestore:rules,firestore:indexes,storage`
- [ ] Indexes show **Enabled** in the console
- [ ] Storage enabled; Storage granted access to Firestore (prompted on the first rules deploy); CORS applied with your real origins
- [ ] `VITE_FIREBASE_*` set (`.env.local` or CI repository variables); no service-account keys anywhere in the repo or frontend
- [ ] `npm run typecheck && npm test && npm run build` pass; `npm run test:rules` passes (CI runs it; once it has passed there, add `rules` to the deploy job's `needs`)
- [ ] After deploying: sign in, create a deck, open it on a second device, share it unlisted and open the link in a private window, publish it publicly and find it in Explore, report it from another account
- [ ] At least one moderator account has the `admin` claim
- [ ] Optional: App Check, budget alerts (Firebase console → Usage and billing)
