/**
 * The weather shown at the top of a journal page: what is asked of
 * Open-Meteo, how its answer is read for one day, and the sky drawn for it.
 * Pure, so the page, the tests and the look can each use it alone.
 */

export interface WeatherPlace {
  name: string;
  latitude: number;
  longitude: number;
}

export type WeatherUnit = 'celsius' | 'fahrenheit';
export type WeatherUnitSetting = 'auto' | WeatherUnit;

/** What the sky is doing, in the few kinds the page draws differently. */
export type WeatherKind =
  | 'clear'
  | 'partly'
  | 'cloudy'
  | 'fog'
  | 'rain'
  | 'heavy-rain'
  | 'snow'
  | 'storm';

/** Where the day is: the sky's colours follow it. */
export type DayPhase = 'day' | 'night' | 'dawn' | 'dusk';

export interface WeatherHour {
  /** Local time of the place, `YYYY-MM-DDTHH:mm`. */
  time: string;
  temperature: number;
  kind: WeatherKind;
  /** Whether the sun is up at that hour: a clear night hour is a moon. */
  day: boolean;
  /** Chance of rain or snow, 0–100; null when the forecast has none. */
  precipitation: number | null;
  /** What the air feels like with wind and damp; null when not given. */
  feelsLike: number | null;
  /** Wind at 10 m, in km/h, or mph when the unit is Fahrenheit. */
  wind: number | null;
  uv: number | null;
}

export interface DayWeather {
  date: string;
  /** True for the place's own today: `now` is then set. */
  today: boolean;
  kind: WeatherKind;
  phase: DayPhase;
  high: number | null;
  low: number | null;
  /** The day's highest chance of rain or snow, 0–100. */
  precipitation: number | null;
  now: { temperature: number; feelsLike: number | null; wind: number } | null;
  /** Today: the coming hours. Another day: a few through its daytime. */
  hours: WeatherHour[];
  /** Every hour of the day, midnight to midnight, past ones too. */
  dayHours: WeatherHour[];
  /** Today: the hour now falls in, `YYYY-MM-DDTHH:00`. Another day: null. */
  nowHour: string | null;
}

/** Days kept on each side of today; a journal further off shows no weather. */
export const WEATHER_PAST_DAYS = 7;
export const WEATHER_FORECAST_DAYS = 8;

/** A place is sent to about a kilometre, which is all a forecast needs. */
const coordinate = (value: number) => Math.round(value * 100) / 100;

export function resolveWeatherUnit(
  setting: WeatherUnitSetting,
  locale: string | undefined
): WeatherUnit {
  if (setting !== 'auto') return setting;
  // The few places that read the air in Fahrenheit.
  const region = locale?.split(/[-_]/)[1]?.toUpperCase();
  return region && ['US', 'BS', 'BZ', 'KY', 'LR', 'PW'].includes(region)
    ? 'fahrenheit'
    : 'celsius';
}

export function forecastUrl(place: WeatherPlace, unit: WeatherUnit): string {
  const params = new URLSearchParams({
    latitude: String(coordinate(place.latitude)),
    longitude: String(coordinate(place.longitude)),
    current:
      'temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m',
    hourly:
      'temperature_2m,apparent_temperature,weather_code,precipitation_probability,is_day,wind_speed_10m,uv_index',
    daily:
      'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max',
    timezone: 'auto',
    past_days: String(WEATHER_PAST_DAYS),
    forecast_days: String(WEATHER_FORECAST_DAYS),
    temperature_unit: unit,
    wind_speed_unit: unit === 'fahrenheit' ? 'mph' : 'kmh',
  });
  return `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
}

export function placeSearchUrl(query: string, language = 'en'): string {
  const params = new URLSearchParams({
    name: query.trim(),
    count: '6',
    language: language.split(/[-_]/)[0] || 'en',
    format: 'json',
  });
  return `https://geocoding-api.open-meteo.com/v1/search?${params.toString()}`;
}

