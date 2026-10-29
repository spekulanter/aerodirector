import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatResolution } from './previewResolution.ts';

describe('formatResolution', () => {
  it('formats standard HD resolution', () => {
    assert.equal(formatResolution(1920, 1080), '1920\u00d71080');
  });

  it('formats 4K resolution', () => {
    assert.equal(formatResolution(3840, 2160), '3840\u00d72160');
  });

  it('formats square resolution', () => {
    assert.equal(formatResolution(1080, 1080), '1080\u00d71080');
  });

  it('floors fractional dimensions from video metadata', () => {
    assert.equal(formatResolution(1920.6, 1079.4), '1920\u00d71079');
  });

  it('returns null for zero width', () => {
    assert.equal(formatResolution(0, 1080), null);
  });

  it('returns null for zero height', () => {
    assert.equal(formatResolution(1920, 0), null);
  });

  it('returns null for negative dimensions', () => {
    assert.equal(formatResolution(-1, 1080), null);
    assert.equal(formatResolution(1920, -1), null);
  });

  it('returns null for NaN', () => {
    assert.equal(formatResolution(NaN, 1080), null);
    assert.equal(formatResolution(1920, NaN), null);
  });

  it('returns null for Infinity', () => {
    assert.equal(formatResolution(Infinity, 1080), null);
    assert.equal(formatResolution(1920, Infinity), null);
  });

  it('formats small dimensions', () => {
    assert.equal(formatResolution(1, 1), '1\u00d71');
  });
});
