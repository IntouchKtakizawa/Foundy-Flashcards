import { describe, expect, it } from 'vitest';
import { sharingSteps } from './shared';

describe('sharing write order', () => {
  it('narrows access before uploading content', () => {
    expect(sharingSteps('public', 'unlisted')).toEqual(['setVisibility', 'publish']);
  });
  it('uploads nothing when going private', () => {
    expect(sharingSteps('public', 'private')).toEqual(['setVisibility']);
    expect(sharingSteps('unlisted', 'private')).toEqual(['setVisibility']);
  });
  it('publishes content before widening access', () => {
    expect(sharingSteps(null, 'public')).toEqual(['publish']);
    expect(sharingSteps('private', 'public')).toEqual(['publish']);
    expect(sharingSteps('unlisted', 'unlisted')).toEqual(['publish']);
  });
});
