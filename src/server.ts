import { buildApp } from './app.js';
import { seedDemo } from './cli/demo.js';
import { loadConfig } from './config.js';
import type { Context } from './context.js';
import { createPool, migrate } from './db.js';
import { deliverPending, LogNotifier, queueReminders } from './services/notifications.js';

const config = loadConfig();
const db = createPool(config.databaseUrl);
let log = (line: string) => console.log(line);
const ctx: Context = { db, config, now: Date.now, notifier: new LogNotifier((line) => log(line)) };

const applied = await migrate(db);
if (config.seedDemo) await seedDemo(ctx);
const app = await buildApp(ctx);
log = (line) => app.log.info(line);
if (applied.length) app.log.info({ applied }, 'database migrated');
db.on('error', (err) => app.log.error({ err }, 'idle database connection failed'));

// Reminders, plus a second chance for messages whose delivery failed.
const tick = async () => {
  try {
    await queueReminders(ctx);
    await deliverPending(ctx);
  } catch (err) {
    app.log.error({ err }, 'reminder run failed');
  }
};
const timer = setInterval(() => void tick(), 60_000);

await app.listen({ host: config.host, port: config.port });
void tick();

let closing = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    clearInterval(timer);
    void app.close().then(() => db.end());
  });
}
