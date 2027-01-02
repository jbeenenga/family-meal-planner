import { expect, test, type Page } from '@playwright/test';

const HEUTE = '/?heute=2027-01-06';

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

// Die Tests hier bedienen die App: Planung einschalten (Standard ist der Anzeigemodus, siehe modus.spec.ts)
test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('wochenplaner:mode', 'planung')));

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

test.describe('Handy quer', () => {
  test.use({ viewport: { width: 844, height: 390 } });

  test('Timer verdecken die Navigation im Kochmodus nicht', async ({ page }) => {
    await page.goto(`${HEUTE}#/kochen/2027-01-06`);
    const timer = page.getByRole('button', { name: /Timer 6 min/ });
    const dock = page.locator('.timerdock');
    // mehrere Timer dürfen sich bei wenig Höhe nicht übereinander stapeln
    for (let n = 1; n <= 3; n++) {
      await timer.click();
      await expect(page.locator('.timerchip')).toHaveCount(n);
      for (const y of [0, 10_000]) {
        await page.evaluate((top) => scrollTo(0, top), y);
        const d = (await dock.boundingBox())!;
        for (const name of ['‹ Zurück', 'Weiter ›']) {
          const b = (await page.getByRole('button', { name }).boundingBox())!;
          expect(b.y, `${name}, ${n} Timer`).toBeGreaterThanOrEqual(0);
          expect(b.y + b.height, `${name}, ${n} Timer`).toBeLessThanOrEqual(d.y);
        }
      }
    }
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });
});
