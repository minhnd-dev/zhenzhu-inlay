import { describe, expect, it } from 'vitest';
import { filterPausedHosts, findPausingEntry, normalizeHostInput } from './paused-hosts.js';

describe('normalizeHostInput', () => {
  it.each([
    ['example.com', 'example.com'],
    ['  News.YCombinator.com ', 'news.ycombinator.com'],
    ['https://mail.google.com/mail/u/0/#inbox', 'mail.google.com'],
    ['http://localhost.test:8080/path', 'localhost.test'],
    ['example.com.', 'example.com'],
    ['shop.example.com?ref=1', 'shop.example.com'],
  ])('%s → %s', (raw, host) => {
    expect(normalizeHostInput(raw)).toBe(host);
  });

  it.each(['', '   ', 'localhost', 'not a domain', '.example.com', 'a..b.com', 'exa_mple.com'])(
    'rejects %j',
    (raw) => {
      expect(normalizeHostInput(raw)).toBeNull();
    },
  );
});

describe('findPausingEntry', () => {
  const entries = ['github.com', 'mail.google.com'];

  it('finds the entry itself or the parent domain that covers a subdomain', () => {
    expect(findPausingEntry('github.com', entries)).toBe('github.com');
    expect(findPausingEntry('gist.github.com', entries)).toBe('github.com');
    expect(findPausingEntry('mail.google.com', entries)).toBe('mail.google.com');
  });

  it('does not treat a sibling or a lookalike as covered', () => {
    expect(findPausingEntry('docs.google.com', entries)).toBeNull();
    expect(findPausingEntry('notgithub.com', entries)).toBeNull();
  });
});

describe('filterPausedHosts', () => {
  const entries = ['wise.com', 'chase.com', 'mail.google.com', 'docs.google.com'];

  it('sorts A–Z and keeps everything for an empty query', () => {
    expect(filterPausedHosts(entries, '  ')).toEqual(['chase.com', 'docs.google.com', 'mail.google.com', 'wise.com']);
  });

  it('keeps entries containing the typed text, also from a pasted URL', () => {
    expect(filterPausedHosts(entries, 'GOOGLE')).toEqual(['docs.google.com', 'mail.google.com']);
    expect(filterPausedHosts(entries, 'https://chase.com/login')).toEqual(['chase.com']);
    expect(filterPausedHosts(entries, 'bank')).toEqual([]);
  });

  it('does not change the stored order', () => {
    const stored = [...entries];
    filterPausedHosts(stored, '');
    expect(stored).toEqual(entries);
  });
});
