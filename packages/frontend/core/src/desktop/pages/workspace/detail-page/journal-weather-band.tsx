import { Popover, Switch } from '@notesgraph/component';
import { EditorSettingService } from '@notesgraph/core/modules/editor-setting';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import {
  type DayWeather,
  dayWeather,
  degrees,
  hourLabel,
  type Outfit,
  outfitFor,
  outfitLine,
  outfitReasons,
  resolveWeatherUnit,
  searchPlaces,
  skyFor,
  SkyScene,
  useForecast,
  WEATHER_WORDS,
  weatherGlyph,
  type WeatherPlace,
  type WeatherUnit,
  type WeatherUnitSetting,
} from '@notesgraph/core/modules/journal';
import { useLiveData, useService } from '@notesgraph/infra';
import { assignInlineVars } from '@vanilla-extract/dynamic';
import { useEffect, useMemo, useRef, useState } from 'react';

import { OutfitIcons } from './journal-outfit-icons';
import * as styles from './journal-weather-band.css';

/**
 * The weather of a journal's day, as a sky across the top of the page that
 * fades into it. Today's page shows now and the coming hours; another day's
 * shows that day. A journal further off than the forecast reaches has none.
 *
 * Its settings (the place, the unit, motion, hiding it) open from the place
 * name on the band itself.
 */

const UNITS: { value: WeatherUnitSetting; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'celsius', label: '°C' },
  { value: 'fahrenheit', label: '°F' },
];

