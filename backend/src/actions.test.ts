// The one-step reminder actions (actions.ts) against a throwaway on-disk DB,
// like db.test.ts: each action changes the record as the app does and returns
// the previous state for Undo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type * as Db from './db';
import type * as Actions from './actions';
import type { Reminder } from '../../src/types';

const dir = mkdtempSync(join(tmpdir(), 'prm-actions-test-'));
process.env.DB_PATH = join(dir, 'test.db');

let db: typeof Db;
let actions: typeof Actions;
const ME = 1;
const OTHER = 2;
const NOW = new Date(2026, 10, 9, 12); // 9 Nov 2026, noon

function rem(id: string, extra: Partial<Reminder> = {}): Reminder {
  return {
    id,
    title: id,
    categoryId: 'cat_bills',
    dueDate: '2026-11-08',
    repeat: { every: 1, unit: 'month' },
    alerts: [],
    status: 'active',
    history: [],
    amount: 18,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  } as Reminder;
}

test.before(async () => {
  db = await import('./db');
  actions = await import('./actions');
});

const run = (id: string, action: Actions.Action, body: unknown = {}, user = ME) => actions.runAction(user, id, action, body, NOW);
const stored = (id: string) => db.getRecord<Reminder>(ME, 'reminders', id);

test('complete moves a repeating reminder to its next date and logs the payment', () => {
  db.putRecord(ME, 'reminders', rem('r1'));
  const res = run('r1', 'complete');
  assert.equal(res.reminder?.dueDate, '2026-12-08');
  assert.equal(res.reminder?.history[0].amount, 18);
  assert.equal(res.undo[0].dueDate, '2026-11-08');
  assert.equal(stored('r1')?.dueDate, '2026-12-08');
});

test('complete with a different amount can make it the new expected one', () => {
  db.putRecord(ME, 'reminders', rem('r2'));
  const res = run('r2', 'complete', { amount: 21.5, paidOn: '2026-11-07', updateExpected: true });
  assert.equal(res.reminder?.history[0].amount, 21.5);
  assert.equal(res.reminder?.history[0].paidOn, '2026-11-07');
  assert.equal(res.reminder?.amount, 21.5);
  db.putRecord(ME, 'reminders', rem('r3'));
  assert.equal(run('r3', 'complete', { amount: 21.5 }).reminder?.amount, 18);
});

test('a one-off becomes done; bad input is refused', () => {
  db.putRecord(ME, 'reminders', rem('once', { repeat: undefined }));
  assert.equal(run('once', 'complete').reminder?.status, 'done');
  assert.throws(() => run('once', 'complete'), { status: 409 });
  db.putRecord(ME, 'reminders', rem('bad'));
  assert.throws(() => run('bad', 'complete', { amount: -1 }), { status: 400 });
  assert.throws(() => run('bad', 'complete', { paidOn: '2026-13-01' }), { status: 400 });
});

test('skip logs a skipped cycle; one-offs cannot skip', () => {
  db.putRecord(ME, 'reminders', rem('s1'));
  const res = run('s1', 'skip');
  assert.equal(res.reminder?.dueDate, '2026-12-08');
  assert.equal(res.reminder?.history[0].skipped, true);
  db.putRecord(ME, 'reminders', rem('s2', { repeat: undefined }));
  assert.throws(() => run('s2', 'skip'), { status: 409 });
});

test('snooze needs a future time; status pauses, resumes and cancels a snooze', () => {
  db.putRecord(ME, 'reminders', rem('z'));
  assert.throws(() => run('z', 'snooze', { until: '2026-11-01T09:00:00Z' }), { status: 400 });
  const until = new Date(2026, 10, 10, 9).toISOString();
  assert.equal(run('z', 'snooze', { until }).reminder?.snoozedUntil, until);
  assert.equal(stored('z')?.status, 'snoozed');
  const back = run('z', 'status', { status: 'active' });
  assert.equal(back.reminder?.status, 'active');
  assert.equal(back.reminder?.snoozedUntil, undefined);
  assert.equal(run('z', 'status', { status: 'paused' }).reminder?.status, 'paused');
  assert.throws(() => run('z', 'status', { status: 'done' }), { status: 400 });
});

test('delete unlinks what was charged to it and returns everything for Undo', () => {
  db.putRecord(ME, 'reminders', rem('card'));
  db.putRecord(ME, 'reminders', rem('netflix', { paidWithId: 'card' }));
  const res = run('card', 'delete');
  assert.equal(res.reminder, null);
  assert.equal(stored('card'), undefined);
  assert.equal(stored('netflix')?.paidWithId, undefined);
  assert.deepEqual(res.undo.map((r) => r.id), ['card', 'netflix']);
  assert.equal(res.undo[1].paidWithId, 'card');
});

test("another user's reminder is not found", () => {
  db.putRecord(ME, 'reminders', rem('mine'));
  assert.throws(() => run('mine', 'complete', {}, OTHER), { status: 404 });
});
