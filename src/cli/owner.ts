import { createInterface } from 'node:readline/promises';
import { loadConfig } from '../config.js';
import { createPool, migrate } from '../db.js';
import { saveOwner } from '../services/auth.js';
import { ensureBusiness } from './setup.js';

/** Creates the owner login, or resets its password: OWNER_PASSWORD=... npm run owner -- you@example.com */
const email = process.argv[2];
if (!email?.includes('@')) {
  console.error('Usage: npm run owner -- you@example.com');
  process.exit(1);
}
let password = process.env.OWNER_PASSWORD;
if (!password) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  password = await prompt.question('Password (at least 10 characters, shown as you type): ');
  prompt.close();
}
const db = createPool(loadConfig().databaseUrl);
try {
  await migrate(db);
  await ensureBusiness(db, 'My business', Intl.DateTimeFormat().resolvedOptions().timeZone);
  await saveOwner(db, email, password);
  console.log(`Owner ${email.toLowerCase()} is ready. Sign in at /admin.`);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await db.end();
}
