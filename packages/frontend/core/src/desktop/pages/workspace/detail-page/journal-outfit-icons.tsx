import {
  type Garment,
  type Outfit,
  outfitGarments,
} from '@notesgraph/core/modules/journal';
import type { ReactNode } from 'react';

/**
 * The garments and what goes with them, drawn for the sky band: white
 * outlines over a faint white fill, so a shape still reads over a pale
 * cloud. Each is a 24-unit square shown at 20px.
 */

type OutfitIconName = Garment | 'hat' | 'gloves' | 'umbrella' | 'wind' | 'sun';

/** The faint fill inside a garment's outline. */
const body = { fill: 'currentColor', fillOpacity: 0.22 };

const DRAWINGS: Record<OutfitIconName, ReactNode> = {
  't-shirt': (
    <path
      {...body}
      d="M9 3.5c.6 1.5 1.7 2.3 3 2.3s2.4-.8 3-2.3l4.5 2 2 4.5-3 1.3-1-1.5v10.7h-11V9.8l-1 1.5-3-1.3 2-4.5z"
    />
  ),
  shorts: (
    <>
      <path {...body} d="M5 4h14l1.5 15h-7L12 9.5 10.5 19h-7z" />
      <path d="M5.2 6.8h13.6" />
    </>
  ),
  'long-sleeves': (
    <path
      {...body}
      d="M9 3.5c.6 1.5 1.7 2.3 3 2.3s2.4-.8 3-2.3l4 1.3c1 .4 1.5 1.2 1.6 2.2l.9 11.5-2.9.4-1.1-8.4v10H6.5v-10l-1.1 8.4-2.9-.4L3.4 7c.1-1 .6-1.8 1.6-2.2z"
    />
  ),
  'light-jacket': (
    <>
      <path
        {...body}
        d="M8.6 3 12 5l3.4-2L19 4.8c1 .4 1.5 1.2 1.6 2.2l.9 11.5-2.9.4-1.1-8.4v10H6.5v-10l-1.1 8.4-2.9-.4L3.4 7c.1-1 .6-1.8 1.6-2.2z"
      />
      <path d="M12 5v15.5M8.3 15.5h2M13.7 15.5h2" />
    </>
  ),
  coat: (
    <>
      <path
        {...body}
        d="M8.5 2.5 12 6l3.5-3.5L19 4c1 .4 1.6 1.3 1.7 2.3l.8 11.7-2.8.4-.9-8.4.5 12H5.7l.5-12-.9 8.4-2.8-.4.8-11.7C3.4 5.3 4 4.4 5 4z"
      />
      <path d="M8.5 2.5 10 9l2-3 2 3 1.5-6.5" />
      <circle cx="12" cy="13" r="0.8" fill="currentColor" />
      <circle cx="12" cy="17" r="0.8" fill="currentColor" />
    </>
  ),
  'winter-coat': (
    <>
      <path d="M8 5.6C8 3.2 9.8 1.8 12 1.8s4 1.4 4 3.8" />
      <path
        {...body}
        d="M8 5.6 4.8 6.8c-.9.4-1.4 1.2-1.5 2.2l-.7 10 3 .4.8-7.4v9h11.2v-9l.8 7.4 3-.4-.7-10c-.1-1-.6-1.8-1.5-2.2L16 5.6c-1 1.2-2.4 1.8-4 1.8s-3-.6-4-1.8z"
      />
      <path d="M6.4 12h11.2M6.4 16.5h11.2M12 7.4V21" />
    </>
  ),
  'heavy-coat': (
    <>
      <path
        {...body}
        d="M8.5 5 5 6.2c-1 .4-1.6 1.3-1.7 2.3l-.7 11 3 .4.7-8.9-.5 11.5h12.4l-.5-11.5.7 8.9 3-.4-.7-11c-.1-1-.7-1.9-1.7-2.3L15.5 5V2.8h-7z"
      />
      <path d="M8.5 5h7M6.2 10.5h11.6M6 14.5h12M5.9 18.5h12.2M12 2.8v19.7" />
    </>
  ),
  hat: (
    <>
      <circle {...body} cx="12" cy="4" r="1.8" />
      <path {...body} d="M5 14c0-4.6 3-8 7-8s7 3.4 7 8z" />
      <path {...body} d="M4 14h16v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" />
      <path d="M8 14v5M12 14v5M16 14v5" />
    </>
  ),
  gloves: (
    <>
      <path
        {...body}
        d="M9 17.5V9c0-3 1.6-5 4-5s4 2.5 4 6v7.5zM9 12.2 7.4 10.4c-.8-.8-2-.7-2.6.1-.5.7-.4 1.6.2 2.3L9 17.2"
      />
      <path {...body} d="M8.5 17.5h9v4h-9z" />
    </>
  ),
  umbrella: (
    <>
      <path
        {...body}
        d="M2.5 12C3 6.6 7 3 12 3s9 3.6 9.5 9c-1.5-1.2-3.3-1.2-4.8 0-1.5-1.2-3.3-1.2-4.7 0-1.4-1.2-3.2-1.2-4.7 0-1.5-1.2-3.3-1.2-4.8 0z"
      />
      <path d="M12 3V1.8M12 12v7.2a2 2 0 0 0 4 0" />
    </>
  ),
  wind: (
    <path d="M3 8.5h11a2.8 2.8 0 1 0-2.7-3.5M3 12.5h15.2a2.8 2.8 0 1 1-2.7 3.5M3 16.5h7.5" />
  ),
  sun: (
    <>
      <path
        fill="currentColor"
        fillOpacity={0.5}
        d="M2.5 9h8v2.5c0 2.4-1.6 4-4 4s-4-1.6-4-4zM13.5 9h8v2.5c0 2.4-1.6 4-4 4s-4-1.6-4-4z"
      />
      <path d="M10.5 10.2c1-.8 2-.8 3 0M2.5 9 1.6 7.4M21.5 9l.9-1.6" />
    </>
  ),
};

const OutfitIcon = ({ name }: { name: OutfitIconName }) => (
  <svg
    viewBox="0 0 24 24"
    width={20}
    height={20}
    fill="none"
    stroke="currentColor"
    strokeWidth={1.6}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
    data-icon={name}
  >
    {DRAWINGS[name]}
  </svg>
);

/** Shorts are worn with a T-shirt, so both are drawn. */
const garmentIcons = (garment: Garment): OutfitIconName[] =>
  garment === 'shorts' ? ['t-shirt', 'shorts'] : [garment];

/**
 * The outfit as icons, in the line's order: what to wear, then, set a little
 * apart, what to take.
 */
export const OutfitIcons = ({
  outfit,
  className,
  groupClassName,
}: {
  outfit: Outfit;
  className: string;
  groupClassName: string;
}) => {
  const worn = outfitGarments(outfit).flatMap(garmentIcons);
  const taken = outfit.extras.flatMap<OutfitIconName>(extra =>
    extra === 'hat-gloves' ? ['hat', 'gloves'] : [extra]
  );
  return (
    <span className={className} aria-hidden="true">
      <span className={groupClassName}>
        {worn.map((name, index) => (
          <OutfitIcon key={`${name}-${index}`} name={name} />
        ))}
      </span>
      {taken.length ? (
        <span className={groupClassName}>
          {taken.map(name => (
            <OutfitIcon key={name} name={name} />
          ))}
        </span>
      ) : null}
    </span>
  );
};
