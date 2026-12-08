import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalJson,
  defaultPolicy,
  effectivePolicy,
  normalizePolicy,
  policyRevision,
  stripNulls,
  validateOverride,
  ValidationError
} from '../src/policy.js';

test('normalizePolicy fills defaults and sorts/dedupes allowed packages', () => {
  const policy = normalizePolicy({
    allowedPackages: ['com.android.chrome', 'de.mm20.launcher2', 'com.android.chrome'],
    kioskMode: false
  });
  assert.deepEqual(policy.allowedPackages, ['com.android.chrome', 'de.mm20.launcher2']);
  assert.equal(policy.kioskMode, false);
  assert.equal(policy.blockUnlistedApps, true, 'blocking unlisted apps is the default');
  assert.equal(policy.allowLocalChanges, false);
  assert.equal(policy.checkinIntervalMinutes, 15);
});

test('normalizePolicy rejects unknown fields and invalid values, reporting every problem', () => {
  assert.throws(
    () => normalizePolicy({
      allowedPackages: ['not a package', 'com.ok.app'],
      kioskMode: 'yes',
      checkinIntervalMinutes: 5,
      telemetry: true,
      chrome: { homepage: 'http://insecure.example', blocklist: ['*'] }
    }),
    (error) => {
      assert.ok(error instanceof ValidationError);
      assert.equal(error.status, 400);
      const text = error.errors.join('\n');
      assert.match(text, /allowedPackages\[0\]/);
      assert.match(text, /kioskMode must be true or false/);
      assert.match(text, /checkinIntervalMinutes/);
      assert.match(text, /unknown policy field "telemetry"/);
      assert.match(text, /chrome.homepage must be an https/);
      return true;
    }
  );
});

test('chrome URL patterns are trimmed and must not contain control characters', () => {
  const policy = normalizePolicy({ chrome: { allowlist: [' https://portal.example.com ', 'https://portal.example.com'] } });
  assert.deepEqual(policy.chrome.allowlist, ['https://portal.example.com']);
  assert.throws(() => normalizePolicy({ chrome: { blocklist: ['bad\npattern'] } }), ValidationError);
});

test('override merges into the global policy and null removes the override again', () => {
  const global = normalizePolicy({ allowedPackages: ['com.android.chrome'], chrome: { homepage: 'https://a.example' } });
  const override = stripNulls({ allowedPackages: ['com.android.chrome', 'com.example.pos'], chrome: { homepage: null } });
  assert.deepEqual(override, { allowedPackages: ['com.android.chrome', 'com.example.pos'], chrome: {} });

  const effective = effectivePolicy(global, { allowedPackages: ['com.example.pos'], chrome: { homepage: 'https://b.example' } });
  assert.deepEqual(effective.allowedPackages, ['com.example.pos'], 'arrays are replaced, not merged');
  assert.equal(effective.chrome.homepage, 'https://b.example');

  const inherited = effectivePolicy(global, { chrome: { homepage: null } });
  assert.equal(inherited.chrome.homepage, 'https://a.example');
});

test('validateOverride rejects an override that makes the policy invalid', () => {
  const global = normalizePolicy({});
  assert.throws(() => validateOverride(global, { checkinIntervalMinutes: 1 }), ValidationError);
  assert.deepEqual(validateOverride(global, { kioskMode: false, chrome: null }), { kioskMode: false });
});

test('policy revision is stable regardless of key order and changes with content', () => {
  const a = normalizePolicy({ kioskMode: false, allowedPackages: ['com.a.b'] });
  // Same content, different key order and an explicit default value: must produce the same revision.
  const b = { allowedPackages: ['com.a.b'], kioskMode: false, blockUnlistedApps: true, ...defaultPolicy(), allowedPackages: ['com.a.b'], kioskMode: false };
  assert.equal(policyRevision(a), policyRevision(normalizePolicy(JSON.parse(JSON.stringify(b)))));
  assert.notEqual(policyRevision(a), policyRevision(normalizePolicy({ kioskMode: true, allowedPackages: ['com.a.b'] })));
  assert.equal(canonicalJson({ b: 1, a: [{ d: 1, c: 2 }] }), '{"a":[{"c":2,"d":1}],"b":1}');
});
