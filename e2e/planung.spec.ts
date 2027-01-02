import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// Eigene Woche (ab 18.01.2027), damit die anderen Tests ihren Plan unverändert vorfinden
const HEUTE = '/?heute=2027-01-06';
const DAY = '2027-01-18';

// Die Tests hier bedienen die App: Planung einschalten (Standard ist der Anzeigemodus, siehe modus.spec.ts)
test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('wochenplaner:mode', 'planung')));

test.beforeEach(async ({ request }) => {
  const plan = JSON.parse(readFileSync(new URL('../beispielplan.json', import.meta.url), 'utf8')) as { weekStart: string; notes?: unknown; meals: { date: string }[] };
  plan.weekStart = DAY;
  delete plan.notes;
  plan.meals.forEach((m) => (m.date = m.date.replace(/\d\d$/, (d) => String(Number(d) + 14).padStart(2, '0'))));
  const r = await request.post('/api/plans', { data: plan, headers: { authorization: 'Bearer e2e-token' } });
  expect(r.ok()).toBe(true);
});

test('Personen ändern passt die Anzeige an', async ({ page }) => {
  await page.goto(`${HEUTE}#/rezept/${DAY}`);
  const planning = page.getByTestId('planning');
  await planning.getByRole('button', { name: /Personen ändern/ }).click();
  await planning.getByRole('button', { name: 'Erwachsene mehr' }).click();
  await planning.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(planning.locator('p[role=status]')).toHaveText('Gespeichert.');
  await expect(page.locator('.recipe__head')).toContainText('3 Erwachsene');
});

test('Gericht löschen fragt nach und macht den Tag frei', async ({ page }) => {
  await page.goto(`${HEUTE}#/rezept/${DAY}`);
  const planning = page.getByTestId('planning');
  await planning.getByRole('button', { name: /Gericht löschen/ }).click();
  await planning.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(planning.getByRole('button', { name: 'Ja, löschen' })).toHaveCount(0);
  await planning.getByRole('button', { name: /Gericht löschen/ }).click();
  await planning.getByRole('button', { name: 'Ja, löschen' }).click();
  await expect(page).toHaveURL(new RegExp(`#/woche/${DAY}`));
  await expect(page.locator('.day').first()).toContainText('Nichts geplant');
});

test('Tag tauschen: zwei Gerichte wechseln die Plätze', async ({ page }) => {
  await page.goto(`${HEUTE}#/rezept/${DAY}`);
  const first = await page.locator('.recipe__title').innerText();
  await page.getByTestId('planning').getByRole('button', { name: /Tag tauschen/ }).click();
  await page.getByRole('group', { name: 'Zieltag' }).getByRole('button', { name: /Dienstag, 19/ }).click();
  await expect(page).toHaveURL(/#\/rezept\/2027-01-19$/);
  await expect(page.locator('.recipe__title')).toHaveText(first);
});
