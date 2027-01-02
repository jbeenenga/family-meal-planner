import { expect, test } from '@playwright/test';

const HEUTE = '/?heute=2027-01-06';

test('Anzeigemodus ist Standard, Planung wird in den Einstellungen eingeschaltet', async ({ page }) => {
  const mark = page.getByRole('img', { name: 'Planung aktiv' });

  await page.goto(`${HEUTE}#/rezept/2027-01-06`);
  await expect(page.getByRole('heading', { name: 'Zutaten' })).toBeVisible();
  await expect(page.getByTestId('planning')).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Bewertung' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Ändern/ })).toHaveCount(0);
  await expect(mark).toHaveCount(0);

  await page.getByRole('button', { name: 'Menü' }).click();
  const menu = page.getByRole('navigation', { name: 'Hauptnavigation' });
  await expect(menu.getByRole('link', { name: 'Einkauf' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Planen' })).toHaveCount(0);
  await expect(menu.getByRole('link', { name: 'Import' })).toHaveCount(0);

  await page.goto(`${HEUTE}#/planen`);
  await expect(page.getByRole('heading', { name: 'Anzeigemodus' })).toBeVisible();

  await page.goto(`${HEUTE}#/einstellungen`);
  await expect(page.getByRole('heading', { name: 'Diashow' })).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Planung aktiv' }).check();
  await expect(page.getByRole('heading', { name: 'Diashow' })).toBeVisible();
  await expect(mark).toBeVisible();

  // bleibt nach dem Neuladen an
  await page.goto(`${HEUTE}#/rezept/2027-01-06`);
  await page.reload();
  await expect(page.getByTestId('planning')).toBeVisible();
  await expect(mark).toBeVisible();

  await page.goto(`${HEUTE}#/einstellungen`);
  await page.getByRole('checkbox', { name: 'Planung aktiv' }).uncheck();
  await expect(mark).toHaveCount(0);
});
