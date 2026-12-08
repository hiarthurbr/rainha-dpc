#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { loadConfig } from './config.js';
import { hashPassword, MIN_ADMIN_PASSWORD_LENGTH } from './security.js';
import { Store } from './store.js';
import { generateSigningKeyPem, loadSigningKey, publicKeyBase64 } from './signing.js';

const [command, ...args] = process.argv.slice(2);
const config = loadConfig();

/** Reads a secret from ADMIN_PASSWORD, from piped stdin, or from an interactive prompt (no echo is not available in readline, so use the env var or a pipe in scripts). */
async function readPassword() {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  if (!process.stdin.isTTY) {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf8').split(/\r?\n/)[0];
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question('Admin password: ');
  } finally {
    rl.close();
  }
}

async function genKeys() {
  if (existsSync(config.signingKeyFile)) {
    const key = loadSigningKey(readFileSync(config.signingKeyFile, 'utf8'));
    console.log('A signing key already exists; it was NOT replaced.');
    console.log(`DPC_POLICY_PUBLIC_KEY=${publicKeyBase64(key)}`);
    return;
  }
  mkdirSync(dirname(config.signingKeyFile), { recursive: true });
  const pem = generateSigningKeyPem();
  writeFileSync(config.signingKeyFile, pem, { mode: 0o600 });
  chmodSync(config.signingKeyFile, 0o600);
  const key = loadSigningKey(pem);
  console.log(`Wrote policy signing key to ${config.signingKeyFile} (keep it private and backed up).`);
  console.log('Set this value as DPC_POLICY_PUBLIC_KEY when building the DPC APK:');
  console.log(`DPC_POLICY_PUBLIC_KEY=${publicKeyBase64(key)}`);
}

async function createAdmin() {
  const username = (args[0] ?? '').trim();
  if (!/^[A-Za-z0-9._-]{3,64}$/.test(username)) {
    throw new Error('Usage: npm run create-admin -- <username>  (3-64 letters, digits, . _ -)');
  }
  const password = await readPassword();
  if (password.length < MIN_ADMIN_PASSWORD_LENGTH) {
    throw new Error(`The admin password must have at least ${MIN_ADMIN_PASSWORD_LENGTH} characters.`);
  }
  mkdirSync(dirname(config.dbFile), { recursive: true });
  const store = new Store(config.dbFile);
  try {
    if (store.findAdmin(username)) throw new Error(`Admin "${username}" already exists.`);
    store.createAdmin(username, await hashPassword(password));
    store.addAudit('cli', 'admin.create', username);
    console.log(`Admin "${username}" created.`);
  } finally {
    store.close();
  }
}

try {
  if (command === 'gen-keys') await genKeys();
  else if (command === 'create-admin') await createAdmin();
  else {
    console.log('Commands: gen-keys | create-admin <username>');
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
