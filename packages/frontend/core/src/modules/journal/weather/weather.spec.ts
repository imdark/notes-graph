import { describe, expect, test } from 'vitest';

import {
  dayPhase,
  type DayWeather,
  dayWeather,
  degrees,
  forecastUrl,
  type Garment,
  garmentFor,
  mixHex,
  outfitFor,
  outfitReasons,
  parsePlaces,
  placeSearchUrl,
  resolveWeatherUnit,
  skyFor,
  weatherGlyph,
  type WeatherHour,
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
    weather_code: Array.from({ length: 72 }, (_, i) => (i < 48 ? 3 : 71)),
    apparent_temperature: Array.from({ length: 72 }, (_, i) => i / 2 - 3),
    precipitation_probability: Array.from({ length: 72 }, () => 40),
    // The sun is up from 08:00 to 15:59.
    is_day: Array.from({ length: 72 }, (_, i) =>
      i % 24 >= 8 && i % 24 < 16 ? 1 : 0
    ),
    wind_speed_10m: Array.from({ length: 72 }, () => 12),
    uv_index: Array.from({ length: 72 }, (_, i) => (i % 24 === 12 ? 2 : 0)),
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
    // Each hour's feels-like, wind and UV, for what to wear.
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
      feelsLike: 9,
      wind: 12,
      uv: 0,
    });
    expect(today?.dayHours[12].uv).toBe(2);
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

const at = (hour: number) => String(hour).padStart(2, '0');

/**
 * A day of 24 hours, mild, dry, still and overcast unless `fill` says
 * otherwise for an hour. With `now` (an hour), it is today.
 */
const dayOf = (
  fill: (hour: number) => Partial<WeatherHour> = () => ({}),
  now?: number
): DayWeather => ({
  date: '2026-12-14',
  today: now != null,
  kind: 'cloudy',
  phase: 'day',
  high: null,
  low: null,
  precipitation: null,
  now: null,
  hours: [],
  dayHours: Array.from({ length: 24 }, (_, hour) => ({
    time: `2026-12-14T${at(hour)}:00`,
    temperature: 12,
    kind: 'cloudy',
    day: hour >= 7 && hour < 17,
    precipitation: 0,
    feelsLike: 12,
    wind: 5,
    uv: 0,
    ...fill(hour),
  })),
  nowHour: now == null ? null : `2026-12-14T${at(now)}:00`,
});

/** A day that feels the same all through. */
const feeling = (feelsLike: number) => dayOf(() => ({ feelsLike }));

