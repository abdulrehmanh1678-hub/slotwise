import { expect, type Page, test } from '@playwright/test';

const OWNER = { email: 'owner@example.com', password: 'demo-password' };

async function signIn(page: Page) {
  await page.goto('/admin');
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password').fill(OWNER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Dashboard' })).toBeVisible();
}

/** Goes from the first page to the details form, and returns the chosen time as shown. */
async function chooseTime(page: Page, options: { months?: number } = {}) {
  await page.goto('/');
  await page.getByRole('button', { name: /Cut and finish/ }).click();
  for (let i = 0; i < (options.months ?? 1); i++) await page.getByRole('button', { name: 'Next month' }).click();
  const slot = page.locator('.time').first();
  const label = (await slot.innerText()).trim();
  await slot.click();
  return label;
}

test.beforeEach(({ page }) => {
  page.on('pageerror', (error) => {
    throw error;
  });
});

test('a customer books, moves and cancels an appointment, and the owner sees it', async ({ page, browser }) => {
  await chooseTime(page);
  await page.getByRole('button', { name: 'Book appointment' }).click();
  await expect(page.getByText('Enter a name.')).toBeVisible();
  await expect(page.getByLabel('Email')).toHaveAttribute('aria-invalid', 'true');

  await page.getByLabel('Name').fill('Tess Winterbourne');
  await page.getByLabel('Email').fill('tess@example.com');
  await page.getByRole('button', { name: 'Book appointment' }).click();
  await expect(page.getByRole('heading', { name: "You're booked" })).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Add to calendar' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('appointment.ics');

  await page.getByRole('link', { name: 'Change or cancel this booking' }).click();
  const before = await page.locator('.ticket').innerText();
  await page.getByRole('button', { name: 'Pick a new time' }).click();
  await page.getByRole('button', { name: 'Next month' }).click();
  await page.locator('.time').nth(3).click();
  await page.getByRole('button', { name: /^Move to/ }).click();
  await expect(page.getByText('Your booking has a new time.')).toBeVisible();
  expect(await page.locator('.ticket').innerText()).not.toBe(before);

  const owner = await (await browser.newContext()).newPage();
  await signIn(owner);
  await owner.getByRole('link', { name: 'Appointments' }).click();
  await owner.getByRole('searchbox').fill('tess');
  await owner.getByRole('button', { name: /Tess Winterbourne/ }).click();
  await expect(owner.getByText('Moved by the customer')).toBeVisible();

  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByText('Your booking is cancelled.')).toBeVisible();
  await expect(page.locator('.tag.cancelled')).toBeVisible();
});

test('two customers reach for the same slot: one gets it, the other is offered what is left', async ({ page, browser }) => {
  const other = await (await browser.newContext({ timezoneId: 'America/Chicago' })).newPage();
  const reach = async (p: Page) => {
    await p.goto('/');
    await p.getByRole('button', { name: /Clipper cut/ }).click();
    await p.getByRole('radio', { name: /Wren/ }).check();
    await p.getByRole('button', { name: 'Next month' }).click();
    await p.locator('.time').first().click();
    await p.getByLabel('Name').fill('Pat Example');
    await p.getByLabel('Email').fill('pat@example.com');
  };
  await Promise.all([reach(page), reach(other)]);
  await Promise.all([page, other].map((p) => p.getByRole('button', { name: 'Book appointment' }).click()));

  const winner = (p: Page) => p.getByRole('heading', { name: "You're booked" });
  const loser = (p: Page) => p.getByText('Someone just took that time.');
  await Promise.all([page, other].map((p) => expect(winner(p).or(loser(p))).toBeVisible()));
  const wins = await Promise.all([page, other].map((p) => winner(p).isVisible()));
  expect(wins.filter(Boolean)).toHaveLength(1);
  await expect((wins[0] ? other : page).locator('.time').first()).toBeVisible();
});

test("shows times in the visitor's zone and the salon's", async ({ browser }) => {
  const page = await (await browser.newContext({ timezoneId: 'Europe/London' })).newPage();
  await chooseTime(page);
  await expect(page.getByText('(London time)')).toBeVisible();
  await page.getByRole('button', { name: /Time/ }).click();
  await expect(page.locator('.time').first()).toContainText('in Chicago');
});

test('the owner books by hand, changes hours and plans a day off', async ({ page }) => {
  await signIn(page);
  await expect(page.locator('.block').first()).toBeVisible();

  await page.getByRole('button', { name: 'New appointment' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Date').fill('2030-05-07');
  await dialog.getByLabel('Start').fill('20:30');
  await dialog.getByLabel('Customer name').fill('Walk-in Wanda');
  await dialog.getByLabel('Email').fill('wanda@example.com');
  await dialog.getByRole('button', { name: 'Book appointment' }).click();
  await expect(dialog).toBeHidden();
  await page.getByLabel('Go to date').fill('2030-05-07');
  await expect(page.locator('.block', { hasText: 'Walk-in Wanda' })).toContainText('8:30');

  await page.getByRole('link', { name: 'Team and hours' }).click();
  await page.getByLabel('Reason (only you see this)').fill('Stocktake');
  await page.getByLabel('First day').fill('2030-05-07');
  await page.getByLabel('Last day').fill('2030-05-07');
  await page.getByRole('button', { name: 'Add time off' }).click();
  await expect(page.getByText('One appointment is already booked')).toBeVisible();

  const wren = page.getByRole('region', { name: 'Wren' });
  await wren.getByRole('checkbox', { name: 'Tuesday' }).check();
  await wren.getByRole('button', { name: 'Save hours' }).click();
  await expect(wren.getByText('Hours saved')).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Owner sign-in' })).toBeVisible();
});
