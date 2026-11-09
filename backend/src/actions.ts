// One-step reminder actions for clients that aren't the app (the desktop
// notch's Agenda pill): the same choices the app offers on a reminder, done on
// the server with the app's own pure rules from src/lib/reminders.ts, so no
// client re-derives a next due date or a history entry.
//
//   POST /api/reminders/:id/complete  { amount?, paidOn?, updateExpected? }
//   POST /api/reminders/:id/skip
//   POST /api/reminders/:id/snooze    { until }   (ISO date-time, in the future)
//   POST /api/reminders/:id/status    { status: 'active' | 'paused' }
//   POST /api/reminders/:id/delete
//
// Each answers { reminder, undo }: `reminder` is the record afterwards (null
// once deleted) and `undo` the records exactly as they were, which the client
// puts back with the existing POST /api/reminders/bulk — the app's own Undo
// does the same (restoreReminder).
import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { getRecord, listRecords, putManyRecords, putRecord, removeRecord } from './db';
import { completeWithPayment, effectiveStatus, skipCycle, snoozeTo, withStatus } from '../../src/lib/reminders';
import { isValidISODate } from '../../src/lib/dates';
import type { Reminder } from '../../src/types';

export const ACTIONS = ['complete', 'skip', 'snooze', 'status', 'delete'] as const;
export type Action = (typeof ACTIONS)[number];

export interface ActionResult {
  reminder: Reminder | null;
  undo: Reminder[];
}

/** A refusal the client can show as is. */
export class ActionError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const historyId = () => `h_${randomUUID()}`;

export function runAction(userId: number, id: string, action: Action, body: unknown, now: Date = new Date()): ActionResult {
  const r = getRecord<Reminder>(userId, 'reminders', id);
  if (!r) throw new ActionError(404, 'reminder not found');
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const nowIso = now.toISOString();
  const status = effectiveStatus(r, now);
  const save = (next: Reminder): ActionResult => ({ reminder: putRecord(userId, 'reminders', next), undo: [r] });

  switch (action) {
    case 'complete': {
      if (status !== 'active') throw new ActionError(409, 'only an active reminder can be marked done');
      const amount = b.amount;
      if (amount != null && (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0)) {
        throw new ActionError(400, 'amount must be a positive number');
      }
      const paidOn = b.paidOn;
      if (paidOn != null && (typeof paidOn !== 'string' || !isValidISODate(paidOn))) {
        throw new ActionError(400, 'paidOn must be a YYYY-MM-DD date');
      }
      return save(
        completeWithPayment(r, historyId(), nowIso, {
          amount: amount ?? undefined,
          paidOn: paidOn ?? undefined,
          updateExpected: b.updateExpected === true,
        }),
      );
    }
    case 'skip':
      if (status !== 'active') throw new ActionError(409, 'only an active reminder can skip a cycle');
      if (!r.repeat) throw new ActionError(409, 'only repeating reminders can skip a cycle');
      return save(skipCycle(r, historyId(), nowIso));
    case 'snooze': {
      if (status !== 'active') throw new ActionError(409, 'only an active reminder can be snoozed');
      const until = typeof b.until === 'string' ? new Date(b.until) : null;
      if (!until || Number.isNaN(until.getTime()) || until <= now) throw new ActionError(400, 'until must be a future date-time');
      return save(snoozeTo(r, until.toISOString(), nowIso));
    }
    case 'status': {
      if (b.status !== 'active' && b.status !== 'paused') throw new ActionError(400, "status must be 'active' or 'paused'");
      if (r.status === 'done') throw new ActionError(409, 'a done reminder is reopened, not resumed');
      return save(withStatus(r, b.status, nowIso));
    }
    case 'delete': {
      // As in the app: anything charged to this card loses the link rather than dangling.
      const linked = listRecords<Reminder>(userId, 'reminders').filter((x) => x.paidWithId === id);
      putManyRecords(
        userId,
        'reminders',
        linked.map((x) => ({ ...x, paidWithId: undefined, updatedAt: nowIso })),
      );
      removeRecord(userId, 'reminders', id);
      return { reminder: null, undo: [r, ...linked] };
    }
  }
}

export const actionsRouter = Router();

actionsRouter.post('/reminders/:id/:action', (req: Request, res: Response, next) => {
  const action = req.params.action as Action;
  if (!ACTIONS.includes(action)) return next();
  try {
    res.json(runAction(req.user!.id, req.params.id, action, req.body));
  } catch (err) {
    if (err instanceof ActionError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    throw err;
  }
});