describe('what to wear', () => {
  test('a garment for each band of feels-like °C, the edge in the warmer band', () => {
    const bands: [number, Garment][] = [
      [-20, 'heavy-coat'],
      [-0.1, 'heavy-coat'],
      [0, 'winter-coat'],
      [4.9, 'winter-coat'],
      [5, 'coat'],
      [9.9, 'coat'],
      [10, 'light-jacket'],
      [14.9, 'light-jacket'],
      [15, 'long-sleeves'],
      [19.9, 'long-sleeves'],
      [20, 't-shirt'],
      [24.9, 't-shirt'],
      [25, 'shorts'],
      [40, 'shorts'],
    ];
    expect(bands.map(([celsius]) => garmentFor(celsius, 'celsius'))).toEqual(
      bands.map(([, garment]) => garment)
    );
  });

  test('no temperature falls between two bands', () => {
    const order: Garment[] = [
      'heavy-coat',
      'winter-coat',
      'coat',
      'light-jacket',
      'long-sleeves',
      't-shirt',
      'shorts',
    ];
    let warmest = 0;
    for (let tenths = -400; tenths <= 450; tenths++) {
      const rank = order.indexOf(garmentFor(tenths / 10, 'celsius'));
      expect(rank).toBeGreaterThanOrEqual(warmest);
      warmest = rank;
    }
    expect(warmest).toBe(order.length - 1);
  });

  test('in Fahrenheit the same bands, converted', () => {
    const bands: [number, Garment][] = [
      [31.9, 'heavy-coat'],
      [32, 'winter-coat'],
      [40.9, 'winter-coat'],
      [41, 'coat'],
      [50, 'light-jacket'],
      [59, 'long-sleeves'],
      [68, 't-shirt'],
      [76.9, 't-shirt'],
      [77, 'shorts'],
    ];
    expect(
      bands.map(([fahrenheit]) => garmentFor(fahrenheit, 'fahrenheit'))
    ).toEqual(bands.map(([, garment]) => garment));
    expect(outfitFor(feeling(45), 'fahrenheit')?.line).toBe('Coat');
  });

  test('dressed for the coldest hour out, by feels-like', () => {
    // 12° in the air, but the wind makes the morning feel like 3°.
    const outfit = outfitFor(
      dayOf(hour => ({ feelsLike: hour === 8 ? 3 : 8 })),
      'celsius'
    );
    expect(outfit).toMatchObject({
      garment: 'winter-coat',
      coldest: { time: '2026-12-14T08:00', feelsLike: 3 },
      warmest: { feelsLike: 8 },
      from: '2026-12-14T07:00',
      until: '2026-12-14T21:00',
    });
    // Without a feels-like, the temperature.
    expect(
      outfitFor(
        dayOf(() => ({ feelsLike: null, temperature: 22 })),
        'celsius'
      )?.garment
    ).toBe('t-shirt');
  });

  test('another day: 07:00 to 21:00, the night before and after left out', () => {
    const outfit = outfitFor(
      dayOf(hour => ({ feelsLike: hour < 7 || hour > 21 ? -5 : 16 })),
      'celsius'
    );
    expect(outfit?.garment).toBe('long-sleeves');
    expect(outfit?.line).toBe('Long sleeves');
  });

  test('today: the hours still to come, the one in progress included', () => {
    // A cold morning already gone; 14:00 is the hour now falls in.
    const day = dayOf(hour => ({ feelsLike: hour < 14 ? 2 : 11 }), 14);
    expect(outfitFor(day, 'celsius')).toMatchObject({
      garment: 'light-jacket',
      from: '2026-12-14T14:00',
      until: '2026-12-14T21:00',
    });
    expect(
      outfitFor(
        dayOf(hour => ({ feelsLike: hour === 14 ? 2 : 11 }), 14),
        'celsius'
      )?.garment
    ).toBe('winter-coat');
    // Before 07:00 the day out has not started: it is from 07:00.
    expect(outfitFor(dayOf(undefined, 5), 'celsius')?.from).toBe(
      '2026-12-14T07:00'
    );
  });

  test('late in the evening: what is left of the night', () => {
    const outfit = outfitFor(
      dayOf(hour => ({ feelsLike: hour >= 22 ? 4 : 12 }), 22),
      'celsius'
    );
    expect(outfit).toMatchObject({
      garment: 'winter-coat',
      from: '2026-12-14T22:00',
      until: '2026-12-14T23:00',
    });
  });

  test('a swing of 8° or more is layers, said in the order the day goes', () => {
    const warming = outfitFor(
      dayOf(hour => ({ feelsLike: hour <= 11 ? 6 : 14 })),
      'celsius'
    );
    expect(warming).toMatchObject({ garment: 'coat', warm: 'light-jacket' });
    expect(warming?.line).toBe(
      'Layers: coat in the morning, light jacket in the afternoon'
    );
    // Today, from the hour in progress.
    expect(
      outfitFor(
        dayOf(hour => ({ feelsLike: hour <= 11 ? 6 : 16 }), 8),
        'celsius'
      )?.line
    ).toBe('Layers: coat now, long sleeves this afternoon');
    // A day that cools ends in the coat.
    expect(
      outfitFor(
        dayOf(hour => ({ feelsLike: hour >= 19 ? 6 : 16 }), 12),
        'celsius'
      )?.line
    ).toBe('Layers: long sleeves now, coat this evening');
    // Both in one part of the day: the second is later.
    expect(
      outfitFor(
        dayOf(hour => ({ feelsLike: hour <= 8 ? 6 : 16 }), 7),
        'celsius'
      )?.line
    ).toBe('Layers: coat now, long sleeves later');
  });

  test('a swing under 8°, or within one band, is one garment', () => {
    const under = outfitFor(
      dayOf(hour => ({ feelsLike: hour <= 9 ? 6 : 13.9 })),
      'celsius'
    );
    expect(under).toMatchObject({ garment: 'coat', warm: null });
    expect(under?.line).toBe('Coat');
    // -15° to -5° is a heavy coat all day: there is nothing lighter to say.
    expect(
      outfitFor(
        dayOf(hour => ({ feelsLike: hour <= 9 ? -15 : -5 })),
        'celsius'
      )?.warm
    ).toBeNull();
    // In Fahrenheit the swing is 14.4°F.
    const fahrenheit = (warm: number) =>
      outfitFor(
        dayOf(hour => ({ feelsLike: hour <= 9 ? 43 : warm })),
        'fahrenheit'
      )?.warm;
    expect(fahrenheit(57.4)).toBe('light-jacket');
    expect(fahrenheit(57.3)).toBeNull();
  });

  test('an umbrella when any hour out is 50% likely to be wet', () => {
    const rain = (chance: number) =>
      outfitFor(
        dayOf(hour => ({ precipitation: hour === 15 ? chance : 10 })),
        'celsius'
      );
    expect(rain(50)?.extras).toEqual(['umbrella']);
    expect(rain(50)?.line).toBe('Light jacket · umbrella');
    expect(rain(49)?.extras).toEqual([]);
    // Wet at night only: no umbrella for the day out.
    expect(
      outfitFor(
        dayOf(hour => ({ precipitation: hour === 23 ? 90 : 0 })),
        'celsius'
      )?.extras
    ).toEqual([]);
    // Many wet hours, one umbrella; the runs of them kept for the reasons.
    const wet = outfitFor(
      dayOf(hour => ({
        precipitation: [9, 10, 11, 17].includes(hour) ? 80 : 0,
      })),
      'celsius'
    );
    expect(wet?.extras).toEqual(['umbrella']);
    expect(wet?.wet).toEqual([
      { from: '2026-12-14T09:00', until: '2026-12-14T11:00' },
      { from: '2026-12-14T17:00', until: '2026-12-14T17:00' },
    ]);
  });

  test('a windproof layer at 30 km/h or 19 mph', () => {
    const blowing = (wind: number, unit: 'celsius' | 'fahrenheit') =>
      outfitFor(
        dayOf(hour => ({
          feelsLike: unit === 'fahrenheit' ? 54 : 12,
          wind: hour === 12 ? wind : 5,
        })),
        unit
      )?.extras;
    expect(blowing(30, 'celsius')).toEqual(['wind']);
    expect(blowing(29.9, 'celsius')).toEqual([]);
    expect(blowing(19, 'fahrenheit')).toEqual(['wind']);
    expect(blowing(18.6, 'fahrenheit')).toEqual([]);
  });

  test('sunglasses and sunscreen at UV 6 while the sun is up', () => {
    const sunny = (uv: number, day = true) =>
      outfitFor(
        dayOf(hour => (hour === 13 ? { uv, day } : {})),
        'celsius'
      )?.extras;
    expect(sunny(6)).toEqual(['sun']);
    expect(sunny(5.9)).toEqual([]);
    expect(sunny(8, false)).toEqual([]);
  });

  test('under 0°, a hat and gloves too; each add-on said once, in order', () => {
    const outfit = outfitFor(
      dayOf(hour => ({
        feelsLike: -4,
        precipitation: hour > 12 ? 70 : 0,
        wind: 40,
        uv: 7,
      })),
      'celsius'
    );
    expect(outfit?.extras).toEqual(['hat-gloves', 'umbrella', 'wind', 'sun']);
    expect(outfit?.line).toBe(
      'Heavy coat · hat and gloves · umbrella · windproof layer · sunglasses and sunscreen'
    );
  });

  test('why: the feels-like range, the wet hours, the wind and the sun', () => {
    const outfit = outfitFor(
      dayOf(hour => ({
        feelsLike: hour <= 9 ? 4.4 : 13,
        precipitation: hour >= 15 && hour <= 17 ? 60 : 0,
        wind: hour === 16 ? 34.4 : 10,
      })),
      'celsius'
    );
    // Newer ICU puts a narrow no-break space before AM and PM.
    const said = (reasons: string[]) =>
      reasons.map(reason => reason.replace(/\s/g, ' '));
    expect(said(outfitReasons(outfit!, 'celsius', 'en-US'))).toEqual([
      'Feels like 4° at 7 AM, 13° at 10 AM',
      'Rain likely 3 PM to 5 PM',
      'Wind up to 34 km/h',
    ]);
    // A 24-hour clock says the hour whole: `07:00`, not a bare `07`.
    expect(outfitReasons(outfit!, 'celsius', 'en-GB').slice(0, 2)).toEqual([
      'Feels like 4° at 07:00, 13° at 10:00',
      'Rain likely 15:00 to 17:00',
    ]);
    // A day that cools: the warm hour is said first, as it comes first.
    const cooling = outfitFor(
      dayOf(hour => ({ feelsLike: hour >= 18 ? 5 : 15 })),
      'celsius'
    );
    expect(outfitReasons(cooling!, 'celsius', 'en-GB')).toEqual([
      'Feels like 15° at 07:00, 5° at 18:00',
    ]);
    expect(
      outfitReasons(outfitFor(feeling(80), 'fahrenheit')!, 'fahrenheit')
    ).toEqual(['Feels like 80°']);
  });

  test('read straight from a forecast', () => {
    // Today from 14:15: feels-like 16° at 14:00 up to 19.5° at 21:00.
    const today = dayWeather(FORECAST, '2026-12-11');
    expect(outfitFor(today!, 'celsius')).toMatchObject({
      garment: 'long-sleeves',
      warm: null,
      from: '2026-12-11T14:00',
      until: '2026-12-11T21:00',
      wind: 12,
    });
    expect(outfitFor({ ...today!, dayHours: [] }, 'celsius')).toBeNull();
  });
});
