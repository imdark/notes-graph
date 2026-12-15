import { describe, expect, test } from 'vitest';

import {
  dayPhase,
  type DayWeather,
  dayWeather,
  degrees,
  forecastUrl,
  mixHex,
  outfitFor,
  outfitLine,
  outfitReasons,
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

type ByHour<T> = (hour: number) => T;

/**
 * A day of 24 hours, each feeling like `feels(hour)`. Calm, dry and dull
 * unless told otherwise; the sun is up from 08:00 to 16:59.
 */
const outDay = (
  feels: ByHour<number | null>,
  {
    nowHour = null,
    past = false,
    temperature = hour => feels(hour) ?? 0,
    precipitation = () => 0,
    wind = () => 5,
    uv = () => 0,
    day = hour => hour >= 8 && hour < 17,
  }: {
    nowHour?: string | null;
    past?: boolean;
    temperature?: ByHour<number>;
    precipitation?: ByHour<number | null>;
    wind?: ByHour<number | null>;
    uv?: ByHour<number | null>;
    day?: ByHour<boolean>;
  } = {}
): DayWeather => ({
  date: '2026-12-12',
  today: !!nowHour,
  past,
  kind: 'cloudy',
  phase: 'day',
  high: null,
  low: null,
  precipitation: null,
  now: null,
  hours: [],
  nowHour,
  dayHours: Array.from({ length: 24 }, (_, hour) => ({
    time: `2026-12-12T${String(hour).padStart(2, '0')}:00`,
    temperature: temperature(hour),
    kind: 'cloudy' as const,
    day: day(hour),
    precipitation: precipitation(hour),
    feelsLike: feels(hour),
    wind: wind(hour),
    uv: uv(hour),
  })),
});

const garmentAt = (value: number, unit: 'celsius' | 'fahrenheit' = 'celsius') =>
  outfitFor(
    outDay(() => value),
    unit
  )?.garment;

describe('what to wear', () => {
  test('one garment for each band of feels-like', () => {
    expect([-8, 2, 7, 12, 17, 22, 28].map(value => garmentAt(value))).toEqual([
      'heavy-coat',
      'winter-coat',
      'coat',
      'light-jacket',
      'long-sleeves',
      't-shirt',
      'shorts',
    ]);
  });

  test('each band starts at its edge, and nothing falls between two', () => {
    expect(
      [-0.1, 0, 4.99, 5, 9.99, 10, 14.99, 15, 19.99, 20, 24.99, 25].map(value =>
        garmentAt(value)
      )
    ).toEqual([
      'heavy-coat',
      'winter-coat',
      'winter-coat',
      'coat',
      'coat',
      'light-jacket',
      'light-jacket',
      'long-sleeves',
      'long-sleeves',
      't-shirt',
      't-shirt',
      'shorts',
    ]);
  });

  test('in Fahrenheit the same bands, converted', () => {
    expect(
      [31, 32, 40, 41, 49, 50, 58, 59, 67, 68, 76, 77].map(value =>
        garmentAt(value, 'fahrenheit')
      )
    ).toEqual([
      'heavy-coat',
      'winter-coat',
      'winter-coat',
      'coat',
      'coat',
      'light-jacket',
      'light-jacket',
      'long-sleeves',
      'long-sleeves',
      't-shirt',
      't-shirt',
      'shorts',
    ]);
  });

  test('feels-like decides; the air temperature stands in when it is missing', () => {
    // 12° in the air but 8° in the wind: a coat, not a light jacket.
    expect(
      outfitFor(
        outDay(() => 8, { temperature: () => 12 }),
        'celsius'
      )?.garment
    ).toBe('coat');
    expect(
      outfitFor(
        outDay(() => null, { temperature: () => 12 }),
        'celsius'
      )?.garment
    ).toBe('light-jacket');
  });

  test('dressed for 7 AM to 9 PM, and today for the hours still to come', () => {
    // Freezing before 7 and after 9, mild between: nobody is out then.
    const other = outfitFor(
      outDay(hour => (hour < 7 || hour > 21 ? -5 : 12)),
      'celsius'
    );
    expect(other).toMatchObject({
      garment: 'light-jacket',
      from: '2026-12-12T07:00',
      to: '2026-12-12T21:00',
    });
    // Both ends of the window count.
    expect(garmentAt(12)).toBe('light-jacket');
    expect(
      outfitFor(
        outDay(hour => (hour === 7 ? 2 : 12)),
        'celsius'
      )?.garment
    ).toBe('winter-coat');
    expect(
      outfitFor(
        outDay(hour => (hour === 21 ? 2 : 12)),
        'celsius'
      )?.garment
    ).toBe('winter-coat');
    // Today at 2 PM the cold morning is over; the hour in progress counts.
    const today = outfitFor(
      outDay(hour => (hour < 14 ? 2 : 12), { nowHour: '2026-12-12T14:00' }),
      'celsius'
    );
    expect(today).toMatchObject({
      garment: 'light-jacket',
      from: '2026-12-12T14:00',
      to: '2026-12-12T21:00',
    });
    // After 9 PM someone going out still dresses: for the hours left tonight.
    const tonight = outfitFor(
      outDay(hour => (hour >= 22 ? 3 : 12), { nowHour: '2026-12-12T22:00' }),
      'celsius'
    );
    expect(tonight).toMatchObject({
      garment: 'winter-coat',
      lighter: null,
      from: '2026-12-12T22:00',
      to: '2026-12-12T23:00',
    });
    expect(
      outfitFor(
        outDay(() => 12, { nowHour: '2026-12-12T23:00' }),
        'celsius'
      )
    ).toMatchObject({
      garment: 'light-jacket',
      from: '2026-12-12T23:00',
      to: '2026-12-12T23:00',
    });
    // Another day is not dressed for by its night: only today runs late.
    expect(
      outfitFor(
        outDay(hour => (hour > 21 ? -5 : 12)),
        'celsius'
      )?.to
    ).toBe('2026-12-12T21:00');
    // A past day has nothing to dress for.
    expect(
      outfitFor(
        outDay(() => 12, { past: true }),
        'celsius'
      )
    ).toBeNull();
    expect(
      outfitFor({ ...outDay(() => 12), dayHours: [] }, 'celsius')
    ).toBeNull();
  });

  test('a swing of 8°C or more is layers, the lighter garment for the warm part', () => {
    const swing = (warm: number, unit: 'celsius' | 'fahrenheit' = 'celsius') =>
      outfitFor(
        outDay(hour => (hour === 14 ? warm : unit === 'celsius' ? 6 : 43)),
        unit
      );
    expect(swing(16)).toMatchObject({
      garment: 'coat',
      lighter: 'long-sleeves',
      coldest: { time: '2026-12-12T07:00', feelsLike: 6 },
      warmest: { time: '2026-12-12T14:00', feelsLike: 16 },
    });
    expect(swing(14)?.lighter).toBe('light-jacket');
    expect(swing(13.9)).toMatchObject({ garment: 'coat', lighter: null });
    // Fahrenheit swings are measured in °C: 14°F is 7.8°C, 15°F is 8.3°C.
    expect(swing(57, 'fahrenheit')).toMatchObject({
      garment: 'coat',
      lighter: null,
    });
    expect(swing(58, 'fahrenheit')?.lighter).toBe('light-jacket');
    // A swing inside one open-ended band has nothing lighter to name.
    expect(
      outfitFor(
        outDay(hour => (hour === 14 ? -3 : -12)),
        'celsius'
      )
    ).toMatchObject({ garment: 'heavy-coat', lighter: null });
  });

  test('an umbrella when an hour out has a 50% chance of rain, said once', () => {
    const wet = outfitFor(
      outDay(() => 12, {
        precipitation: hour => (hour === 15 || hour === 16 ? 50 : 49),
      }),
      'celsius'
    );
    expect(wet?.extras).toEqual(['umbrella']);
    expect(wet?.wetHours).toEqual(['2026-12-12T15:00', '2026-12-12T16:00']);
    expect(
      outfitFor(
        outDay(() => 12, { precipitation: () => 49 }),
        'celsius'
      )?.extras
    ).toEqual([]);
    // Rain at 11 PM falls after the hours out.
    expect(
      outfitFor(
        outDay(() => 12, { precipitation: hour => (hour === 23 ? 90 : null) }),
        'celsius'
      )?.extras
    ).toEqual([]);
  });

  test('a wind layer at 30 km/h when nothing is worn over the top', () => {
    const windy = (
      feels: number,
      speed: number,
      unit: 'celsius' | 'fahrenheit' = 'celsius'
    ) =>
      outfitFor(
        outDay(() => feels, { wind: hour => (hour === 12 ? speed : 5) }),
        unit
      )?.extras;
    expect(windy(17, 30)).toEqual(['wind']);
    expect(windy(17, 29)).toEqual([]);
    // A coat keeps the wind out already.
    expect(windy(7, 45)).toEqual([]);
    // In mph: 19 mph is 30.6 km/h, 18 mph 29 km/h.
    expect(windy(63, 19, 'fahrenheit')).toEqual(['wind']);
    expect(windy(63, 18, 'fahrenheit')).toEqual([]);
  });

  test('sunglasses and sunscreen at UV 6, by day only', () => {
    const sunny = (uv: number, day = true) =>
      outfitFor(
        outDay(() => 22, {
          uv: hour => (hour === 13 ? uv : 2),
          day: hour => (hour === 13 ? day : hour >= 8 && hour < 17),
        }),
        'celsius'
      );
    expect(sunny(6)?.extras).toEqual(['sun']);
    expect(sunny(5.9)?.extras).toEqual([]);
    expect(sunny(7, false)?.extras).toEqual([]);
    expect(sunny(7)?.uv).toBe(7);
  });

  test('the line: the garment, layers and by when, then what to take', () => {
    const line = (
      day: DayWeather,
      unit: 'celsius' | 'fahrenheit' = 'celsius'
    ) => outfitLine(outfitFor(day, unit)!, 'en-US');
    expect(line(outDay(() => 7))).toBe('Coat');
    // Cold at 7 AM, warm by 2 PM.
    expect(line(outDay(hour => (hour === 14 ? 16 : 6)))).toBe(
      'Layers: coat, long sleeves by 2 PM'
    );
    // Today from 2 PM: warm now, cold by 8 PM.
    expect(
      line(
        outDay(hour => (hour === 14 ? 18 : hour === 20 ? 6 : 12), {
          nowHour: '2026-12-12T14:00',
        })
      )
    ).toBe('Layers: long sleeves, coat by 8 PM');
    expect(
      line(outDay(() => -6, { precipitation: hour => (hour === 9 ? 70 : 0) }))
    ).toBe('Heavy coat · hat and gloves · umbrella');
    expect(line(outDay(() => 28, { uv: hour => (hour === 12 ? 8 : 3) }))).toBe(
      'Shorts and T-shirt · sunglasses, sunscreen'
    );
    expect(line(outDay(() => 17, { wind: () => 32 }))).toBe(
      'Long sleeves · wind layer'
    );
  });

  test('the reasons: the hours counted, feels-like, the swing, rain, wind and sun', () => {
    const layered = outfitFor(
      outDay(hour => (hour === 14 ? 16 : 6), {
        precipitation: hour => ([15, 16, 17, 20].includes(hour) ? 60 : 10),
      }),
      'celsius'
    )!;
    expect(outfitReasons(layered, 'celsius', 'en-US')).toEqual([
      'Hours counted: 7 AM to 9 PM',
      'Feels like 6° at 7 AM, 16° at 2 PM',
      'A 10° swing, so layers',
      'Rain chance 50% or more: 3 PM to 5 PM, 8 PM',
    ]);
    const breezy = outfitFor(
      outDay(() => 70, {
        nowHour: '2026-12-12T21:00',
        wind: () => 21.4,
        uv: () => 0,
      }),
      'fahrenheit'
    )!;
    expect(outfitReasons(breezy, 'fahrenheit', 'en-US')).toEqual([
      'Hours counted: 9 PM',
      'Feels like 70°',
      'Wind up to 21 mph',
    ]);
    const sunny = outfitFor(
      outDay(() => 22, { uv: hour => (hour === 12 ? 7.2 : 3) }),
      'celsius'
    )!;
    expect(outfitReasons(sunny, 'celsius', 'en-US')).toContain('UV up to 7');
  });

  test('read from a forecast: today’s hours to come, nothing for a past day', () => {
    // Now is 14:15 on the 11th, feeling 17° then and 20.5° by 9 PM.
    expect(
      outfitFor(dayWeather(FORECAST, '2026-12-11')!, 'celsius')
    ).toMatchObject({
      garment: 'long-sleeves',
      lighter: null,
      extras: [],
      from: '2026-12-11T14:00',
      to: '2026-12-11T21:00',
      coldest: { feelsLike: 17 },
    });
    expect(
      outfitFor(dayWeather(FORECAST, '2026-12-10')!, 'celsius')
    ).toBeNull();
  });
});
