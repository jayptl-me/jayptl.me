// Secret checks take the same path whatever the length of the guess.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const crypto = require('node:crypto');
const { bearerOk, sign, verify, sha256, keyedHash } = require('../../src/core/auth.js');

const req = (value) => ({ headers: { authorization: value } });

test('a guess of the wrong length still runs the constant-time compare', () => {
  const real = crypto.timingSafeEqual;
  let compares = 0;
  crypto.timingSafeEqual = (a, b) => { compares++; return real(a, b); };
  try {
    assert.equal(bearerOk(req('Bearer x'), 'a-much-longer-secret-value'), false);
    assert.equal(bearerOk(req(''), 'a-much-longer-secret-value'), false);
    assert.equal(compares, 2, 'length alone never short-cuts the check');
    // Negative control: the right secret still passes, a near miss fails.
    assert.equal(bearerOk(req('Bearer a-much-longer-secret-value'), 'a-much-longer-secret-value'), true);
    assert.equal(bearerOk(req('Bearer a-much-longer-secret-valuE'), 'a-much-longer-secret-value'), false);
  } finally {
    crypto.timingSafeEqual = real;
  }
});

test('bearerOk rejects empty or missing secrets, missing headers, and non-Bearer prefixes', () => {
  assert.equal(bearerOk(req('Bearer '), ''), false);
  assert.equal(bearerOk(req('Bearer secret'), ''), false);
  assert.equal(bearerOk(req('Bearer secret'), null), false);
  assert.equal(bearerOk(req('Bearer secret'), undefined), false);
  assert.equal(bearerOk({ headers: {} }, 'secret'), false);
  assert.equal(bearerOk(req('Basic secret'), 'secret'), false);
  assert.equal(bearerOk(req('bearer secret'), 'secret'), false);
  assert.equal(bearerOk(req('Bearer'), 'secret'), false);
});

test('sign and verify round-trip valid and dotted payloads and reject malformed or tampered tokens', () => {
  const secret = 'signing-secret';
  const simple = sign('booking-123', secret);
  assert.equal(verify(simple, secret), 'booking-123');

  const dotted = sign('user.42.role', secret);
  assert.equal(verify(dotted, secret), 'user.42.role');

  // Negative controls: non-string tokens and empty or missing secrets.
  for (const badToken of [null, undefined, 123, {}, []]) {
    assert.equal(verify(badToken, secret), null);
  }
  assert.equal(verify(simple, ''), null);
  assert.equal(verify(simple, null), null);
  assert.equal(verify(simple, undefined), null);
  for (const badSecret of [123, {}, true]) assert.equal(verify(simple, badSecret), null);

  // Negative controls: dotless and leading-dot tokens.
  assert.equal(verify('nodot', secret), null);
  assert.equal(verify('.leadingdot', secret), null);

  // Negative controls: wrong-length signatures must return null without throwing RangeError.
  assert.equal(verify(simple.slice(0, -1), secret), null);
  assert.equal(verify(`${simple}extra`, secret), null);

  // Negative controls: same-length tampered signature, tampered payload, and wrong secret.
  const flippedChar = simple.endsWith('A') ? 'B' : 'A';
  assert.equal(verify(simple.slice(0, -1) + flippedChar, secret), null);
  assert.equal(verify(simple.replace('booking-123', 'booking-124'), secret), null);
  assert.equal(verify(simple, 'wrong-secret'), null);
});

test('sha256 returns deterministic lowercase hex digests', () => {
  const expected = crypto.createHash('sha256').update('hello').digest('hex');
  assert.equal(sha256('hello'), expected);
  assert.equal(sha256('hello'), sha256('hello'));
  assert.notEqual(sha256('hello'), sha256('world'));
});

test('keyedHash binds the email namespace and secret key', () => {
  const expected = crypto.createHmac('sha256', 'key-a').update('email:user@example.com').digest('hex');
  const hash = keyedHash('user@example.com', 'key-a');
  assert.equal(hash, expected);
  // Negative controls: different secret, different text, and unprefixed HMAC all differ.
  assert.notEqual(hash, keyedHash('user@example.com', 'key-b'));
  assert.notEqual(hash, keyedHash('other@example.com', 'key-a'));
  assert.notEqual(hash, crypto.createHmac('sha256', 'key-a').update('user@example.com').digest('hex'));
});
