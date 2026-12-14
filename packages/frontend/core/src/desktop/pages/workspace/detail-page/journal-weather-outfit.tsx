import {
  clockLabel,
  type Garment,
  type Outfit,
  type OutfitExtra,
  outfitReasons,
  type WeatherUnit,
} from '@notesgraph/core/modules/journal';

import * as styles from './journal-weather-band.css';

/**
 * What to wear, drawn: a garment or two and what to take, in the line the
 * band writes in (white on the sky, the page's text colour in a popover).
 */

type Drawn = Garment | 'hat' | 'mitten' | 'umbrella' | 'wind' | 'sunglasses';

/** On a 24 grid: `body` is filled faintly and outlined, `lines` only drawn. */
const DRAWINGS: Record<Drawn, { body?: string; lines?: string }> = {
  't-shirt': {
    body: 'M8.5 4 4 6l-2 4.5 3.2 1.5 1.6-2v10.5h10.4V10l1.6 2 3.2-1.5-2-4.5-4.5-2c-.6 1.5-1.9 2.3-3.5 2.3S9.1 5.5 8.5 4Z',
  },
  'long-sleeves': {
    body: 'M8.5 4 5 5.3c-1.2.5-1.7 1.5-1.9 2.7l-.9 9.5 2.8.3L6.8 10v10.5h10.4V10l1.8 7.8 2.8-.3-.9-9.5c-.2-1.2-.7-2.2-1.9-2.7L15.5 4c-.6 1.5-1.9 2.3-3.5 2.3S9.1 5.5 8.5 4Z',
    lines: 'M2.4 15.8l2.9.3M18.7 16.1l2.9-.3',
  },
  'light-jacket': {
    body: 'M9 3.5 5 5.3c-1.2.5-1.7 1.5-1.9 2.7l-.9 9.5 2.8.3L6.8 10v10.5h10.4V10l1.8 7.8 2.8-.3-.9-9.5c-.2-1.2-.7-2.2-1.9-2.7L15 3.5 12 6Z',
    lines: 'M12 6v14.5M8.6 15.5h1.8M13.6 15.5h1.8',
  },
  coat: {
    body: 'M8.5 3 5 4.6c-1.1.5-1.6 1.4-1.8 2.6L2.2 17l2.8.3 1.8-7.8-.6 12.5h11.6l-.6-12.5 1.8 7.8 2.8-.3-1-9.8c-.2-1.2-.7-2.1-1.8-2.6L15.5 3 12 9.5Z',
    lines: 'M12 9.5V22M13.5 12.6h.01M13.5 16.4h.01',
  },
  'winter-coat': {
    body: 'M8.5 4.2 5.2 5.5c-1.3.5-1.9 1.5-2.1 2.8l-.9 9.2 3 .4L6.8 11v10a1 1 0 0 0 1 1h8.4a1 1 0 0 0 1-1V11l1.6 6.9 3-.4-.9-9.2c-.2-1.3-.8-2.3-2.1-2.8l-3.3-1.3V2.5h-7Z',
    lines: 'M12 2.5V22M6.9 10h10.2M6.9 14h10.2M6.9 18h10.2',
  },
  'heavy-coat': {
    body: 'M8.2 5.8C7.6 2.9 9.4 1.3 12 1.3s4.4 1.6 3.8 4.5l3.1.8c1.2.4 1.8 1.4 2 2.6l.9 8.8-3 .4-1.6-6.9v10a1 1 0 0 1-1 1H7.8a1 1 0 0 1-1-1v-10l-1.6 6.9-3-.4.9-8.8c.2-1.2.8-2.2 2-2.6Z',
    lines:
      'M9.8 5.8C9.6 4 10.6 3 12 3s2.4 1 2.2 2.8c-.7.8-3.7.8-4.4 0ZM12 7v15.5M6.9 11h10.2M6.9 15h10.2M6.9 19h10.2',
  },
  shorts: {
    body: 'M5 4.5h14l1.6 14h-6.4L12 10l-2.2 8.5H3.4Z',
    lines: 'M5.2 7h13.6',
  },
  hat: {
    body: 'M5 16.5c0-6 3-9 7-9s7 3 7 9ZM4.2 16.5h15.6V20H4.2ZM14 5.3a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
    lines: 'M8 17v2.5M12 17v2.5M16 17v2.5',
  },
  mitten: {
    body: 'M8 21.5v-9C8 8.3 9.3 5 12.3 5c2.9 0 4.2 2.6 4.2 5.5v2.3l1.5-1.5c.8-.8 2.2-.5 2.4.6.1.6-.1 1.1-.5 1.6L16.5 18v3.5Z',
    lines: 'M8 18.6h8.5',
  },
  umbrella: {
    body: 'M2.8 12c0-5.1 4.1-8.7 9.2-8.7s9.2 3.6 9.2 8.7c-1.2-1.1-3.4-1.1-4.6 0-1.2-1.1-3.4-1.1-4.6 0-1.2-1.1-3.4-1.1-4.6 0-1.2-1.1-3.4-1.1-4.6 0Z',
    lines:
      'M12 12v7c0 2.4-3.2 2.4-3.2.2M12 3.3V1.8M12 3.3c-2.2 2.2-3.8 5-4.6 8.7M12 3.3c2.2 2.2 3.8 5 4.6 8.7',
  },
  wind: {
    lines:
      'M3 8.5h10.5c1.9 0 3-1.2 3-2.7 0-1.4-1.1-2.3-2.3-2.3-1.2 0-2.2.8-2.2 2M3 12.5h15.5c1.8 0 2.9 1.2 2.9 2.7s-1.2 2.5-2.5 2.5-2.2-.9-2.2-2M3 16.5h7.5',
  },
  sunglasses: {
    body: 'M3 9.5h7.3v2.3c0 2.4-1.4 3.8-3.5 3.8S3 14.2 3 11.8Zm10.7 0H21v2.3c0 2.4-1.6 3.8-3.8 3.8-2.1 0-3.5-1.4-3.5-3.8Z',
    lines: 'M10.3 10.6c.9-.7 2.5-.7 3.4 0M3 9.5 1.8 7.5M21 9.5l1.2-2',
  },
};

