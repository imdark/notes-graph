import { describe, expect, test } from 'vitest';

import {
  dayPhase,
  dayWeather,
  degrees,
  forecastUrl,
  mixHex,
  parsePlaces,
  placeSearchUrl,
  resolveWeatherUnit,
  skyFor,
  weatherGlyph,
  weatherKind,
  weatherLine,
} from './weather';

const hoursOf = (date: string) =>
  Array.from(
    { length: 24 },
    (_, hour) => `${date}T${String(hour).padStart(2, '0')}:00`
  );

/** Three days around 2026-12-11, "now" at 14:15 on the middle one. */
const FORECAST = {
  current: {
    time: '2026-12-11T14:15',
    temperature_2m: 11.6,
    apparent_temperature: 9.2,
    weather_code: 61,
    wind_speed_10m: 14,
  },
  hourly: {
    time: [
      ...hoursOf('2026-12-10'),
      ...hoursOf('2026-12-11'),
      ...hoursOf('2026-12-12'),
    ],
    temperature_2m: Array.from({ length: 72 }, (_, i) => i / 2),
    apparent_temperature: Array.from({ length: 72 }, (_, i) =>
      // One hour the forecast leaves out.
      i === 25 ? null : i / 2 - 2
    ),
    weather_code: Array.from({ length: 72 }, (_, i) => (i < 48 ? 3 : 71)),
    precipitation_probability: Array.from({ length: 72 }, () => 40),
    // The sun is up from 08:00 to 15:59.
    is_day: Array.from({ length: 72 }, (_, i) =>
      i % 24 >= 8 && i % 24 < 16 ? 1 : 0
    ),
    wind_speed_10m: Array.from({ length: 72 }, () => 12),
    uv_index: Array.from({ length: 72 }, (_, i) =>
      i % 24 >= 8 && i % 24 < 16 ? 2 : 0
    ),
  },
  daily: {
    time: ['2026-12-10', '2026-12-11', '2026-12-12'],
    weather_code: [0, 63, 73],
    temperature_2m_max: [9.4, 12.5, 1.2],
    temperature_2m_min: [2.1, 6.4, -3.6],
    sunrise: ['2026-12-10T07:55', '2026-12-11T07:56', '2026-12-12T07:57'],
    sunset: ['2026-12-10T15:52', '2026-12-11T15:52', '2026-12-12T15:52'],
    precipitation_probability_max: [0, 80, 60],
  },
};

describe('what is asked of Open-Meteo', () => {
  test('a place is sent to about a kilometre, with the unit and a week each way', () => {
    const url = new URL(
      forecastUrl(
        { name: 'Home', latitude: 51.507351, longitude: -0.127758 },
        'fahrenheit'
      )
    );
    expect(url.origin).toBe('https://api.open-meteo.com');
    expect(url.searchParams.get('latitude')).toBe('51.51');
    expect(url.searchParams.get('longitude')).toBe('-0.13');
    expect(url.searchParams.get('temperature_unit')).toBe('fahrenheit');
    expect(url.searchParams.get('wind_speed_unit')).toBe('mph');
    expect(url.searchParams.get('past_days')).toBe('7');
    expect(url.searchParams.get('timezone')).toBe('auto');
    // What to wear needs each hour's feels-like, wind and UV.
    expect(url.searchParams.get('hourly')?.split(',')).toEqual(
      expect.arrayContaining([
        'apparent_temperature',
        'wind_speed_10m',
        'uv_index',
      ])
    );
    // The place's name never leaves.
    expect(url.search).not.toContain('Home');
  });

  test('a place search carries the words and the language only', () => {
    const url = new URL(placeSearchUrl('  San José ', 'es-MX'));
    expect(url.searchParams.get('name')).toBe('San José');
    expect(url.searchParams.get('language')).toBe('es');
  });

  test('found places are named so two towns of one name tell apart', () => {
    expect(
      parsePlaces({
        results: [
          {
            name: 'Springfield',
            admin1: 'Illinois',
            country: 'United States',
            latitude: 39.8,
            longitude: -89.6,
          },
          // A city state: the same word is not said three times.
          {
            name: 'Singapore',
            admin1: 'Singapore',
            country: 'Singapore',
            latitude: 1.29,
            longitude: 103.85,
          },
          { name: 'No coordinates' },
        ],
      })
    ).toEqual([
      {
        name: 'Springfield, Illinois, United States',
        latitude: 39.8,
        longitude: -89.6,
      },
      { name: 'Singapore', latitude: 1.29, longitude: 103.85 },
    ]);
    expect(parsePlaces({})).toEqual([]);
    expect(parsePlaces(null)).toEqual([]);
  });

  test('the unit follows the reader unless they chose one', () => {
    expect(resolveWeatherUnit('auto', 'en-US')).toBe('fahrenheit');
    expect(resolveWeatherUnit('auto', 'en-GB')).toBe('celsius');
    expect(resolveWeatherUnit('auto', 'de')).toBe('celsius');
    expect(resolveWeatherUnit('auto', undefined)).toBe('celsius');
    expect(resolveWeatherUnit('celsius', 'en-US')).toBe('celsius');
  });
});

