#!/usr/bin/env node
/**
 * Grant or revoke the moderator role (custom claim {admin: true}).
 * Moderators can hide/restore/feature public decks and read reports.
 *
 * Run on a trusted machine only — never in the browser app:
 *   npm i --no-save firebase-admin
 *   GOOGLE_APPLICATION_CREDENTIALS=./service-account.json node scripts/set-moderator.mjs someone@example.com
 *   GOOGLE_APPLICATION_CREDENTIALS=./service-account.json node scripts/set-moderator.mjs someone@example.com --revoke
 *
 * Keep the service-account JSON out of git (it is covered by .gitignore patterns
 * only if you name it *.local.json — safest is to keep it outside the repo).
 */
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const [email, flag] = process.argv.slice(2);
if (!email) {
  console.error('Usage: node scripts/set-moderator.mjs <email> [--revoke]');
  process.exit(1);
}
initializeApp({ credential: applicationDefault() });
const auth = getAuth();
const user = await auth.getUserByEmail(email);
const claims = { ...(user.customClaims ?? {}) };
if (flag === '--revoke') delete claims.admin;
else claims.admin = true;
await auth.setCustomUserClaims(user.uid, claims);
console.log(`${flag === '--revoke' ? 'Revoked' : 'Granted'} moderator for ${email} (${user.uid}). They must sign out and in again.`);
