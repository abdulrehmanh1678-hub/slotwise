import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { hashPassword, manageToken, readManageToken, verifyPassword } from '../../src/services/tokens.js';

const id = '3f0c5a52-6a0e-4c55-9d3a-0e1f6f6f3b11';

describe('manage links', () => {
  it('round-trips the appointment id', () => {
    expect(readManageToken('secret', manageToken('secret', id))).toBe(id);
  });

  it('rejects another id, another secret and junk', () => {
    const [, signature] = manageToken('secret', id).split('.');
    expect(readManageToken('secret', `${id.replace('3', '4')}.${signature}`)).toBeNull();
    expect(readManageToken('other', manageToken('secret', id))).toBeNull();
    expect(readManageToken('secret', id)).toBeNull();
    expect(readManageToken('secret', `${id}.${'é'.repeat(32)}`)).toBeNull();
  });
});

describe('passwords', () => {
  it('verifies the right one only, and salts each hash', async () => {
    const stored = await hashPassword('correct horse');
    expect(await verifyPassword('correct horse', stored)).toBe(true);
    expect(await verifyPassword('wrong horse', stored)).toBe(false);
    expect(await verifyPassword('correct horse', 'nonsense')).toBe(false);
    expect(await hashPassword('correct horse')).not.toBe(stored);
  });
});

describe('loadConfig', () => {
  const env = { DATABASE_URL: 'postgres://localhost/x', APP_SECRET: 'x'.repeat(32) };

  it('fills in defaults and trims the public address', () => {
    expect(loadConfig({ ...env, PUBLIC_URL: 'https://book.example.com/' })).toMatchObject({
      publicUrl: 'https://book.example.com', port: 3000, seedDemo: false, trustProxy: false,
    });
  });

  it('names every problem at once', () => {
    expect(() => loadConfig({ APP_SECRET: 'short' })).toThrow(/DATABASE_URL[\s\S]*APP_SECRET/);
  });
});
