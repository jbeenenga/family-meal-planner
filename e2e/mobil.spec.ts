import { expect, test, type Page } from '@playwright/test';

const HEUTE = '/?heute=2027-01-06';

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test('Handy: keine Ansicht ragt seitlich hinaus', async ({ page }) => {
  await page.goto(HEUTE);
  await expect(page.getByTestId('hero')).toBeVisible();
  for (const r of ['uebersicht', 'planen', 'einkauf', 'auswertung', 'einstellungen', 'import', 'rezept/2027-01-06', 'kochen/2027-01-06']) {
    await page.evaluate((hash) => (location.hash = hash), `#/${r}`);
    await page.waitForLoadState('networkidle');
    expect(await overflow(page), r).toBeLessThanOrEqual(0);
  }
});

test('Handy: Überblick zeigt die Tage untereinander', async ({ page }) => {
  await page.goto(`${HEUTE}#/uebersicht`);
  const days = page.locator('.wolist__day');
  await expect(days).toHaveCount(7);
  await expect(days.nth(2)).toContainText('Quesadillas');
  await expect(page.getByRole('table')).toHaveCount(0);
  const first = (await days.nth(0).boundingBox())!;
  const second = (await days.nth(1).boundingBox())!;
  expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
  // Gedreht ist Platz für die Tabelle
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByRole('table')).toBeVisible();
});

test('Handy: Wochenpfeile liegen in der Kopfzeile, nicht über dem Inhalt', async ({ page }) => {
  await page.goto(`${HEUTE}#/einkauf`);
  const content = (await page.getByRole('heading', { name: /Einkauf/ }).boundingBox())!;
  for (const name of ['Vorherige Woche', 'Nächste Woche']) {
    const box = (await page.getByRole('link', { name }).boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(content.y);
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(48);
  }
});

test('Handy: Timer verdeckt die Knöpfe im Kochmodus nicht', async ({ page }) => {
  await page.goto(`${HEUTE}#/kochen/2027-01-06`);
  await page.getByRole('button', { name: /Timer 6 min/ }).click();
  const chip = (await page.locator('.timerchip').boundingBox())!;
  const next = (await page.getByRole('button', { name: 'Weiter ›' }).boundingBox())!;
  expect(next.y + next.height).toBeLessThanOrEqual(chip.y);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});