/** The places a search found, named so two towns of one name tell apart. */
export function parsePlaces(body: unknown): WeatherPlace[] {
  const results = (body as { results?: unknown })?.results;
  if (!Array.isArray(results)) return [];
  return results.flatMap(result => {
    const { name, admin1, country, latitude, longitude } = (result ??
      {}) as Record<string, unknown>;
    if (
      typeof name !== 'string' ||
      typeof latitude !== 'number' ||
      typeof longitude !== 'number'
    ) {
      return [];
    }
    const label = [name, admin1, country]
      .filter((part, index, all) => part && all.indexOf(part) === index)
      .join(', ');
    return [{ name: label, latitude, longitude }];
  });
}

/** WMO weather code, as Open-Meteo gives it, to what the page draws. */
export function weatherKind(code: number | null | undefined): WeatherKind {
  if (code == null) return 'cloudy';
  if (code <= 1) return 'clear';
  if (code === 2) return 'partly';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 95) return 'storm';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code === 65 || code === 67 || code === 81 || code === 82) {
    return 'heavy-rain';
  }
  if (code >= 51 && code <= 82) return 'rain';
  return 'cloudy';
}

export const WEATHER_WORDS: Record<WeatherKind, string> = {
  clear: 'Clear',
  partly: 'Partly cloudy',
  cloudy: 'Cloudy',
  fog: 'Fog',
  rain: 'Rain',
  'heavy-rain': 'Heavy rain',
  snow: 'Snow',
  storm: 'Thunderstorm',
};

export const WEATHER_GLYPHS: Record<WeatherKind, string> = {
  clear: '☀',
  partly: '⛅',
  cloudy: '☁',
  fog: '🌫',
  rain: '🌧',
  'heavy-rain': '🌧',
  snow: '❄',
  storm: '⛈',
};

/** A clear night is a moon, not a sun. */
export const weatherGlyph = (kind: WeatherKind, phase: DayPhase) =>
  phase === 'night' && (kind === 'clear' || kind === 'partly')
    ? '☾'
    : WEATHER_GLYPHS[kind];

/** Minutes each side of sunrise and sunset that count as dawn and dusk. */
const TWILIGHT_MINUTES = 40;

const minutesOf = (time: string) => {
  const [hours, minutes] = time.slice(11, 16).split(':').map(Number);
  return hours * 60 + minutes;
};

export function dayPhase(
  now: string,
  sunrise: string | null | undefined,
  sunset: string | null | undefined
): DayPhase {
  if (!sunrise || !sunset) {
    const hour = minutesOf(now) / 60;
    return hour >= 7 && hour < 19 ? 'day' : 'night';
  }
  const at = minutesOf(now);
  const rise = minutesOf(sunrise);
  const set = minutesOf(sunset);
  if (Math.abs(at - rise) <= TWILIGHT_MINUTES) return 'dawn';
  if (Math.abs(at - set) <= TWILIGHT_MINUTES) return 'dusk';
  return at > rise && at < set ? 'day' : 'night';
}

interface ForecastBody {
  current?: {
    time?: string;
    temperature_2m?: number;
    apparent_temperature?: number;
    weather_code?: number;
    wind_speed_10m?: number;
  };
  hourly?: {
    time?: string[];
    temperature_2m?: (number | null)[];
    apparent_temperature?: (number | null)[];
    weather_code?: (number | null)[];
    precipitation_probability?: (number | null)[];
    is_day?: (number | null)[];
    wind_speed_10m?: (number | null)[];
    uv_index?: (number | null)[];
  };
  daily?: {
    time?: string[];
    weather_code?: (number | null)[];
    temperature_2m_max?: (number | null)[];
    temperature_2m_min?: (number | null)[];
    sunrise?: (string | null)[];
    sunset?: (string | null)[];
    precipitation_probability_max?: (number | null)[];
  };
}

/** Hours shown beside the day's weather. */
const HOURS_SHOWN = 6;
/** For a day that is not today: these hours of it. */
const DAY_HOURS = new Set([8, 11, 14, 17, 20, 23]);

const DAY_MS = 24 * 60 * 60 * 1000;
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;

/**
 * The place's date for a journal's date. The reader's today is the place's
 * today, whatever the calendar says there: a journal opened in the evening
 * shows the weather now in a place where it is already tomorrow morning,
 * not that place's yesterday. Other days keep their distance from today.
 */
