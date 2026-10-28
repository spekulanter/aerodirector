import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildTitleEditRequest, hasVideoTitle } from './oneTapTitleIntegration.ts';

describe('buildTitleEditRequest', () => {
  it('returns null for empty string', () => {
    assert.equal(buildTitleEditRequest(''), null);
  });

  it('returns null for whitespace-only string', () => {
    assert.equal(buildTitleEditRequest('   '), null);
  });

  it('returns add_title request for valid title', () => {
    const req = buildTitleEditRequest('My Vacation');
    assert.notEqual(req, null);
    assert.equal(req!.type, 'add_title');
    assert.equal(req!.text, 'My Vacation');
    assert.equal(req!.at, 0);
    assert.equal(req!.duration, 5 * 705_600_000);
    assert.ok(req!.clip_id.startsWith('clp_'));
  });

  it('trims whitespace from title text', () => {
    const req = buildTitleEditRequest('  Hello World  ');
    assert.notEqual(req, null);
    assert.equal(req!.text, 'Hello World');
  });

  it('generates clip_id with correct format', () => {
    const req = buildTitleEditRequest('Test Title');
    assert.notEqual(req, null);
    // clip_id should start with 'clp_' followed by 16 hex characters
    assert.match(req!.clip_id, /^clp_[0-9a-f]{16}$/);
  });

  it('sets duration to exactly 5 flicks-seconds', () => {
    const req = buildTitleEditRequest('Test');
    assert.notEqual(req, null);
    // 5 seconds * 705_600_000 flicks/second
    assert.equal(req!.duration, 3_528_000_000);
  });
});

describe('hasVideoTitle', () => {
  it('returns false for empty string', () => {
    assert.equal(hasVideoTitle(''), false);
  });

  it('returns false for whitespace-only string', () => {
    assert.equal(hasVideoTitle('   '), false);
  });

  it('returns true for non-empty title', () => {
    assert.equal(hasVideoTitle('My Title'), true);
  });

  it('returns true for title with surrounding whitespace', () => {
    assert.equal(hasVideoTitle('  Hello  '), true);
  });
});
