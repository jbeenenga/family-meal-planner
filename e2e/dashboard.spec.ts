import { expect, test } from '@playwright/test';

// Mittwoch, 6. Januar 2027: Quesadillas
const HEUTE = '/?heute=2027-01-06';

// Die Tests hier bedienen die App: Planung einschalten (Standard ist der Anzeigemodus, siehe modus.spec.ts)
test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('wochenplaner:mode', 'planung')));

test('Startansicht: heutiges Gericht groß, Woche daneben oder darunter', async ({ page }, info) => {
  await page.goto(HEUTE);
  const hero = page.getByTestId('hero');
  await expect(hero.getByRole('heading', { level: 1 })).toHaveText('Quesadillas mit Paprika, Bohnen und Mais');
  await expect(page.locator('.day--today')).toContainText('Quesadillas');
  await expect(page.locator('.days .day')).toHaveCount(7);
  await expect(page.getByText('Vegetarisch').first()).toBeVisible();
  // Wochenliste neben (quer) bzw. unter (hoch) dem Gericht
  const h = await hero.boundingBox();
  const w = await page.locator('.week').boundingBox();
  if (info.project.name === 'ipad-quer') expect(w!.x).toBeGreaterThan(h!.x + h!.width - 5);
  else expect(w!.y).toBeGreaterThan(h!.y + h!.height - 5);
  await page.screenshot({ path: `test-results/start-${info.project.name}.png`, fullPage: true });
});

test('Bedienflächen sind mindestens 48 px groß', async ({ page }) => {
  await page.goto(HEUTE);
  await expect(page.getByTestId('hero')).toBeVisible();
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('a[href], button, input, textarea')]
      .filter((el) => el.offsetParent !== null)
      .map((el) => ({ el: el.outerHTML.slice(0, 60), r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.height < 47.5 || r.width < 47.5)
      .map(({ el, r }) => `${el} ${Math.round(r.width)}x${Math.round(r.height)}`),
  );
  expect(small).toEqual([]);
});

