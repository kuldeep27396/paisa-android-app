import { describe, expect, test } from 'bun:test';

import { canReadImages, decideImageRead, mayUploadImage } from '../availability';

describe('image reading availability and upload consent', () => {
  test('canReadImages enables reading when either local OCR or server capability is on', () => {
    expect(canReadImages(true, false)).toBe(true);
    expect(canReadImages(true, null)).toBe(true);
    expect(canReadImages(false, true)).toBe(true);
    expect(canReadImages(false, false)).toBe(false);
    expect(canReadImages(false, null)).toBe(false);
  });

  test('never authorizes automatic upload without explicit per-image consent', () => {
    const serverStates: (boolean | null)[] = [true, false, null];
    for (const serverCapability of serverStates) {
      expect(mayUploadImage(serverCapability, false)).toBe(false);
      // Empty local text, missing amount or missing UTR must cause zero automatic uploads.
      const decision = decideImageRead({
        localFoundValue: false,
        serverCapability,
        consentForThisImage: false,
      });
      expect(decision).not.toBe('upload');
      expect(decision).toBe(serverCapability === true ? 'ask-upload' : 'failed');
    }
  });

  test('allows upload only when server capability is true and consent was explicitly given', () => {
    expect(mayUploadImage(true, true)).toBe(true);
    expect(mayUploadImage(false, true)).toBe(false);
    expect(mayUploadImage(null, true)).toBe(false);
    expect(decideImageRead({ localFoundValue: false, serverCapability: true, consentForThisImage: true })).toBe('upload');
    expect(decideImageRead({ localFoundValue: false, serverCapability: false, consentForThisImage: true })).toBe('failed');
    expect(decideImageRead({ localFoundValue: false, serverCapability: null, consentForThisImage: true })).toBe('failed');
  });

  test('prefers local result even when server capability is on', () => {
    expect(decideImageRead({ localFoundValue: true, serverCapability: true, consentForThisImage: false })).toBe('use-local');
  });
});
