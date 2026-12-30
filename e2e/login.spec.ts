import { expect, test } from '@playwright/test';

test('Anmeldung: Passwortseite, falsches und richtiges Passwort, bleibt angemeldet, Abmelden', async ({ page }) => {
  await page.goto('/?heute=2027-01-06');
  await expect(page.getByRole('heading', { name: /Wochenplaner/ })).toBeVisible();
  await expect(page.getByLabel('Passwort')).toBeVisible();
  // Ohne Anmeldung kein Plan sichtbar
  await expect(page.getByText('Quesadillas')).toHaveCount(0);

  await page.getByLabel('Passwort').fill('falsch');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(page.getByRole('alert')).toContainText('stimmt nicht');

  await page.getByLabel('Passwort').fill('e2e-passwort');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(page.getByText('Quesadillas').first()).toBeVisible();

  // Nach dem Neuladen weiter angemeldet (Cookie)
  await page.reload();
  await expect(page.getByText('Quesadillas').first()).toBeVisible();

  // Abmelden über das Menü
  await page.getByRole('button', { name: 'Menü' }).click();
  await page.getByRole('button', { name: /Abmelden/ }).click();
  await expect(page.getByLabel('Passwort')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Passwort')).toBeVisible();
});
