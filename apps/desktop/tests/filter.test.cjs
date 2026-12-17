'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeDomain,
  matchesDomainList,
  isUrlAllowed,
  resolveNavigationInput,
  upgradeToHttpsUrl,
  isExternalProtocol,
  isLocalHostname,
} = require('../dist-ts/filter.js');

function settings(overrides = {}) {
  return {
    homeUrl: 'https://flr.eng.br/',
    searchEngineUrl: 'https://www.google.com/search?q=',
    filterMode: 'blacklist',
    blacklist: [],
    whitelist: ['flr.eng.br'],
    ...overrides,
  };
}

test('normalizeDomain handles scheme, www, paths, ports and trailing dots', () => {
  assert.equal(normalizeDomain('https://WWW.Facebook.com./path?x=1#y'), 'facebook.com');
  assert.equal(normalizeDomain('  instagram.com:443  '), 'instagram.com');
  assert.equal(normalizeDomain('sub.domain.com.br'), 'sub.domain.com.br');
  assert.equal(normalizeDomain(''), '');
  assert.equal(normalizeDomain('http://www.example.com'), 'example.com');
});

test('matchesDomainList blocks domain and subdomains but not lookalikes', () => {
  assert.equal(matchesDomainList('facebook.com', ['facebook.com']), true);
  assert.equal(matchesDomainList('m.facebook.com', ['facebook.com']), true);
  assert.equal(matchesDomainList('facebook.com.', ['facebook.com']), true);
  assert.equal(matchesDomainList('notfacebook.com', ['facebook.com']), false);
  assert.equal(matchesDomainList('facebook.com.evil.test', ['facebook.com']), false);
  assert.equal(matchesDomainList('sub.example.com.br', ['example.com.br']), true);
});

test('isUrlAllowed only allows http/https and enforces blacklist with trailing dot', () => {
  const s = settings({ blacklist: ['facebook.com'] });
  assert.equal(isUrlAllowed('https://facebook.com/', s), false);
  assert.equal(isUrlAllowed('https://facebook.com./', s), false);
  assert.equal(isUrlAllowed('https://m.facebook.com./x', s), false);
  assert.equal(isUrlAllowed('https://example.com/', s), true);
  assert.equal(isUrlAllowed('file:///C:/Windows/System32/drivers/etc/hosts', s), false);
  assert.equal(isUrlAllowed('data:text/html,<h1>x</h1>', s), false);
  assert.equal(isUrlAllowed('about:blank', s), false);
  assert.equal(isUrlAllowed('devtools://devtools/bundled/inspector.html', s), false);
  assert.equal(isUrlAllowed('blob:https://example.com/id', s), false);
  assert.equal(isUrlAllowed('javascript:alert(1)', s), false);
  assert.equal(isUrlAllowed('not a url', s), false);
  assert.equal(isUrlAllowed('', s), false);
});

test('isUrlAllowed whitelist mode allows listed hosts and home host', () => {
  const s = settings({ filterMode: 'whitelist', whitelist: ['flr.eng.br', 'google.com'], homeUrl: 'https://portal.flr.eng.br/' });
  assert.equal(isUrlAllowed('https://flr.eng.br/', s), true);
  assert.equal(isUrlAllowed('https://docs.google.com/', s), true);
  assert.equal(isUrlAllowed('https://portal.flr.eng.br/', s), true);
  assert.equal(isUrlAllowed('https://evil.com/', s), false);
  assert.equal(isUrlAllowed('https://google.com.evil.com/', s), false);
});

test('resolveNavigationInput classifies URLs, local hosts, intranet and searches', () => {
  const search = 'https://www.google.com/search?q=';
  assert.equal(resolveNavigationInput('example.com', search), 'https://example.com/');
  assert.equal(resolveNavigationInput('https://example.com/a?b=1', search), 'https://example.com/a?b=1');
  assert.equal(resolveNavigationInput('localhost:3000', search), 'http://localhost:3000/');
  assert.equal(resolveNavigationInput('192.168.0.10:8080/x', search), 'http://192.168.0.10:8080/x');
  assert.equal(resolveNavigationInput('intranet:8080', search), 'http://intranet:8080/');
  assert.equal(resolveNavigationInput('//example.com/x', search), 'https://example.com/x');
  assert.equal(resolveNavigationInput('flr', search), `${search}flr`);
  assert.equal(resolveNavigationInput('como fazer bolo', search), `${search}como%20fazer%20bolo`);
  assert.equal(resolveNavigationInput('mailto:teste@flr.eng.br', search), 'mailto:teste@flr.eng.br');
  assert.equal(resolveNavigationInput('javascript:alert(1)', search), 'javascript:alert(1)');
  assert.equal(resolveNavigationInput('', search), '');
  assert.equal(resolveNavigationInput('example.com.', search), 'https://example.com./');
  assert.match(resolveNavigationInput('ação.com.br', search), /^https:\/\/xn--/);
});

test('resolveNavigationInput upgrades public http to https when httpsOnly', () => {
  const search = 'https://www.google.com/search?q=';
  assert.equal(resolveNavigationInput('http://example.com/x', search, { httpsOnly: true }), 'https://example.com/x');
  assert.equal(resolveNavigationInput('http://example.com/x', search, { httpsOnly: false }), 'http://example.com/x');
  assert.equal(resolveNavigationInput('http://localhost:8080/', search, { httpsOnly: true }), 'http://localhost:8080/');
  assert.equal(resolveNavigationInput('http://192.168.0.2/', search, { httpsOnly: true }), 'http://192.168.0.2/');
});

test('upgradeToHttpsUrl respects local hosts and httpsOnly flag', () => {
  assert.equal(upgradeToHttpsUrl('http://example.com/', true), 'https://example.com/');
  assert.equal(upgradeToHttpsUrl('http://example.com/', false), 'http://example.com/');
  assert.equal(upgradeToHttpsUrl('http://localhost:3000/', true), 'http://localhost:3000/');
  assert.equal(upgradeToHttpsUrl('http://10.0.0.5/', true), 'http://10.0.0.5/');
  assert.equal(isLocalHostname('172.20.1.1'), true);
  assert.equal(isLocalHostname('8.8.8.8'), false);
  assert.equal(isExternalProtocol('tel:+5511999999999'), true);
  assert.equal(isExternalProtocol('https://example.com'), false);
});
