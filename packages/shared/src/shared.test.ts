import { describe, expect, it } from 'vitest';
import {
  colorForId,
  createDocumentSchema,
  hasDocRole,
  hasWorkspaceRole,
  maxDocRole,
  positionBetween,
  positionForInsert,
  registerSchema,
} from './index.js';

describe('roles', () => {
  it('ranks workspace roles', () => {
    expect(hasWorkspaceRole('OWNER', 'ADMIN')).toBe(true);
    expect(hasWorkspaceRole('MEMBER', 'ADMIN')).toBe(false);
    expect(hasWorkspaceRole(null, 'GUEST')).toBe(false);
  });
  it('ranks doc roles and takes max', () => {
    expect(hasDocRole('EDITOR', 'VIEWER')).toBe(true);
    expect(hasDocRole('VIEWER', 'COMMENTER')).toBe(false);
    expect(maxDocRole('VIEWER', 'COMMENTER')).toBe('COMMENTER');
    expect(maxDocRole(null, 'VIEWER')).toBe('VIEWER');
    expect(maxDocRole(null, null)).toBe(null);
  });
});

describe('positions', () => {
  it('computes midpoints and ends', () => {
    expect(positionBetween(null, null)).toBe(1024);
    expect(positionBetween(1024, null)).toBe(2048);
    expect(positionBetween(null, 1024)).toBe(0);
    expect(positionBetween(1, 2)).toBe(1.5);
  });
  it('inserts before a sibling', () => {
    const s = [
      { id: 'a', position: 1 },
      { id: 'b', position: 3 },
    ];
    expect(positionForInsert(s, 'b').position).toBe(2);
    expect(positionForInsert(s, 'a').position).toBe(1 - 1024);
    expect(positionForInsert(s, null).position).toBe(3 + 1024);
    expect(positionForInsert([], null).position).toBe(1024);
  });
  it('flags tiny gaps for rebalance', () => {
    const s = [
      { id: 'a', position: 1 },
      { id: 'b', position: 1 + 1e-7 },
    ];
    expect(positionForInsert(s, 'b').needsRebalance).toBe(true);
  });
});

describe('schemas', () => {
  it('normalises email and enforces password policy', () => {
    const ok = registerSchema.safeParse({ name: ' Ann ', email: ' Ann@Example.COM ', password: 'secret123' });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.email).toBe('ann@example.com');
      expect(ok.data.name).toBe('Ann');
    }
    expect(registerSchema.safeParse({ name: 'a', email: 'a@b.co', password: 'short' }).success).toBe(false);
    expect(registerSchema.safeParse({ name: 'a', email: 'a@b.co', password: 'lettersonly' }).success).toBe(
      false,
    );
  });
  it('applies document defaults', () => {
    const d = createDocumentSchema.parse({});
    expect(d).toMatchObject({ title: 'Untitled', type: 'PAGE', visibility: 'WORKSPACE' });
    expect(createDocumentSchema.safeParse({ type: 'NOPE' }).success).toBe(false);
  });
  it('gives deterministic colours', () => {
    expect(colorForId('abc')).toBe(colorForId('abc'));
    expect(colorForId('abc')).toMatch(/^#[0-9a-f]{6}$/);
  });
});
