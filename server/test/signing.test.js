import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSigningKeyPem, loadSigningKey, publicKeyBase64, buildSignedPolicy, verifyText } from '../src/signing.js';
import { POLICY_FORMAT } from '../src/policy.js';
import { hashPassword, verifyPassword, FailureLimiter } from '../src/security.js';

test('signed policy verifies with the published public key and rejects tampering', () => {
  const key = loadSigningKey(generateSigningKeyPem());
  const publicKey = publicKeyBase64(key);
  const policy = { kioskMode: true };
  const { payload, signature } = buildSignedPolicy(key, 'rev-1', policy);

  const parsed = JSON.parse(payload);
  assert.equal(parsed.format, POLICY_FORMAT);
  assert.equal(parsed.revision, 'rev-1');
  assert.deepEqual(parsed.policy, policy);
  assert.equal(verifyText(publicKey, payload, signature), true);
  assert.equal(verifyText(publicKey, payload.replace('true', 'false'), signature), false, 'tampered payload');

  const otherKey = loadSigningKey(generateSigningKeyPem());
  assert.equal(verifyText(publicKeyBase64(otherKey), payload, signature), false, 'wrong key');
});

test('admin passwords are hashed with scrypt and verified in constant time', async () => {
  const stored = await hashPassword('correct horse battery 9');
  assert.match(stored, /^scrypt\$/);
  assert.equal(await verifyPassword('correct horse battery 9', stored), true);
  assert.equal(await verifyPassword('wrong', stored), false);
  assert.equal(await verifyPassword('anything', 'not-a-hash'), false);
});

test('failure limiter blocks after the configured number of failures and forgets after the window', () => {
  let now = 0;
  const limiter = new FailureLimiter({ maxFailures: 3, windowMs: 1000, now: () => now });
  limiter.recordFailure('k');
  limiter.recordFailure('k');
  assert.equal(limiter.isBlocked('k'), false);
  limiter.recordFailure('k');
  assert.equal(limiter.isBlocked('k'), true);
  now = 1500;
  assert.equal(limiter.isBlocked('k'), false);
});
