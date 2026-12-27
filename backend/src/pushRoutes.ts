// The iPhone notifications switch in Settings. Mounted after requireUser, and
// before the generic store routes.
import { Router, type NextFunction, type Request, type Response } from 'express';
import { push } from './db';

export const pushRouter = Router();

// What the switch in the app shows. known: this very device gets them.
const pushState = (userId: number, endpoint: unknown) => ({
  key: push.publicKey(),
  on: push.channel(userId) === 'iphone' && push.knows(userId, endpoint),
});

pushRouter.post('/push/state', (req: Request, res: Response) => {
  res.json(pushState(req.user!.id, req.body?.endpoint));
});

// On only once this device has really accepted a test.
pushRouter.post('/push/on', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!.id;
    const sub = req.body?.sub;
    if (!push.add(user, sub)) {
      res.status(400).json({ error: 'invalid subscription' });
      return;
    }
    const test = { title: 'PRM', body: 'Alerts will arrive on this iPhone.', tag: 'channel', url: '/' };
    if (!(await push.send(user, test, sub.endpoint))) {
      push.forget(user, sub.endpoint);
      res.status(502).json({ error: 'not delivered' });
      return;
    }
    push.setChannel(user, 'iphone');
    res.json(pushState(user, sub.endpoint));
  } catch (err) {
    next(err);
  }
});

pushRouter.post('/push/off', (req: Request, res: Response) => {
  push.setChannel(req.user!.id, 'telegram');
  res.json(pushState(req.user!.id, req.body?.endpoint));
});

// Signing out on a device: it must not keep getting this account's alerts.
pushRouter.post('/push/forget', (req: Request, res: Response) => {
  push.forget(req.user!.id, req.body?.endpoint);
  res.status(204).send();
});
