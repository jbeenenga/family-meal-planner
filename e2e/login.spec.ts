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

test('Nur-Lesen-Passwort: ansehen ja, ändern nein', async ({ page }) => {
  await page.goto('/?heute=2027-01-06');
  await page.getByLabel('Passwort').fill('e2e-ansehen');
  await page.getByRole('button', { name: 'Anmelden' }).click();
  await expect(page.getByText('Quesadillas').first()).toBeVisible();

  await page.getByRole('button', { name: 'Menü' }).click();
  await expect(page.getByRole('link', { name: /Überblick/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Planen|Import/ })).toHaveCount(0);

  await page.goto('/?heute=2027-01-06#/rezept/2027-01-06');
  await expect(page.getByRole('heading', { name: 'Zutaten' })).toBeVisible();
  await expect(page.getByTestId('feedback')).toHaveCount(0);

  await page.goto('/?heute=2027-01-06#/einstellungen');
  await expect(page.getByRole('group', { name: 'Darstellung' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Diashow' })).toHaveCount(0);
});
