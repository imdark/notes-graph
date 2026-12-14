import { useEffect, useState } from 'react';

import {
  forecastUrl,
  parsePlaces,
  placeSearchUrl,
  type WeatherPlace,
  type WeatherUnit,
} from './weather';

/**
 * The forecast for a place, asked of Open-Meteo at most once in twenty
 * minutes however many journal pages are open, and kept across reloads so
 * the page has weather before the network answers.
 */

const FRESH_MS = 20 * 60 * 1000;
const STORE_KEY = 'notesgraph:journal-weather';

interface Kept {
  key: string;
  at: number;
  body: unknown;
}

let kept: Kept | null = null;
const pending = new Map<string, Promise<unknown>>();

/** Raised when the forecast asks for more, so one kept from before is asked again. */
const FORECAST_VERSION = 2;

const keyOf = (place: WeatherPlace, unit: WeatherUnit) =>
  `${FORECAST_VERSION}:${place.latitude.toFixed(2)},${place.longitude.toFixed(2)},${unit}`;

function readKept(key: string): Kept | null {
  if (kept?.key === key) return kept;
  try {
    const stored = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null');
    if (stored?.key === key && typeof stored.at === 'number') {
      kept = stored as Kept;
      return kept;
    }
  } catch {
    // Nothing kept, or storage is off: ask the network.
  }
  return null;
}

async function load(place: WeatherPlace, unit: WeatherUnit): Promise<unknown> {
  const key = keyOf(place, unit);
  const running = pending.get(key);
  if (running) return running;
  const request = fetch(forecastUrl(place, unit))
    .then(async response => {
      if (!response.ok)
        throw new Error(`Open-Meteo answered ${response.status}`);
      const body: unknown = await response.json();
      kept = { key, at: Date.now(), body };
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(kept));
      } catch {
        // Kept in memory only.
      }
      return body;
    })
    .finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

export interface WeatherState {
  /** Open-Meteo's forecast, read with `dayWeather`. Null until one is had. */
  forecast: unknown;
  /** Set when asking failed and there is nothing kept to show. */
  error: string | null;
}

export function useForecast(
  place: WeatherPlace | null,
  unit: WeatherUnit
): WeatherState {
  const key = place ? keyOf(place, unit) : null;
  const [state, setState] = useState<WeatherState>(() => ({
    forecast: key ? (readKept(key)?.body ?? null) : null,
    error: null,
  }));

  useEffect(() => {
    if (!place || !key) {
      setState({ forecast: null, error: null });
      return;
    }
    let live = true;
    const refresh = () => {
      const had = readKept(key);
      if (had) setState({ forecast: had.body, error: null });
      if (had && Date.now() - had.at < FRESH_MS) return;
      load(place, unit)
        .then(forecast => {
          if (live) setState({ forecast, error: null });
        })
        .catch(err => {
          // An old forecast is better than an error over it.
          if (live && !readKept(key)) {
            setState({
              forecast: null,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        });
    };
    refresh();
    const timer = setInterval(refresh, FRESH_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
    // `key` stands for the place and the unit.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return state;
}

/** Towns matching what was typed. Throws when the search cannot be made. */
export async function searchPlaces(
  query: string,
  language?: string
): Promise<WeatherPlace[]> {
  if (query.trim().length < 2) return [];
  const response = await fetch(placeSearchUrl(query, language));
  if (!response.ok)
    throw new Error(`The place search answered ${response.status}`);
  return parsePlaces(await response.json());
}
