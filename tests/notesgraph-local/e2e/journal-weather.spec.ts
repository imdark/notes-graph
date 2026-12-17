// Banked from a verify-notes-graph drive (PERSONAL-513, 2026-12-15): London's
// weather on today's journal, its what-to-wear row, and the day it opens with
// the reasons on top. The drive asked Open-Meteo; here a fixed forecast and a
// fixed clock stand in, so the outfit comes out the same every run.
import { test } from '@notesgraph-test/kit/playwright';
import {
  confirmCreateJournal,
  openHomePage,
} from '@notesgraph-test/kit/utils/load-page';
import { waitForEditorLoad } from '@notesgraph-test/kit/utils/page-logic';
import { expect, type Page } from '@playwright/test';

const DAY = '2026-12-15';
const NOW = `${DAY}T10:00`;

// en-US reads °F. A cool, wet afternoon: feels 44–48°F (7–9°C, a coat, no
// layers) and rain likely from 4 PM.
const hours = Array.from({ length: 24 }, (_, h) => h);
const forecast = {
  current: {
    time: NOW,
    temperature_2m: 50,
    apparent_temperature: 46,
    weather_code: 61,
    is_day: 1,
    wind_speed_10m: 5,
  },
  hourly: {
    time: hours.map(h => `${DAY}T${String(h).padStart(2, '0')}:00`),
    temperature_2m: hours.map(() => 50),
    apparent_temperature: hours.map(h => (h === 13 ? 48 : h === 20 ? 44 : 46)),
    weather_code: hours.map(h => (h >= 16 ? 61 : 3)),
    precipitation_probability: hours.map(h => (h >= 16 && h <= 21 ? 80 : 10)),
    is_day: hours.map(h => (h >= 8 && h < 16 ? 1 : 0)),
    wind_speed_10m: hours.map(() => 5),
    uv_index: hours.map(() => 1),
  },
  daily: {
    time: [DAY],
    weather_code: [61],
    temperature_2m_max: [52],
    temperature_2m_min: [44],
    sunrise: [`${DAY}T08:00`],
    sunset: [`${DAY}T16:00`],
    precipitation_probability_max: [80],
  },
};

test.use({ timezoneId: 'Europe/London' });

async function turnOnWeather(page: Page) {
  await page.evaluate(() => {
    localStorage.setItem(
      'global-state:editor-setting',
      JSON.stringify({
        journalWeather: 'true',
        journalWeatherPlace: JSON.stringify({
          name: 'London',
          latitude: 51.51,
          longitude: -0.13,
        }),
      })
    );
  });
  await page.reload();
}

test('today’s journal says what to wear, and why on tap', async ({ page }) => {
  await page.clock.setFixedTime(new Date(`${NOW}:00Z`));
  await page.route('https://api.open-meteo.com/**', route =>
    route.fulfill({ json: forecast })
  );

  await openHomePage(page);
  await waitForEditorLoad(page);
  await turnOnWeather(page);
  await page.getByTestId('slider-bar-journals-button').click();
  await confirmCreateJournal(page);
  await waitForEditorLoad(page);

  const band = page.getByTestId('journal-weather');
  await expect(band.getByTestId('journal-weather-place')).toContainText(
    'London'
  );
  const wear = band.getByTestId('journal-weather-wear');
  await expect(wear).toHaveText('Coat · umbrella');

  await wear.click();
  const day = page.getByTestId('journal-weather-day');
  await expect(day).toBeVisible();
  // What to wear comes first, above the hours.
  const why = day.locator(':scope > :first-child');
  await expect(why).toHaveAttribute('data-testid', 'journal-weather-wear-why');
  await expect(why).toContainText('Coat · umbrella');
  await expect(why.locator('li')).toHaveText([
    'Hours counted: 10 AM to 9 PM',
    'Feels like 48° at 1 PM, 44° at 8 PM',
    'Rain chance 50% or more: 4 PM to 9 PM',
  ]);
  await expect(day.locator('[data-now]')).toContainText('Now');
});