function placeDate(date: string, readerToday: string, placeToday: string) {
  const days = dayNumber(date) - dayNumber(readerToday);
  if (!placeToday || Number.isNaN(days)) return date;
  return new Date((dayNumber(placeToday) + days) * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/**
 * One day's weather out of a forecast, or null when the forecast does not
 * reach that day (a journal from last month, or one for next month).
 * `readerToday` is the reader's own date; without it the journal's date is
 * taken as the place's.
 */
export function dayWeather(
  body: unknown,
  journalDate: string,
  readerToday?: string
): DayWeather | null {
  const { current, hourly, daily } = (body ?? {}) as ForecastBody;
  const placeNow = current?.time ?? '';
  const date = readerToday
    ? placeDate(journalDate, readerToday, placeNow.slice(0, 10))
    : journalDate;
  const index = daily?.time?.indexOf(date) ?? -1;
  if (!daily || index < 0) return null;

  const today = placeNow.slice(0, 10) === date;
  const hoursOfDay: WeatherHour[] = (hourly?.time ?? []).flatMap((time, i) => {
    const temperature = hourly?.temperature_2m?.[i];
    if (temperature == null) return [];
    return [
      {
        time,
        temperature,
        kind: weatherKind(hourly?.weather_code?.[i]),
        day: hourly?.is_day?.[i] !== 0,
        precipitation: hourly?.precipitation_probability?.[i] ?? null,
        feelsLike: hourly?.apparent_temperature?.[i] ?? null,
        wind: hourly?.wind_speed_10m?.[i] ?? null,
        uv: hourly?.uv_index?.[i] ?? null,
      },
    ];
  });
  const dayHours = hoursOfDay.filter(hour => hour.time.slice(0, 10) === date);
  const hours = today
    ? hoursOfDay
        // The hour in progress is "now" already; show what comes after it.
        .filter(hour => hour.time > placeNow)
        .slice(0, HOURS_SHOWN)
    : dayHours.filter(hour => DAY_HOURS.has(Number(hour.time.slice(11, 13))));

  const hasNow = today && current?.temperature_2m != null;
  return {
    date: journalDate,
    today,
    kind: weatherKind(
      hasNow ? current?.weather_code : daily.weather_code?.[index]
    ),
    // Another day is drawn in daylight: its page is about the day.
    phase: today
      ? dayPhase(placeNow, daily.sunrise?.[index], daily.sunset?.[index])
      : 'day',
    high: daily.temperature_2m_max?.[index] ?? null,
    low: daily.temperature_2m_min?.[index] ?? null,
    precipitation: daily.precipitation_probability_max?.[index] ?? null,
    now: hasNow
      ? {
          temperature: current?.temperature_2m as number,
          feelsLike: current?.apparent_temperature ?? null,
          wind: current?.wind_speed_10m ?? 0,
        }
      : null,
    hours,
    dayHours,
    nowHour: today ? `${placeNow.slice(0, 13)}:00` : null,
  };
}

export const degrees = (value: number | null | undefined) =>
  value == null ? '–' : `${Math.round(value)}°`;

/** `14:00` or `2 PM`, as the reader's locale tells the hour. */
export function hourLabel(time: string, locale?: string): string {
  const hour = Number(time.slice(11, 13));
  try {
    return new Intl.DateTimeFormat(locale, { hour: 'numeric' }).format(
      new Date(2000, 0, 1, hour)
    );
  } catch {
    return `${hour}:00`;
  }
}

/**
 * An hour said in a sentence: `14:00` where the clock runs to 24 (a bare
 * `14` reads as a number there), else as `hourLabel` says it, `2 PM`.
 */
export function clockLabel(time: string, locale?: string): string {
  try {
    const { hourCycle } = new Intl.DateTimeFormat(locale, {
      hour: 'numeric',
    }).resolvedOptions();
    if (hourCycle === 'h23' || hourCycle === 'h24') return time.slice(11, 16);
  } catch {
    // An unknown locale: as hourLabel says it.
  }
  return hourLabel(time, locale);
}

/** The line a small place has room for: `☀ 12° Clear`. */
export function weatherLine(weather: DayWeather): string {
  const temperature = weather.now
    ? degrees(weather.now.temperature)
    : `${degrees(weather.high)}/${degrees(weather.low)}`;
  return `${weatherGlyph(weather.kind, weather.phase)} ${temperature} ${WEATHER_WORDS[weather.kind]}`;
}

/** What to put on for the coldest hour out, warmest first to last. */
export type Garment =
  | 'heavy-coat'
  | 'winter-coat'
  | 'coat'
  | 'light-jacket'
  | 'long-sleeves'
  | 't-shirt'
  | 'shorts';

/** Taken on top of the garment, each at most once. */
export type OutfitExtra = 'hat-gloves' | 'umbrella' | 'wind' | 'sun';

/**
 * Each garment is for feels-like °C below its edge and at or above the edge
 * before it, so every temperature has one.
 */
const GARMENT_BANDS: [below: number, garment: Garment][] = [
  [0, 'heavy-coat'],
  [5, 'winter-coat'],
  [10, 'coat'],
  [15, 'light-jacket'],
  [20, 'long-sleeves'],
  [25, 't-shirt'],
  [Infinity, 'shorts'],
];

export const GARMENT_WORDS: Record<Garment, string> = {
  'heavy-coat': 'heavy coat',
  'winter-coat': 'winter coat',
  coat: 'coat',
  'light-jacket': 'light jacket',
  'long-sleeves': 'long sleeves',
  't-shirt': 'T-shirt',
  shorts: 'shorts and T-shirt',
};

export const OUTFIT_EXTRA_WORDS: Record<OutfitExtra, string> = {
  'hat-gloves': 'hat and gloves',
  umbrella: 'umbrella',
  wind: 'windproof layer',
  sun: 'sunglasses and sunscreen',
};

/** The hours a person is out and about, first and last. */
const OUT_FROM = 7;
const OUT_UNTIL = 21;
/** A day this much warmer at its warmest than at its coldest calls for layers. */
const LAYERS_SWING_C = 8;
const WET_CHANCE = 50;
const WINDY_KMH = 30;
const SUNNY_UV = 6;
const KMH_PER_MPH = 1.609344;

export interface Outfit {
  /** For the coldest hour out. */
  garment: Garment;
  /** When the day swings enough for layers: the lighter one for its warm part. */
  warm: Garment | null;
  extras: OutfitExtra[];
  /** The first and last hour the advice is for. */
  from: string;
  until: string;
  coldest: { time: string; feelsLike: number };
  warmest: { time: string; feelsLike: number };
  /** Runs of hours with a 50% or higher chance of rain or snow. */
  wet: { from: string; until: string }[];
  /** The strongest wind, and the highest UV while the sun is up. */
  wind: number | null;
  uv: number | null;
  /** `Layers: coat now, long sleeves this afternoon`, then each extra. */
  parts: string[];
  /** The parts as the band says them: `Coat · umbrella`. */
  line: string;
}

const toCelsius = (value: number, unit: WeatherUnit) =>
  unit === 'fahrenheit' ? ((value - 32) * 5) / 9 : value;

/** The garment for a feels-like temperature in the given unit. */
export function garmentFor(feelsLike: number, unit: WeatherUnit): Garment {
  const celsius = toCelsius(feelsLike, unit);
  return GARMENT_BANDS.find(([below]) => celsius < below)?.[1] ?? 'heavy-coat';
}

const hourOf = (time: string) => Number(time.slice(11, 13));

/**
 * The hours the advice is for. Today: those still to come, the one in
 * progress included, between 07:00 and 21:00; late in the evening, what is
 * left of the night. Another day: 07:00 to 21:00.
 */
function hoursOut(day: DayWeather): WeatherHour[] {
  const ahead = day.nowHour
    ? day.dayHours.filter(hour => hour.time >= (day.nowHour as string))
    : day.dayHours;
  const out = ahead.filter(
    hour => hourOf(hour.time) >= OUT_FROM && hourOf(hour.time) <= OUT_UNTIL
  );
  return out.length ? out : ahead;
}

const partOfDay = (time: string) => {
  const at = hourOf(time);
  return at < 12
    ? 'morning'
    : at < 18
      ? 'afternoon'
      : at < 22
        ? 'evening'
        : 'night';
};

/** `now`, `this afternoon`; for another day, `in the afternoon`. */
function whenSaid(time: string, day: DayWeather): string {
  if (time === day.nowHour) return 'now';
  const part = partOfDay(time);
  if (part === 'night') return day.today ? 'tonight' : 'at night';
  return day.today ? `this ${part}` : `in the ${part}`;
}

const capitalize = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

/**
 * What to wear out on a day: a garment for its coldest hour by feels-like,
 * layers when it warms or cools a lot, and what to take for rain, wind and
 * sun. Null when the forecast has no hours for the day.
 */
export function outfitFor(day: DayWeather, unit: WeatherUnit): Outfit | null {
  const hours = hoursOut(day);
  if (!hours.length) return null;

  const felt = hours.map(hour => ({
    time: hour.time,
    feelsLike: hour.feelsLike ?? hour.temperature,
  }));
  const coldest = felt.reduce((a, b) => (b.feelsLike < a.feelsLike ? b : a));
  const warmest = felt.reduce((a, b) => (b.feelsLike > a.feelsLike ? b : a));
  const garment = garmentFor(coldest.feelsLike, unit);
  // To the tenth of a degree the forecast gives, so 14.4°F is 8°C, not
  // a hair under it.
  const swing =
    Math.round(
      (toCelsius(warmest.feelsLike, unit) -
        toCelsius(coldest.feelsLike, unit)) *
        10
    ) / 10;
  const lighter = garmentFor(warmest.feelsLike, unit);
  const warm = swing >= LAYERS_SWING_C && lighter !== garment ? lighter : null;

  const wet: Outfit['wet'] = [];
  hours.forEach((hour, i) => {
    if ((hour.precipitation ?? 0) < WET_CHANCE) return;
    const run = wet[wet.length - 1];
    const previous = hours[i - 1];
    if (run && previous && run.until === previous.time) run.until = hour.time;
    else wet.push({ from: hour.time, until: hour.time });
  });
  const winds = hours.flatMap(hour => (hour.wind == null ? [] : [hour.wind]));
  const wind = winds.length ? Math.max(...winds) : null;
  const uvs = hours.flatMap(hour =>
    hour.day && hour.uv != null ? [hour.uv] : []
  );
  const uv = uvs.length ? Math.max(...uvs) : null;
  const windKmh =
    wind == null ? 0 : unit === 'fahrenheit' ? wind * KMH_PER_MPH : wind;

  const extras: OutfitExtra[] = [];
  if (garment === 'heavy-coat') extras.push('hat-gloves');
  if (wet.length) extras.push('umbrella');
  if (windKmh >= WINDY_KMH) extras.push('wind');
  if (uv != null && uv >= SUNNY_UV) extras.push('sun');

  let main = GARMENT_WORDS[garment];
  if (warm) {
    // Said in the order the day goes: a day that cools ends in the coat.
    const [first, second] =
      coldest.time < warmest.time
        ? [
            { garment, time: coldest.time },
            { garment: warm, time: warmest.time },
          ]
        : [
            { garment: warm, time: warmest.time },
            { garment, time: coldest.time },
          ];
    const later =
      partOfDay(first.time) === partOfDay(second.time)
        ? 'later'
        : whenSaid(second.time, day);
    main = `layers: ${GARMENT_WORDS[first.garment]} ${whenSaid(first.time, day)}, ${GARMENT_WORDS[second.garment]} ${later}`;
  }
  const parts = [
    capitalize(main),
    ...extras.map(extra => OUTFIT_EXTRA_WORDS[extra]),
  ];

  return {
    garment,
    warm,
    extras,
    from: hours[0].time,
    until: hours[hours.length - 1].time,
    coldest,
    warmest,
    wet,
    wind,
    uv,
    parts,
    line: parts.join(' · '),
  };
}

/** Why the outfit is what it is, a short line each, for under the advice. */
export function outfitReasons(
  outfit: Outfit,
  unit: WeatherUnit,
  locale?: string
): string[] {
  const at = (time: string) => clockLabel(time, locale);
  const { coldest, warmest } = outfit;
  // In the order the day goes.
  const [first, second] =
    coldest.time <= warmest.time ? [coldest, warmest] : [warmest, coldest];
  const reasons = [
    degrees(coldest.feelsLike) === degrees(warmest.feelsLike)
      ? `Feels like ${degrees(coldest.feelsLike)}`
      : `Feels like ${degrees(first.feelsLike)} at ${at(first.time)}, ${degrees(second.feelsLike)} at ${at(second.time)}`,
  ];
  if (outfit.wet.length) {
    const runs = outfit.wet.map(run =>
      run.from === run.until
        ? `at ${at(run.from)}`
        : `${at(run.from)} to ${at(run.until)}`
    );
    reasons.push(`Rain likely ${runs.join(', ')}`);
  }
  if (outfit.extras.includes('wind') && outfit.wind != null) {
    reasons.push(
      `Wind up to ${Math.round(outfit.wind)} ${unit === 'fahrenheit' ? 'mph' : 'km/h'}`
    );
  }
  if (outfit.extras.includes('sun') && outfit.uv != null) {
    reasons.push(`UV index up to ${Math.round(outfit.uv)}`);
  }
  return reasons;
}

export interface Sky {
  /** Top and horizon colours of the sky. */
  top: string;
  bottom: string;
  /** Cloud cover, 0–1. */
  clouds: number;
  cloudColor: string;
}

const SKIES: Record<WeatherKind, Record<'day' | 'night', [string, string]>> = {
  clear: { day: ['#2f74cc', '#9ccdf2'], night: ['#070b1f', '#1d2a4d'] },
  partly: { day: ['#3d79c2', '#a9cbe6'], night: ['#0b1129', '#283452'] },
  cloudy: { day: ['#62778b', '#aab7c4'], night: ['#161b25', '#323b49'] },
  fog: { day: ['#77838d', '#b3bbc2'], night: ['#252a31', '#4a5058'] },
  rain: { day: ['#495b6e', '#8494a5'], night: ['#10151e', '#28303c'] },
  'heavy-rain': { day: ['#374452', '#667483'], night: ['#0c1017', '#1f2630'] },
  snow: { day: ['#8196ab', '#cdd8e2'], night: ['#1e2735', '#465163'] },
  storm: { day: ['#282d3b', '#4f5769'], night: ['#0a0c13', '#1c202b'] },
};

const COVER: Record<WeatherKind, number> = {
  clear: 0.08,
  partly: 0.45,
  cloudy: 0.85,
  fog: 0.5,
  rain: 0.9,
  'heavy-rain': 1,
  snow: 0.8,
  storm: 1,
};

/** How much of the warm dawn and dusk light a kind of weather lets through. */
const GLOW: Record<WeatherKind, number> = {
  clear: 1,
  partly: 0.85,
  cloudy: 0.4,
  fog: 0.3,
  rain: 0.25,
  'heavy-rain': 0.15,
  snow: 0.35,
  storm: 0.15,
};

const channels = (hex: string) =>
  [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));

export function mixHex(from: string, to: string, amount: number): string {
  const a = channels(from);
  const b = channels(to);
  return `#${a
    .map((value, i) =>
      Math.round(value + (b[i] - value) * amount)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`;
}

export function skyFor(kind: WeatherKind, phase: DayPhase): Sky {
  const palette = SKIES[kind];
  if (phase === 'day' || phase === 'night') {
    const [top, bottom] = palette[phase];
    return {
      top,
      bottom,
      clouds: COVER[kind],
      // By day a cloud takes the sky's own tint, paler on a fair day and
      // greyer under rain: never the white the text over it is written in.
      cloudColor:
        phase === 'day'
          ? mixHex(
              palette.day[1],
              '#ffffff',
              kind === 'clear' || kind === 'partly' ? 0.6 : 0.3
            )
          : '#4b5468',
    };
  }
  // Dawn and dusk: half-way between night and day, warmed at the horizon.
  const warm = phase === 'dawn' ? '#f8b77e' : '#f08e5c';
  const high = phase === 'dawn' ? '#5a7bbe' : '#3d4e8e';
  const glow = GLOW[kind];
  return {
    top: mixHex(mixHex(palette.night[0], palette.day[0], 0.5), high, glow),
    bottom: mixHex(mixHex(palette.night[1], palette.day[1], 0.5), warm, glow),
    clouds: COVER[kind],
    cloudColor: mixHex('#8d93a6', '#ffc9a6', glow),
  };
}
