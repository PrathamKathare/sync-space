import { describe, expect, it } from 'vitest';
import { formatBytes, initials, timeAgo } from './utils';

describe('web utils', () => {
  it('builds initials', () => {
    expect(initials('Ada Lovelace')).toBe('AL');
    expect(initials('grace')).toBe('G');
    expect(initials('  ')).toBe('?');
    expect(initials('Jean Paul Sartre')).toBe('JP');
  });
  it('formats byte sizes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });
  it('describes relative times', () => {
    expect(timeAgo(new Date())).toBe('just now');
    expect(timeAgo(new Date(Date.now() - 5 * 60_000))).toMatch(/5 minutes ago/);
    expect(timeAgo(new Date(Date.now() - 3 * 3600_000))).toMatch(/3 hours ago/);
  });
});