const WeatherSettings = ({ place }: { place: WeatherPlace | null }) => {
  const editorSetting = useService(EditorSettingService).editorSetting;
  const unit = useLiveData(
    editorSetting.settings$.selector(s => s.journalWeatherUnit)
  );
  const motion = useLiveData(
    editorSetting.settings$.selector(s => s.journalWeatherMotion)
  );
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<WeatherPlace[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (query.trim().length < 2) {
      setFound(null);
      setFailed(false);
      return;
    }
    let live = true;
    // Wait for a pause in the typing before asking.
    const timer = setTimeout(() => {
      searchPlaces(query, navigator.language)
        .then(places => {
          if (!live) return;
          setFound(places);
          setFailed(false);
        })
        .catch(() => {
          if (live) setFailed(true);
        });
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);

  return (
    <div className={styles.panel} data-testid="journal-weather-settings">
      <label className={styles.panelLabel} htmlFor="journal-weather-place">
        Place{place ? `: ${place.name}` : ''}
      </label>
      <input
        id="journal-weather-place"
        className={styles.search}
        value={query}
        onChange={event => setQuery(event.target.value)}
        placeholder="Search for a town or city"
        autoComplete="off"
        data-testid="journal-weather-search"
      />
      {failed ? (
        <span className={styles.panelNote}>
          The place search could not be reached.
        </span>
      ) : found?.length === 0 ? (
        <span className={styles.panelNote}>No place by that name.</span>
      ) : found ? (
        <div className={styles.results}>
          {found.map(item => (
            <button
              key={`${item.latitude},${item.longitude}`}
              className={styles.result}
              onClick={() => {
                editorSetting.set('journalWeatherPlace', item);
                setQuery('');
              }}
              data-testid="journal-weather-result"
            >
              {item.name}
            </button>
          ))}
        </div>
      ) : null}
      <div className={styles.panelRow}>
        <span>Temperature</span>
        <span className={styles.units} role="radiogroup" aria-label="Unit">
          {UNITS.map(option => (
            <button
              key={option.value}
              className={styles.unit}
              role="radio"
              aria-checked={unit === option.value}
              data-active={unit === option.value || undefined}
              onClick={() =>
                editorSetting.set('journalWeatherUnit', option.value)
              }
            >
              {option.label}
            </button>
          ))}
        </span>
      </div>
      <div className={styles.panelRow}>
        <span>Moving sky</span>
        <Switch
          checked={motion}
          onChange={checked =>
            editorSetting.set('journalWeatherMotion', checked)
          }
        />
      </div>
      <button
        className={styles.hide}
        onClick={() => editorSetting.set('journalWeather', false)}
        data-testid="journal-weather-hide"
      >
        Hide the weather
      </button>
      <span className={styles.panelNote}>
        Weather from Open-Meteo. Only the place is sent to it. Turn it back on
        under Settings, Appearance.
      </span>
    </div>
  );
};

/** `Fri, Dec 12` for a journal's `YYYY-MM-DD`, as the reader's locale says it. */
const dayLabel = (date: string) => {
  const [year, month, day] = date.split('-').map(Number);
  try {
    return new Intl.DateTimeFormat(navigator.language, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }).format(new Date(year, month - 1, day));
  } catch {
    return date;
  }
};

/** What to wear, and why: the hours counted, how they feel, rain, wind, sun. */
const OutfitWhy = ({ outfit, unit }: { outfit: Outfit; unit: WeatherUnit }) => (
  <div className={styles.wearPanel} data-testid="journal-weather-wear-why">
    <span className={styles.panelLabel}>What to wear</span>
    <span className={styles.wearAdvice}>
      {outfitLine(outfit, navigator.language)}
    </span>
    <ul className={styles.wearReasons}>
      {outfitReasons(outfit, unit, navigator.language).map(reason => (
        <li key={reason}>{reason}</li>
      ))}
    </ul>
  </div>
);

/**
 * The whole day, hour by hour, opened from the weather on the band. Today's
 * hours gone by are dimmed, and the list opens at the hour now falls in.
 * What to wear, when there is advice, comes first.
 */
const DayHours = ({
  weather,
  outfit,
  unit,
}: {
  weather: DayWeather;
  outfit: Outfit | null;
  unit: WeatherUnit;
}) => {
  const list = useRef<HTMLOListElement>(null);
  const nowRow = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const box = list.current;
    const row = nowRow.current;
    // The list scrolls itself only: the page under the popover stays put.
    if (box && row) {
      box.scrollTop = row.offsetTop - (box.clientHeight - row.offsetHeight) / 2;
    }
  }, []);

  return (
    <div className={styles.dayPanel} data-testid="journal-weather-day">
      {outfit ? <OutfitWhy outfit={outfit} unit={unit} /> : null}
      <span className={styles.panelLabel}>
        {weather.today ? 'Today' : dayLabel(weather.date)}, hour by hour
      </span>
      {weather.dayHours.length ? (
        <ol ref={list} className={styles.dayList}>
          {weather.dayHours.map(hour => {
            const isNow = hour.time === weather.nowHour;
            const past = !!weather.nowHour && hour.time < weather.nowHour;
            return (
              <li
                key={hour.time}
                ref={isNow ? nowRow : undefined}
                className={styles.dayRow}
                data-now={isNow || undefined}
                data-past={past || undefined}
                data-testid="journal-weather-day-hour"
              >
                <span className={styles.dayTime}>
                  {isNow ? 'Now' : hourLabel(hour.time, navigator.language)}
                </span>
                <span className={styles.dayGlyph} aria-hidden="true">
                  {weatherGlyph(hour.kind, hour.day ? 'day' : 'night')}
                </span>
                <span className={styles.dayWords}>
                  {WEATHER_WORDS[hour.kind]}
                </span>
                <span className={styles.dayWet}>
                  {hour.precipitation ? `${hour.precipitation}%` : ''}
                </span>
                <span className={styles.dayTemp}>
                  {degrees(hour.temperature)}
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <span className={styles.panelNote}>
          The forecast has no hours for this day.
        </span>
      )}
    </div>
  );
};

/** The sky's moving parts, drawn while the band is on screen. */
const Sky = ({
  kind,
  phase,
  motion,
}: {
  kind: Parameters<typeof skyFor>[0];
  phase: Parameters<typeof skyFor>[1];
  motion: boolean;
}) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<SkyScene | null>(null);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const made = new SkyScene(el);
    scene.current = made;
    const fit = () => made.resize(el.clientWidth, el.clientHeight);
    fit();
    const resized =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    resized?.observe(el);
    // Nothing is drawn for a band scrolled away or a tab left behind.
    let onScreen = true;
    const run = () =>
      onScreen && !document.hidden ? made.start() : made.stop();
    const seen =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(entries => {
            onScreen = entries.some(entry => entry.isIntersecting);
            run();
          });
    seen?.observe(el);
    document.addEventListener('visibilitychange', run);
    return () => {
      document.removeEventListener('visibilitychange', run);
      seen?.disconnect();
      resized?.disconnect();
      made.stop();
      scene.current = null;
    };
  }, []);

  useEffect(() => {
    const still =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scene.current?.set(kind, phase, motion && !still);
  }, [kind, phase, motion]);

  return <canvas ref={canvas} className={styles.canvas} aria-hidden="true" />;
};

/** The reader's own date, `YYYY-MM-DD`. */
const localToday = () => {
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
};

