import { describe, expect, it } from 'vitest';
import { authErrorMessage } from './authService';

const err = (code: string) => Object.assign(new Error(`Firebase: Error (${code}).`), { code });

describe('sign-in error messages', () => {
  it('stays quiet when the person closes the window', () => {
    expect(authErrorMessage(err('auth/popup-closed-by-user'))).toBeNull();
    expect(authErrorMessage(err('auth/cancelled-popup-request'))).toBeNull();
  });
  it('says what to do', () => {
    expect(authErrorMessage(err('auth/popup-blocked'))).toMatch(/allow pop-ups/i);
    expect(authErrorMessage(err('foundy/redirect-incomplete'))).toMatch(/did not finish/i);
    expect(authErrorMessage(err('auth/unauthorized-domain'))).toMatch(/authorized domains/i);
    expect(authErrorMessage(err('auth/network-request-failed'))).toMatch(/connection/i);
    expect(authErrorMessage(err('auth/web-storage-unsupported'))).toMatch(/storage/i);
  });
  it('never shows raw Firebase text', () => {
    expect(authErrorMessage(err('auth/something-new'))).not.toContain('Firebase:');
  });
});
