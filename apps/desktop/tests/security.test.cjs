'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isValidPin,
  hashPin,
  verifyPinHash,
  PinGuard,
  validateSettingsPatch,
} = require('../dist-ts/security.js');
const { compareVersions } = require('../dist-ts/updater.js');

test('PIN hashing uses scrypt with salt and verifies correctly', () => {
  const hash1 = hashPin('1234');
  const hash2 = hashPin('1234');
  assert.match(hash1, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
  assert.notEqual(hash1, hash2);
  assert.equal(hash1.includes('1234'), false);
  assert.equal(verifyPinHash('1234', hash1), true);
  assert.equal(verifyPinHash('1234', hash2), true);
  assert.equal(verifyPinHash('4321', hash1), false);
  assert.equal(verifyPinHash('1234', 'plain-text'), false);
  assert.equal(verifyPinHash('1234', ''), false);
});

test('isValidPin enforces 4 to 12 numeric digits', () => {
  assert.equal(isValidPin('1234'), true);
  assert.equal(isValidPin('123456789012'), true);
  assert.equal(isValidPin('123'), false);
  assert.equal(isValidPin('1234567890123'), false);
  assert.equal(isValidPin('12a4'), false);
  assert.equal(isValidPin(' 1234'), false);
  assert.equal(isValidPin(1234), false);
  assert.equal(isValidPin(null), false);
});

test('PinGuard locks after failures and unlocks after cooldown', () => {
  const hash = hashPin('2468');
  let now = 1000;
  const guard = new PinGuard(3, 1000, () => now);
  assert.deepEqual(guard.check('0000', hash), { ok: false, locked: false, retryAfterMs: 0 });
  assert.deepEqual(guard.check('0000', hash), { ok: false, locked: false, retryAfterMs: 0 });
  const third = guard.check('0000', hash);
  assert.equal(third.ok, false);
  assert.equal(third.locked, true);
  assert.equal(third.retryAfterMs, 1000);
  const whileLocked = guard.check('2468', hash);
  assert.equal(whileLocked.ok, false);
  assert.equal(whileLocked.locked, true);
  now += 1001;
  const ok = guard.check('2468', hash);
  assert.equal(ok.ok, true);
  assert.equal(ok.locked, false);
});

test('validateSettingsPatch sanitizes valid settings and drops unknown keys', () => {
  const res = validateSettingsPatch({
    homeUrl: 'flr.eng.br',
    searchEngineUrl: 'https://duckduckgo.com',
    filterMode: 'whitelist',
    blacklist: ['https://WWW.Facebook.com./x', 'facebook.com', ''],
    whitelist: ['flr.eng.br', 'flr.eng.br'],
    httpsOnly: true,
    blockAds: false,
    proxyMode: 'manual',
    proxyRules: ' socks5://127.0.0.1:1080 ',
    adminPinHash: 'hacked',
    unknownKey: 'x',
  });
  assert.equal(res.error, undefined);
  assert.equal(res.patch.homeUrl, 'https://flr.eng.br/');
  assert.equal(res.patch.searchEngineUrl, 'https://duckduckgo.com/?q=');
  assert.deepEqual(res.patch.blacklist, ['facebook.com']);
  assert.deepEqual(res.patch.whitelist, ['flr.eng.br']);
  assert.equal(res.patch.httpsOnly, true);
  assert.equal(res.patch.blockAds, false);
  assert.equal(res.patch.proxyRules, 'socks5://127.0.0.1:1080');
  assert.equal('adminPinHash' in res.patch, false);
  assert.equal('unknownKey' in res.patch, false);
});

test('validateSettingsPatch rejects invalid values', () => {
  assert.ok(validateSettingsPatch({ homeUrl: 'javascript:alert(1)' }).error);
  assert.ok(validateSettingsPatch({ homeUrl: '' }).error);
  assert.ok(validateSettingsPatch({ searchEngineUrl: 'file:///C:/x' }).error);
  assert.ok(validateSettingsPatch({ filterMode: 'allowall' }).error);
  assert.ok(validateSettingsPatch({ proxyMode: 'tor' }).error);
  assert.ok(validateSettingsPatch({ blockAds: 'yes' }).error);
  assert.ok(validateSettingsPatch({ blacklist: 'facebook.com' }).error);
  assert.ok(validateSettingsPatch({ blacklist: ['bad domain with spaces'] }).error);
  assert.ok(validateSettingsPatch(null).error);
  assert.ok(validateSettingsPatch([]).error);
});

test('compareVersions handles semver tags', () => {
  assert.equal(compareVersions('1.2.0', '1.1.9'), 1);
  assert.equal(compareVersions('v1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('1.0.1', '1.1.0'), -1);
  assert.equal(compareVersions('2.0', '2.0.0'), 0);
});