export const JournalWeatherBand = ({ date }: { date: string }) => {
  const flag = useLiveData(
    useService(FeatureFlagService).flags.enable_journal_weather.$
  );
  const editorSetting = useService(EditorSettingService).editorSetting;
  const on = useLiveData(
    editorSetting.settings$.selector(s => s.journalWeather)
  );
  const place = useLiveData(
    editorSetting.settings$.selector(s => s.journalWeatherPlace)
  );
  const unitSetting = useLiveData(
    editorSetting.settings$.selector(s => s.journalWeatherUnit)
  );
  const motion = useLiveData(
    editorSetting.settings$.selector(s => s.journalWeatherMotion)
  );
  const shown = !!flag && !!on;
  const unit = resolveWeatherUnit(unitSetting ?? 'auto', navigator.language);
  const { forecast, error } = useForecast(shown ? (place ?? null) : null, unit);
  const weather = useMemo(
    () => (forecast ? dayWeather(forecast, date, localToday()) : null),
    [forecast, date]
  );
  const outfit = useMemo(
    () => (weather ? outfitFor(weather, unit) : null),
    [weather, unit]
  );

  if (!shown) return null;
  // The forecast does not reach this journal's day: no sky to show.
  if (place && forecast && !weather) return null;

  // Before a place is chosen, and while the first forecast loads: a fair day.
  const kind = weather?.kind ?? 'partly';
  const phase = weather?.phase ?? 'day';
  const sky = skyFor(kind, phase);
  const settings = <WeatherSettings place={place ?? null} />;
  const day = weather ? (
    <DayHours weather={weather} outfit={outfit} unit={unit} />
  ) : null;
  const wear = outfit ? outfitLine(outfit, navigator.language) : '';

  return (
    <div
      className={styles.band}
      style={assignInlineVars({
        [styles.skyTop]: sky.top,
        [styles.skyBottom]: sky.bottom,
      })}
      data-kind={kind}
      data-phase={phase}
      data-outfit={outfit ? 'true' : undefined}
      data-testid="journal-weather"
    >
      <div className={styles.sky}>
        <Sky kind={kind} phase={phase} motion={motion !== false} />
        <div className={styles.shade} />
      </div>
      <div className={styles.content}>
        {weather ? (
          <Popover content={day}>
            <button
              className={styles.weather}
              aria-label={`Weather: ${WEATHER_WORDS[weather.kind]}. Show the day hour by hour`}
              data-testid="journal-weather-open-day"
            >
              <span className={styles.now}>
                <span
                  className={styles.temperature}
                  data-testid="journal-weather-temp"
                >
                  {weather.now
                    ? degrees(weather.now.temperature)
                    : degrees(weather.high)}
                </span>
                <span className={styles.words}>
                  <span className={styles.condition}>
                    {weatherGlyph(weather.kind, weather.phase)}{' '}
                    {WEATHER_WORDS[weather.kind]}
                  </span>
                  <span className={styles.detail}>
                    {[
                      weather.now ? `H ${degrees(weather.high)}` : null,
                      `L ${degrees(weather.low)}`,
                      weather.now?.feelsLike != null
                        ? `feels ${degrees(weather.now.feelsLike)}`
                        : null,
                      weather.precipitation
                        ? `${weather.precipitation}% wet`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
              </span>
              {weather.hours.length ? (
                <span
                  className={styles.hours}
                  data-testid="journal-weather-hours"
                >
                  {weather.hours.map(hour => (
                    <span key={hour.time} className={styles.hour}>
                      <span className={styles.hourTime}>
                        {hourLabel(hour.time, navigator.language)}
                      </span>
                      <span aria-hidden="true">
                        {weatherGlyph(hour.kind, hour.day ? 'day' : 'night')}
                      </span>
                      <span className={styles.hourTemp}>
                        {degrees(hour.temperature)}
                      </span>
                    </span>
                  ))}
                </span>
              ) : null}
            </button>
          </Popover>
        ) : (
          <span className={styles.note}>
            {!place
              ? 'Choose a place to see its weather here.'
              : error
                ? 'The weather could not be loaded.'
                : ''}
          </span>
        )}
        <Popover content={settings}>
          <button
            className={styles.place}
            title="Weather settings"
            data-testid="journal-weather-place"
          >
            <span className={styles.placeName}>
              {place ? place.name.split(',')[0] : 'Choose a place'}
            </span>
            <span aria-hidden="true">▾</span>
          </button>
        </Popover>
        {outfit ? (
          <Popover content={day}>
            <button
              className={styles.wear}
              aria-label={`What to wear: ${wear}. Show why`}
              data-testid="journal-weather-wear"
            >
              <OutfitIcons
                outfit={outfit}
                className={styles.wearIcons}
                groupClassName={styles.wearGroup}
              />
              <span className={styles.wearLine}>{wear}</span>
            </button>
          </Popover>
        ) : null}
      </div>
    </div>
  );
};