const GARMENT_DRAWN: Record<Garment, Drawn[]> = {
  'heavy-coat': ['heavy-coat'],
  'winter-coat': ['winter-coat'],
  coat: ['coat'],
  'light-jacket': ['light-jacket'],
  'long-sleeves': ['long-sleeves'],
  't-shirt': ['t-shirt'],
  shorts: ['t-shirt', 'shorts'],
};

const EXTRA_DRAWN: Record<OutfitExtra, Drawn[]> = {
  'hat-gloves': ['hat', 'mitten'],
  umbrella: ['umbrella'],
  wind: ['wind'],
  sun: ['sunglasses'],
};

const Drawing = ({ name, className }: { name: Drawn; className: string }) => {
  const { body, lines } = DRAWINGS[name];
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      data-drawn={name}
    >
      {body ? <path d={body} fill="currentColor" fillOpacity={0.22} /> : null}
      {lines ? <path d={lines} /> : null}
    </svg>
  );
};

/** The garments, then what to take, a little apart. */
export const OutfitDrawings = ({
  outfit,
  className = styles.outfitIcon,
}: {
  outfit: Outfit;
  className?: string;
}) => {
  const garments = [
    ...GARMENT_DRAWN[outfit.garment],
    ...(outfit.warm ? GARMENT_DRAWN[outfit.warm] : []),
  ];
  const extras = outfit.extras.flatMap(extra => EXTRA_DRAWN[extra]);
  return (
    <span className={styles.outfitIcons} aria-hidden="true">
      <span className={styles.outfitGroup}>
        {garments.map((name, i) => (
          <Drawing key={`${name}-${i}`} name={name} className={className} />
        ))}
      </span>
      {extras.length ? (
        <span className={styles.outfitGroup}>
          {extras.map(name => (
            <Drawing key={name} name={name} className={className} />
          ))}
        </span>
      ) : null}
    </span>
  );
};

/** The advice on top of the day's hours, with why it is what it is. */
export const OutfitAdvice = ({
  outfit,
  unit,
  nowHour,
}: {
  outfit: Outfit;
  unit: WeatherUnit;
  nowHour: string | null;
}) => {
  const at = (time: string) =>
    time === nowHour ? 'now' : clockLabel(time, navigator.language);
  const span =
    outfit.from === outfit.until
      ? at(outfit.from)
      : `${at(outfit.from)} to ${at(outfit.until)}`;
  return (
    <div className={styles.wear} data-testid="journal-weather-wear">
      <span className={styles.panelLabel}>What to wear, {span}</span>
      <span className={styles.wearAdvice}>
        <OutfitDrawings outfit={outfit} className={styles.wearIcon} />
        <span className={styles.wearLine}>{outfit.line}</span>
      </span>
      <ul className={styles.wearReasons}>
        {outfitReasons(outfit, unit, navigator.language).map(reason => (
          <li key={reason}>{reason}</li>
        ))}
      </ul>
    </div>
  );
};
