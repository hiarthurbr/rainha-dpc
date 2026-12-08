import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setDbForTests } from '@/lib/db';
import { applySchema } from '@/lib/schema';
import { Store } from '@/lib/store';
import { defaultPolicy } from '@/lib/policy';
import { createTestDb } from './pglite';

let db: Awaited<ReturnType<typeof createTestDb>>;
let store: Store;

beforeAll(async () => {
  db = await createTestDb();
  setDbForTests(db);
  await applySchema(db);
  await applySchema(db); // idempotente
  store = new Store(db);
});

afterAll(async () => {
  setDbForTests(null);
  await db.close();
});

describe('Store (Postgres)', () => {
  it('cria administrador sem duplicar', async () => {
    expect(await store.adminCount()).toBe(0);
    const admin = await store.createAdmin('admin', 'hash');
    expect(admin?.username).toBe('admin');
    expect(await store.createAdmin('admin', 'outro')).toBeNull();
    expect(await store.adminCount()).toBe(1);
  });

  it('guarda e lê JSON, perfis únicos sem diferenciar maiúsculas', async () => {
    const policy = { ...defaultPolicy(), allowedPackages: ['com.example.pos'] };
    const profile = await store.createProfile({ name: 'Caixa', policy, updatedBy: 'admin' });
    expect(profile.policy.allowedPackages).toEqual(['com.example.pos']);
    await expect(store.createProfile({ name: 'caixa', policy })).rejects.toThrow();
    expect((await store.findProfileByName('CAIXA'))?.id).toBe(profile.id);
  });

  it('dispositivos: override, check-in, comandos e entrega', async () => {
    const device = await store.createDevice({ name: 'Caixa 1', tokenHash: 'h1', model: 'X', sdkInt: 35 });
    expect(device.override).toEqual({});
    await store.setDeviceOverride(device.id, { kioskMode: false });
    await store.recordCheckin(device.id, { appliedRevision: 'abc', status: { batteryPercent: 50 }, installedPackages: ['a.b'] });
    const read = (await store.getDevice(device.id))!;
    expect(read.override).toEqual({ kioskMode: false });
    expect(read.status).toEqual({ batteryPercent: 50 });
    expect(read.installedPackages).toEqual(['a.b']);
    expect(read.appliedRevision).toBe('abc');
    expect((await store.findDeviceByTokenHash('h1'))?.id).toBe(device.id);

    const c1 = await store.createCommand({ deviceId: device.id, type: 'sync' });
    const c2 = await store.createCommand({ deviceId: device.id, type: 'reboot' });
    const due = await store.commandsToDeliver(device.id);
    expect(due.map((c) => c.id).sort()).toEqual([c1.id, c2.id].sort());
    await store.markCommandsSent(due.map((c) => c.id));
    expect(await store.commandsToDeliver(device.id)).toHaveLength(0);
    // depois do prazo de reentrega volta a ser entregue
    expect(await store.commandsToDeliver(device.id, Date.now() + 11 * 60_000)).toHaveLength(2);
    expect(await store.recordCommandResult(device.id, c1.id, true, 'ok')).toBe(true);
    expect(await store.recordCommandResult('outro', c2.id, true, 'x')).toBe(false);
    expect((await store.getCommand(c1.id))?.status).toBe('succeeded');

    await store.retireDevice(device.id);
    expect(await store.findDeviceByTokenHash('h1')).toBeNull();
    expect((await store.getCommand(c2.id))?.status).toBe('failed');
  });

  it('enrollment só pode ser consumido uma vez', async () => {
    const e = await store.createEnrollment({ label: 'x', tokenHash: 'tok', expiresAt: new Date(Date.now() + 60_000).toISOString() });
    expect(e.status).toBe('active');
    expect(await store.consumeEnrollment(e.id, 'd')).toBe(true);
    expect(await store.consumeEnrollment(e.id, 'd2')).toBe(false);
    expect((await store.getEnrollment(e.id))?.status).toBe('used');
  });

  it('limitador de login conta falhas na janela e zera ao acertar', async () => {
    const now = Date.now();
    for (let i = 0; i < 5; i += 1) await store.recordLoginFailure('u|1.1.1.1', now);
    expect(await store.loginBlocked('u|1.1.1.1', now)).toBe(true);
    expect(await store.loginBlocked('u|1.1.1.1', now + 16 * 60_000)).toBe(false);
    expect(await store.loginBlocked('outro|1.1.1.1', now)).toBe(false);
    await store.clearLoginFailures('u|1.1.1.1');
    expect(await store.loginBlocked('u|1.1.1.1', now)).toBe(false);
  });

  it('transações desfazem tudo em caso de erro', async () => {
    await expect(
      store.transaction(async (tx) => {
        await tx.setSetting('k', { a: 1 });
        throw new Error('falha');
      })
    ).rejects.toThrow('falha');
    expect(await store.getSetting('k')).toBeNull();
    await store.setSetting('k', { a: 2 });
    expect(await store.getSetting('k')).toEqual({ a: 2 });
  });
});
