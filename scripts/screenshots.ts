import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { chromium, type Page } from '@playwright/test';

/** Takes the README screenshots from the running app: npm run build && npm run screenshots */
const PORT = '4174';
const base = `http://localhost:${PORT}`;
const server = spawn('npx', ['tsx', 'scripts/e2e-server.ts'], {
  stdio: 'inherit',
  detached: true,
  env: {
    ...process.env,
    PORT,
    DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://slotwise:slotwise@localhost:5432/slotwise',
  },
});
const ready = async () => {
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/healthz`).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('The server did not start.');
};

const executablePath = process.env.CHROMIUM_PATH;
await mkdir('docs', { recursive: true });
try {
  await ready();
  const browser = await chromium.launch(
    executablePath ? { executablePath, args: ['--no-sandbox', '--disable-gpu', '--headless=new'] } : {},
  );
  const open = async (width: number, height: number, colorScheme: 'light' | 'dark' = 'light') => {
    const context = await browser.newContext({
      viewport: { width, height }, deviceScaleFactor: 1.5, timezoneId: 'America/Chicago', locale: 'en-US', colorScheme,
    });
    return context.newPage();
  };
  const shoot = async (page: Page, name: string, fullPage = false) => {
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.mouse.move(0, 0);
    await page.waitForTimeout(250); // let hover and selection colors settle
    await page.screenshot({ path: `docs/${name}.png`, fullPage });
  };
  const toTimes = async (page: Page) => {
    await page.goto(base);
    await page.getByRole('button', { name: /Cut and finish/ }).click();
    await page.getByRole('button', { name: 'Next month' }).click();
    await page.locator('.date:not(:disabled)').nth(4).click();
  };
  const signIn = async (page: Page) => {
    await page.goto(`${base}/admin`);
    await page.getByLabel('Email').fill('owner@example.com');
    await page.getByLabel('Password').fill('demo-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.locator('.timeline').waitFor();
  };

  const customer = await open(1100, 780);
  await toTimes(customer);
  await shoot(customer, 'times');
  await customer.locator('.time').nth(2).click();
  await customer.getByLabel('Name').fill('Sam Example');
  await customer.getByLabel('Email').fill('sam@example.com');
  await customer.getByRole('button', { name: 'Book appointment' }).click();
  await customer.getByRole('heading', { name: "You're booked" }).waitFor();
  await shoot(customer, 'booked');

  const phone = await open(390, 844);
  await toTimes(phone);
  await shoot(phone, 'times-mobile', true);

  const owner = await open(1280, 900);
  await signIn(owner);
  await owner.getByRole('button', { name: 'Next day' }).click();
  await owner.locator('.block').first().waitFor();
  await shoot(owner, 'day');
  await owner.getByRole('link', { name: 'Team and hours' }).click();
  await owner.getByRole('region', { name: 'Marta' }).waitFor();
  await shoot(owner, 'hours');
  const night = await open(1280, 900, 'dark');
  await signIn(night);
  await shoot(night, 'day-dark');
  await browser.close();
} finally {
  process.kill(-server.pid!, 'SIGTERM');
}
