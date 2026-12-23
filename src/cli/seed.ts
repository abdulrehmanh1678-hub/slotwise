import { loadConfig } from '../config.js';
import { createPool, migrate } from '../db.js';
import { LogNotifier } from '../services/notifications.js';
import { DEMO_LOGIN, seedDemo } from './demo.js';

const config = loadConfig();
const db = createPool(config.databaseUrl);
try {
  await migrate(db);
  const seeded = await seedDemo({ db, config, now: Date.now, notifier: new LogNotifier(() => {}) });
  console.log(
    seeded
      ? `Demo business ready. Sign in at /admin with ${DEMO_LOGIN.email} / ${DEMO_LOGIN.password}`
      : 'This database already has a business, so nothing was changed.',
  );
} finally {
  await db.end();
}