test('Rezeptansicht: Zutaten und Schritte abhakbar, Varianten abgesetzt', async ({ page }, info) => {
  await page.goto(`${HEUTE}#/rezept/2027-01-06`);
  await expect(page.getByRole('heading', { name: 'Zutaten' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Zubereitung' })).toBeVisible();
  await expect(page.getByLabel('Varianten für Kinder und Erwachsene')).toContainText('Limette');
  const box = page.getByRole('checkbox').first();
  await box.check();
  await expect(box).toBeChecked();
  await page.reload();
  await expect(page.getByRole('checkbox').first()).toBeChecked(); // bleibt gespeichert
  await page.screenshot({ path: `test-results/rezept-${info.project.name}.png`, fullPage: true });
});

test('Kochmodus: Schritte, Timer', async ({ page }, info) => {
  await page.goto(`${HEUTE}#/kochen/2027-01-06`);
  await expect(page.getByText('Schritt 1 von 6')).toBeVisible();
  await page.getByRole('button', { name: /Timer 6 min/ }).click();
  await expect(page.locator('.timerchip')).toContainText('05:');
  await page.getByRole('button', { name: 'Weiter ›' }).click();
  await expect(page.getByText('Schritt 2 von 6')).toBeVisible();
  await page.screenshot({ path: `test-results/kochen-${info.project.name}.png` });
});

test('Einkaufsliste nach Abteilungen, getrennt nach Haus', async ({ page }) => {
  await page.goto(`${HEUTE}#/einkauf`);
  await expect(page.getByRole('heading', { name: 'Obst und Gemüse' })).toBeVisible();
  await page.getByRole('tab', { name: /Vermutlich im Haus/ }).click();
  await expect(page.getByText('Salz')).toBeVisible();
});

test('leerer Zustand: kein Plan für die Woche', async ({ page }, info) => {
  await page.goto('/?heute=2030-05-15');
  await expect(page.getByTestId('empty-week')).toContainText('noch keinen Plan');
  await page.screenshot({ path: `test-results/leer-${info.project.name}.png` });
});

test('Tag ohne Gericht', async ({ page }) => {
  await page.goto('/?heute=2027-01-04');
  await page.goto('/?heute=2027-01-04#/woche/2027-01-04');
  await expect(page.locator('.day')).toHaveCount(7);
});

test('Mitternacht: Ansicht wechselt ohne Neuladen', async ({ page }) => {
  await page.clock.install({ time: new Date('2027-01-05T22:59:50Z') }); // 23:59:50 Berlin, Dienstag
  await page.goto('/');
  await expect(page.locator('.day--today')).toContainText('Hackbällchen');
  await page.clock.runFor(30_000);
  await expect(page.locator('.day--today')).toContainText('Quesadillas');
  await expect(page.getByTestId('hero').getByRole('heading', { level: 1 })).toHaveText('Quesadillas mit Paprika, Bohnen und Mais');
});

test('Import-Rückfallseite: Prüfen, dann Speichern; ungültiger Plan nennt den Feldpfad', async ({ page }) => {
  await page.goto('/#/import');
  await page.getByLabel('Import-Token').fill('e2e-token');
  await page.getByLabel('Plan als JSON').fill('{ "schemaVersion": 1, "weekStart": "2027-01-05", "meals": [{ "date": "2027-01-05", "mealType": "lunch", "recipe": { "tandoorRecipeId": 1 } }] }');
  await page.getByRole('button', { name: 'Prüfen' }).click();
  await expect(page.getByRole('alert')).toContainText('/weekStart');
  await expect(page.getByRole('button', { name: 'Speichern' })).toBeDisabled();
});

test('Bring!: Vorschau, Abwahl, schon vorhandene Artikel, doppeltes Senden', async ({ page }, info) => {
  // Fake-HA und Datenbank sind zwischen den Projekten geteilt: Senden ist nur einmal möglich
  test.skip(info.project.name !== 'ipad-quer', 'Zustand wird vom Lauf im Querformat verbraucht');
  await page.goto('/?heute=2027-01-06#/einkauf');
  await page.getByRole('button', { name: 'An Bring! senden' }).click();
  const box = page.locator('.bring__box');
  await expect(box).toContainText('steht schon auf der Liste');
  const milch = box.getByRole('checkbox', { name: /Milch/ });
  await expect(milch).toBeDisabled();
  await box.getByRole('checkbox', { name: /Butter/ }).uncheck();
  await page.screenshot({ path: `test-results/bring-${info.project.name}.png`, fullPage: true });
  const send = box.getByRole('button', { name: /senden$/ });
  await send.click();
  await expect(box.getByRole('status')).toContainText('gesendet');
  await expect(box.getByRole('status')).not.toContainText('Probelauf');
  // Gesendetes ist gesperrt und markiert; nur das Abgewählte (Butter) bleibt wählbar
  await expect(box.getByRole('checkbox', { name: /Eier/ })).toBeDisabled();
  await expect(box.getByRole('checkbox', { name: /Butter/ })).toBeEnabled();
  await expect(box.getByRole('button', { name: /^1 Artikel senden/ })).toBeEnabled();
  await expect(box.locator('.bring__tag', { hasText: 'schon gesendet' }).first()).toBeVisible();
});

test('Bewertung per Tap, Notiz, Auswertung', async ({ page }) => {
  await page.request.put('/api/plans/2027-01-04/meals/2027-01-06/state', { data: { rating: null, note: null, status: null } });
  await page.goto('/?heute=2027-01-06#/rezept/2027-01-06');
  const fb = page.getByTestId('feedback');
  await fb.getByRole('button', { name: /Gern wieder/ }).click();
  await expect(fb.getByRole('button', { name: /Gern wieder/ })).toHaveAttribute('aria-pressed', 'true');
  await fb.getByLabel(/Notiz/).fill('Kinder waren begeistert');
  await fb.getByLabel(/Notiz/).blur();
  await expect(fb.getByRole('status')).toHaveText('Gespeichert.');
  await page.reload();
  await expect(page.getByTestId('feedback').getByLabel(/Notiz/)).toHaveValue('Kinder waren begeistert');
  await page.goto('/?heute=2027-01-06#/auswertung');
  await expect(page.getByTestId('overview')).toContainText('Quesadillas');
  await expect(page.getByTestId('overview')).toContainText('Beliebt');
});

test('Diashow: startet nach Inaktivität, Tippen beendet sie, Zeitplan sperrt sie', async ({ page }) => {
  const set = (data: object) => page.request.put('/api/slideshow', { data });
  await set({ enabled: true, idleSeconds: 3, secondsPerImage: 3, days: [1, 2, 3, 4, 5, 6, 7], from: '00:00', to: '00:00' });
  try {
    await page.goto('/?heute=2027-01-06');
    await expect(page.getByTestId('hero')).toBeVisible();
    const show = page.getByTestId('slideshow');
    await expect(show).toBeVisible({ timeout: 10_000 });
    await expect(show.locator('.slideshow__img')).toHaveAttribute('src', /\/api\/slideshow\/asset\//);
    await page.mouse.click(10, 10);
    await expect(show).toBeHidden();
    // an keinem Tag erlaubt: bleibt aus
    await set({ days: [] });
    await page.reload();
    await page.waitForTimeout(5000);
    await expect(page.getByTestId('slideshow')).toHaveCount(0);
    // Einstellungsseite
    await page.goto('/#/einstellungen');
    await expect(page.getByTestId('settings')).toContainText('Diashow');
    await expect(page.getByRole('button', { name: 'Mo' })).toHaveAttribute('aria-pressed', 'false');
  } finally {
    await set({ enabled: false });
  }
});

test('Diashow: Album in den Einstellungen wählen, die Show zeigt dessen Bilder', async ({ page }) => {
  await page.request.put('/api/slideshow', { data: { enabled: false, idleSeconds: 3, days: [1, 2, 3, 4, 5, 6, 7], from: '00:00', to: '00:00' } });
  try {
    await page.goto('/?heute=2027-01-06#/einstellungen');
    const source = page.getByLabel('Bilder aus');
    await source.selectOption({ label: 'Album: Familienfotos (1)' });
    await expect(page.getByTestId('settings')).toContainText('Gespeichert.');
    await page.reload();
    await expect(source.locator('option:checked')).toHaveText('Album: Familienfotos (1)');
    await page.request.put('/api/slideshow', { data: { enabled: true } });
    await page.goto('/?heute=2027-01-06');
    await expect(page.getByTestId('slideshow').locator('.slideshow__img')).toHaveAttribute('src', /44444444-/, { timeout: 10_000 });
  } finally {
    await page.request.put('/api/slideshow', { data: { enabled: false, albumId: '' } });
  }
});

test('Diashow: Hochkantbild wird ganz angezeigt (verkleinert, nicht beschnitten)', async ({ page }, info) => {
  await page.request.put('/api/slideshow', { data: { enabled: true, idleSeconds: 3, secondsPerImage: 30, days: [1, 2, 3, 4, 5, 6, 7], from: '00:00', to: '00:00' } });
  try {
    await page.goto('/?heute=2027-01-06');
    const img = page.getByTestId('slideshow').locator('.slideshow__img');
    await expect(img).toBeVisible({ timeout: 10_000 });
    await expect(async () => expect(await img.evaluate((el: HTMLImageElement) => el.complete && el.naturalHeight)).toBe(1200)).toPass();
    const fit = await img.evaluate((el: HTMLImageElement) => {
      const box = el.getBoundingClientRect();
      const scale = Math.min(box.width / el.naturalWidth, box.height / el.naturalHeight);
      return { shownW: el.naturalWidth * scale, shownH: el.naturalHeight * scale, fit: getComputedStyle(el).objectFit, vw: innerWidth, vh: innerHeight, boxH: box.height };
    });
    expect(fit.fit).toBe('contain');
    expect(fit.boxH).toBeLessThanOrEqual(fit.vh + 1);
    expect(fit.shownH).toBeLessThanOrEqual(fit.vh + 1);
    expect(fit.shownW).toBeLessThanOrEqual(fit.vw + 1);
    await page.screenshot({ path: `test-results/diashow-hochkant-${info.project.name}.png` });
  } finally {
    await page.request.put('/api/slideshow', { data: { enabled: false } });
  }
});

test('Planen: Vorschlag, Tauschen mit Grund, Übernehmen, Vorlieben', async ({ page }, info) => {
  await page.goto('/?heute=2027-01-06#/planen');
  await expect(page.getByTestId('planner')).toContainText('11. bis 17. Januar');
  // Wochenende bleibt aus, Mittwoch ausschalten
  await page.getByRole('checkbox', { name: /Mittwoch/ }).uncheck();
  await page.getByLabel(/Wünsche/).fill('Dienstag etwas Schnelles');
  await page.getByLabel('Kochzeit am Montag').selectOption('20');
  await page.screenshot({ path: `test-results/planen-auswahl-${info.project.name}.png`, fullPage: true });
  await page.getByRole('button', { name: 'Plan vorschlagen' }).click();
  const prop = page.getByTestId('proposal');
  await expect(prop).toBeVisible();
  const cards = prop.getByTestId('plan-card');
  await expect(cards).toHaveCount(4);
  await expect(cards.first()).toContainText('Neu');
  await cards.first().getByRole('button', { name: 'Rezept ansehen' }).click();
  await expect(cards.first()).toContainText('Möhren schneiden');
  const before = await cards.first().locator('.plan-card__name').textContent();
  await cards.first().getByRole('button', { name: /tauschen/ }).click();
  await cards.first().getByLabel(/Was passt nicht/).fill('zu langweilig');
  await cards.first().getByLabel(/Vorliebe merken/).check();
  await cards.first().getByRole('button', { name: 'Anderes Gericht vorschlagen' }).click();
  await expect(cards.first().locator('.plan-card__name')).not.toHaveText(before!);
  await expect(cards).toHaveCount(4);
  await page.screenshot({ path: `test-results/planen-${info.project.name}.png`, fullPage: true });
  await prop.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(page).toHaveURL(/#\/woche\/2027-01-11/);
  await expect(page.locator('.days .day').first()).toContainText('Testgericht');
  // Vorliebe ist in den Einstellungen sichtbar und löschbar
  await page.goto('/#/einstellungen');
  const prefs = page.getByTestId('preferences');
  await expect(prefs).toContainText('zu langweilig');
  await prefs.getByRole('button', { name: /löschen/ }).first().click();
  await expect(prefs).not.toContainText('zu langweilig');
});

test('Überblick: Essen und Termine je Person, Namen in den Einstellungen', async ({ page }, info) => {
  await page.goto('/?heute=2027-01-06#/einstellungen');
  const cs = page.getByTestId('calendar-settings');
  for (const n of ['Jonas', 'Mia']) {
    if ((await cs.getByText(n, { exact: true }).count()) === 0) {
      await cs.getByLabel(/Name hinzufügen/).fill(n);
      await cs.getByRole('button', { name: 'Hinzufügen' }).click();
      await expect(cs).toContainText(n);
    }
  }
  await cs.getByRole('button', { name: 'Kalender jetzt abrufen' }).click();
  await expect(cs.getByRole('status')).toHaveText('Kalender aktualisiert.');
  await page.goto('/?heute=2027-01-06#/uebersicht');
  const wo = page.getByTestId('week-overview');
  await expect(wo.locator('tbody')).toContainText('Jonas');
  const col = async () => (await wo.locator('td.wo__today').allInnerTexts()).join(' | ');
  const today = { text: col };
  await expect.poll(today.text).toContain('Quesadillas');
  await expect.poll(today.text).toContain('Zahnarzt');
  await expect.poll(today.text).toContain('10:00');
  await expect.poll(today.text).toContain('🦷');
  await expect.poll(today.text).toContain('Ausflug');
  await expect.poll(today.text).toContain('ganztägig');
  await expect.poll(today.text).not.toContain('Jonas:');
  // Termin ohne Namen: Spalte „Familie“
  await expect(wo.locator('tbody tr').last()).toContainText('Müllabfuhr');
  await expect(wo.locator('tbody')).toContainText('Familie');
  // Abfuhrtermin der Müllabfuhr steht bei der Familie
  await expect(wo.locator('tbody')).toContainText('Bioabfall');
  // Geburtstage oben beim Wochentag, mit Alter
  await expect(wo.locator('thead th.wo__today')).toContainText('Klaus (28 Jahre)');
  await expect(wo.locator('thead')).toContainText('† Klara (117 Jahre)');
  // Todestag (7.1.) nur mit Kerze und Name
  await expect(wo.locator('thead th').nth(3)).toContainText('🕯 Klara');
  await expect(wo.locator('thead th').nth(3)).not.toContainText('Jahre');
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: `test-results/ueberblick-${info.project.name}.png` });
});

test('Burger-Menü: öffnet, navigiert, schließt', async ({ page }) => {
  await page.goto('/?heute=2027-01-06');
  const burger = page.getByRole('button', { name: 'Menü' });
  await expect(page.getByRole('navigation', { name: 'Hauptnavigation' })).toHaveCount(0);
  await burger.click();
  const nav = page.getByRole('navigation', { name: 'Hauptnavigation' });
  await expect(nav.getByRole('link')).toHaveCount(7);
  await expect(nav.getByRole('link', { name: /Woche/ })).toHaveAttribute('aria-current', 'page');
  await nav.getByRole('link', { name: /Überblick/ }).click();
  await expect(page.getByTestId('week-overview')).toBeVisible();
  await expect(nav).toHaveCount(0);
  await expect(nav).toHaveCount(0);
  await expect(page.locator('.topbar')).toHaveCount(0);
  await burger.click();
  await page.keyboard.press('Escape');
  await expect(nav).toHaveCount(0);
});

test('Einkauf: andere Woche per Pfeil und Link aus der Wochenansicht', async ({ page }) => {
  await page.goto(`${HEUTE}#/einkauf`);
  await expect(page.getByRole('heading', { name: /Einkauf/ })).toContainText('4. bis 10. Januar');
  await page.getByRole('link', { name: 'Nächste Woche' }).click();
  await expect(page).toHaveURL(/#\/einkauf\/2027-01-11$/);
  await expect(page.getByRole('link', { name: 'Zur aktuellen Woche' })).toBeVisible();
  await page.getByRole('link', { name: 'Zur aktuellen Woche' }).click();
  await page.goto(`${HEUTE}#/woche`);
  await page.getByRole('link', { name: /Einkaufsliste dieser Woche/ }).click();
  await expect(page).toHaveURL(/#\/einkauf\/2027-01-04$/);
});

test('Überblick: ganze Woche ohne Scrollen, Menüknopf in der Eckzelle', async ({ page }) => {
  await page.goto(`${HEUTE}#/uebersicht`);
  const wo = page.getByTestId('week-overview');
  await expect(wo.locator('thead th')).toHaveCount(7);
  await expect(wo.locator('tbody')).toContainText('Quesadillas');
  await expect(wo.getByRole('heading', { level: 1 })).toHaveText('4. bis 10. Januar');
  const size = await page.evaluate(() => ({ w: document.documentElement.scrollWidth - innerWidth, h: document.documentElement.scrollHeight - innerHeight }));
  expect(size.w).toBeLessThanOrEqual(0);
  expect(size.h).toBeLessThanOrEqual(0);
  // Zeilen gleich hoch und bis unten gestreckt
  const rows = await wo.locator('tbody tr').evaluateAll((trs) => trs.map((tr) => tr.getBoundingClientRect().height));
  expect(Math.max(...rows) - Math.min(...rows)).toBeLessThanOrEqual(2);
  const table = (await wo.locator('table').boundingBox())!;
  expect(table.y + table.height).toBeGreaterThan(page.viewportSize()!.height - 80);
  const burger = (await page.getByRole('button', { name: 'Menü' }).boundingBox())!;
  const corner = (await wo.locator('.wo__corner').boundingBox())!;
  expect(burger.x + burger.width).toBeLessThanOrEqual(corner.x + corner.width);
  expect(burger.y + burger.height).toBeLessThanOrEqual(corner.y + corner.height);
  for (const name of ['Menü', 'Vorherige Woche', 'Nächste Woche']) {
    const box = (await page.getByRole(name === 'Menü' ? 'button' : 'link', { name }).boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(48);
  }
});

test('Überblick: Wochenwechsel per Knopf und Wischen', async ({ page }) => {
  await page.goto(`${HEUTE}#/uebersicht`);
  await expect(page.getByTestId('week-overview')).toBeVisible();
  await page.getByRole('link', { name: 'Nächste Woche' }).click();
  await expect(page).toHaveURL(/#\/uebersicht\/2027-01-11$/);
  await page.getByRole('link', { name: 'Vorherige Woche' }).click();
  await expect(page).toHaveURL(/#\/uebersicht\/2027-01-04$/);

  // Simulierte Touch-Geste (WebKit erlaubt keine selbst erzeugten Touch-Objekte)
  const swipe = (dx: number, dy: number) =>
    page.getByTestId('week-overview').locator('tbody td').nth(3).evaluate(
      (el, d) => {
        const fire = (type: string, x: number, y: number) => {
          const ev = new Event(type, { bubbles: true });
          const touches = [{ clientX: x, clientY: y }];
          Object.defineProperties(ev, { touches: { value: type === 'touchend' ? [] : touches }, changedTouches: { value: touches } });
          el.dispatchEvent(ev);
        };
        fire('touchstart', 500, 400);
        fire('touchend', 500 + d.dx, 400 + d.dy);
      },
      { dx, dy },
    );
  const range = page.getByTestId('week-overview').getByRole('heading', { level: 1 });
  await swipe(-200, 20);
  await expect(page).toHaveURL(/#\/uebersicht\/2027-01-11$/);
  await expect(range).toHaveText('11. bis 17. Januar');
  await swipe(200, -20);
  await expect(page).toHaveURL(/#\/uebersicht\/2027-01-04$/);
  // zu kurz oder überwiegend senkrecht: nichts passiert
  await swipe(-40, 0);
  await swipe(-120, 200);
  await page.waitForTimeout(200);
  await expect(page).toHaveURL(/#\/uebersicht\/2027-01-04$/);
});

test('Darstellung in den Einstellungen bleibt nach dem Neuladen erhalten', async ({ page }) => {
  await page.goto('/#/einstellungen');
  const group = page.getByRole('group', { name: 'Darstellung' });
  await group.getByRole('button', { name: /Dunkel/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(group.getByRole('button', { name: /Dunkel/ })).toHaveAttribute('aria-pressed', 'true');
  await group.getByRole('button', { name: /Automatisch/ }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme');
});

test('Content-Security-Policy: keine Ansicht wird blockiert', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { csp: string[] };
    w.csp = [];
    document.addEventListener('securitypolicyviolation', (e) => w.csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await page.goto(HEUTE);
  await expect(page.getByTestId('hero')).toBeVisible();
  for (const r of ['uebersicht', 'planen', 'einkauf', 'auswertung', 'einstellungen', 'import', 'rezept/2027-01-06', 'kochen/2027-01-06']) {
    await page.evaluate((hash) => (location.hash = hash), `#/${r}`);
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => (window as unknown as { csp: string[] }).csp), r).toEqual([]);
  }
});

test('Kochmodus: langer Schritt passt mit Knöpfen ohne Scrollen auf das Tablet (#51)', async ({ page }) => {
  await page.goto(`${HEUTE}#/kochen/2027-01-06`);
  const text = page.locator('.cook__text');
  await expect(text).toBeVisible();
  await text.evaluate((el) => (el.textContent = 'Zwiebeln und Paprika fein würfeln und im heißen Öl sechs Minuten braten, dabei öfter umrühren. '.repeat(4)));
  expect(await text.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeLessThanOrEqual(42);
  expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(0);
});