describe('reading a forecast', () => {
  test('weather codes fall into the kinds the page draws', () => {
    expect([0, 1, 2, 3, 45, 48].map(weatherKind)).toEqual([
      'clear',
      'clear',
      'partly',
      'cloudy',
      'fog',
      'fog',
    ]);
    expect([51, 61, 63, 80].map(weatherKind)).toEqual(
      Array.from({ length: 4 }, () => 'rain')
    );
    expect([65, 67, 81, 82].map(weatherKind)).toEqual(
      Array.from({ length: 4 }, () => 'heavy-rain')
    );
    expect([71, 75, 77, 85, 86].map(weatherKind)).toEqual(
      Array.from({ length: 5 }, () => 'snow')
    );
    expect([95, 96, 99].map(weatherKind)).toEqual(
      Array.from({ length: 3 }, () => 'storm')
    );
    expect(weatherKind(null)).toBe('cloudy');
  });

  test('today: the weather now, the day’s range and the hours to come', () => {
    const weather = dayWeather(FORECAST, '2026-12-11');
    expect(weather).toMatchObject({
      today: true,
      // What it is doing now, not the day's summary.
      kind: 'rain',
      phase: 'day',
      high: 12.5,
      low: 6.4,
      precipitation: 80,
      now: { temperature: 11.6, feelsLike: 9.2, wind: 14 },
    });
    expect(weather?.hours.map(hour => hour.time.slice(5))).toEqual([
      '12-11T15:00',
      '12-11T16:00',
      '12-11T17:00',
      '12-11T18:00',
      '12-11T19:00',
      '12-11T20:00',
    ]);
  });

  test('each hour knows whether the sun is up', () => {
    const hours = dayWeather(FORECAST, '2026-12-11')?.hours ?? [];
    expect(hours.map(hour => hour.day)).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  test('another day: its summary, a few hours through it, in daylight', () => {
    const tomorrow = dayWeather(FORECAST, '2026-12-12');
    expect(tomorrow).toMatchObject({
      today: false,
      kind: 'snow',
      phase: 'day',
      high: 1.2,
      low: -3.6,
      now: null,
    });
    expect(tomorrow?.hours.map(hour => hour.time.slice(11))).toEqual([
      '08:00',
      '11:00',
      '14:00',
      '17:00',
      '20:00',
      '23:00',
    ]);
    expect(dayWeather(FORECAST, '2026-12-10')?.kind).toBe('clear');
  });

  test('the whole day hour by hour, past hours of today included', () => {
    const today = dayWeather(FORECAST, '2026-12-11');
    expect(today?.dayHours).toHaveLength(24);
    expect(today?.dayHours[0]).toMatchObject({
      time: '2026-12-11T00:00',
      temperature: 12,
      kind: 'cloudy',
      day: false,
      precipitation: 40,
      feelsLike: 10,
      wind: 12,
      uv: 0,
    });
    // An hour the forecast has no feels-like for says so.
    expect(today?.dayHours[1].feelsLike).toBeNull();
    expect(today?.dayHours[23].time).toBe('2026-12-11T23:00');
    // Another day: its own 24 hours, not the few shown beside it.
    const tomorrow = dayWeather(FORECAST, '2026-12-12');
    expect(tomorrow?.dayHours.map(hour => hour.time.slice(0, 10))).toEqual(
      Array.from({ length: 24 }, () => '2026-12-12')
    );
    expect(tomorrow?.dayHours[0].kind).toBe('snow');
    // The reader's today is the place's: its hours are the place's day.
    expect(
      dayWeather(FORECAST, '2026-12-10', '2026-12-10')?.dayHours[0].time
    ).toBe('2026-12-11T00:00');
  });

  test('the hour in progress is the one now falls in', () => {
    expect(dayWeather(FORECAST, '2026-12-11')?.nowHour).toBe(
      '2026-12-11T14:00'
    );
    expect(dayWeather(FORECAST, '2026-12-12')?.nowHour).toBeNull();
  });

  test('the reader’s today is the place’s today, whatever its calendar says', () => {
    // Evening of the 10th for the reader; already the 11th at the place.
    const weather = dayWeather(FORECAST, '2026-12-10', '2026-12-10');
    expect(weather).toMatchObject({
      date: '2026-12-10',
      today: true,
      now: { temperature: 11.6 },
      high: 12.5,
    });
    // And the reader's tomorrow is the place's day after its today.
    expect(dayWeather(FORECAST, '2026-12-11', '2026-12-10')).toMatchObject({
      today: false,
      kind: 'snow',
    });
    // The same calendar on both sides changes nothing.
    expect(dayWeather(FORECAST, '2026-12-11', '2026-12-11')?.today).toBe(true);
  });

  test('a day before the place’s today is past', () => {
    expect(dayWeather(FORECAST, '2026-12-10')?.past).toBe(true);
    expect(dayWeather(FORECAST, '2026-12-11')?.past).toBe(false);
    expect(dayWeather(FORECAST, '2026-12-12')?.past).toBe(false);
    // Without a "now" nothing can be told past.
    expect(
      dayWeather({ ...FORECAST, current: undefined }, '2026-12-10')?.past
    ).toBe(false);
  });

  test('a day the forecast does not reach has no weather', () => {
    expect(dayWeather(FORECAST, '2026-11-01')).toBeNull();
    expect(dayWeather({}, '2026-12-11')).toBeNull();
    expect(dayWeather(null, '2026-12-11')).toBeNull();
  });

  test('the day’s phase follows the sun, with dawn and dusk around it', () => {
    const at = (time: string) =>
      dayPhase(`2026-12-11T${time}`, '2026-12-11T07:56', '2026-12-11T15:52');
    expect(
      ['03:00', '07:30', '08:20', '12:00', '15:30', '16:20', '18:00'].map(at)
    ).toEqual(['night', 'dawn', 'dawn', 'day', 'dusk', 'dusk', 'night']);
    // No sun times: by the clock.
    expect(dayPhase('2026-12-11T12:00', null, null)).toBe('day');
    expect(dayPhase('2026-12-11T23:00', null, null)).toBe('night');
  });
});

describe('how it is shown', () => {
  test('degrees are whole, and a missing one is a dash', () => {
    expect(degrees(11.6)).toBe('12°');
    expect(degrees(-0.4)).toBe('0°');
    expect(degrees(null)).toBe('–');
  });

  test('a clear night is a moon', () => {
    expect(weatherGlyph('clear', 'night')).toBe('☾');
    expect(weatherGlyph('clear', 'day')).toBe('☀');
    expect(weatherGlyph('rain', 'night')).toBe('🌧');
  });

  test('the one line a small place has room for', () => {
    expect(weatherLine(dayWeather(FORECAST, '2026-12-11')!)).toBe(
      '🌧 12° Rain'
    );
    expect(weatherLine(dayWeather(FORECAST, '2026-12-12')!)).toBe(
      '❄ 1°/-4° Snow'
    );
  });

  test('the sky: bluer by day, dark at night, warm at the edges of the day', () => {
    expect(skyFor('clear', 'day')).toMatchObject({
      top: '#2f74cc',
      bottom: '#9ccdf2',
      clouds: 0.08,
    });
    expect(skyFor('clear', 'night').top).toBe('#070b1f');
    // The text over the sky is white, so no cloud is.
    for (const kind of ['clear', 'partly', 'cloudy', 'rain', 'snow'] as const) {
      for (const phase of ['day', 'night', 'dawn', 'dusk'] as const) {
        expect(skyFor(kind, phase).cloudColor).not.toBe('#ffffff');
      }
    }
    // A clear dusk takes the whole warm horizon; a storm lets little through.
    expect(skyFor('clear', 'dusk').bottom).toBe('#f08e5c');
    expect(skyFor('storm', 'dusk').bottom).not.toBe('#f08e5c');
    expect(skyFor('storm', 'day').clouds).toBe(1);
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
  });
});
