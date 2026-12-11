import type { DayPhase, WeatherKind } from './weather';
import { skyFor } from './weather';

/**
 * What moves in the sky behind the journal's weather: clouds drifting, rain,
 * snow, fog, stars and a sun or moon. The colours of the sky itself are CSS
 * (so they cross-fade); this draws only what sits on it.
 *
 * It draws at most 30 frames a second, stops while the page or the band is
 * out of view, and with motion off draws one still frame.
 */

const FRAME_MS = 1000 / 30;
const MAX_DPR = 2;

/** The same numbers for the same seed, so a resize keeps the same sky. */
function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

interface Cloud {
  /** Place along the drift, 0–1 of the loop. */
  at: number;
  y: number;
  size: number;
  speed: number;
  alpha: number;
  /** Shown once the cover passes this, so a clearer sky has fewer. */
  from: number;
}

interface Drop {
  x: number;
  y: number;
  speed: number;
  length: number;
  sway: number;
}

const RAIN: Partial<Record<WeatherKind, number>> = {
  rain: 0.9,
  'heavy-rain': 2,
  storm: 1.6,
};

export class SkyScene {
  private readonly ctx: CanvasRenderingContext2D | null;
  private width = 0;
  private height = 0;
  private kind: WeatherKind = 'clear';
  private phase: DayPhase = 'day';
  private motion = true;
  private frame: number | null = null;
  private last = 0;
  private time = 0;
  private clouds: Cloud[] = [];
  private drops: Drop[] = [];
  private stars: { x: number; y: number; size: number; phase: number }[] = [];
  private cloudSprite: HTMLCanvasElement | null = null;
  private cloudSpriteColor = '';
  private flash = 0;
  private nextFlash = 4;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d');
  }

  /** Fit the canvas to its box; call again when the box changes. */
  resize(width: number, height: number) {
    if (!this.ctx || width <= 0 || height <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.width = width;
    this.height = height;
    this.populate();
    this.draw(0);
  }

  set(kind: WeatherKind, phase: DayPhase, motion: boolean) {
    const changed = kind !== this.kind || phase !== this.phase;
    this.kind = kind;
    this.phase = phase;
    this.motion = motion;
    if (changed) this.populate();
    if (motion) this.start();
    else {
      this.stop();
      this.draw(0);
    }
  }

  start() {
    if (this.frame !== null || !this.motion || !this.ctx) return;
    const tick = (now: number) => {
      this.frame = requestAnimationFrame(tick);
      if (now - this.last < FRAME_MS - 2) return;
      // A tab that was away comes back with one long gap: don't jump.
      const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0;
      this.last = now;
      this.draw(dt);
    };
    this.frame = requestAnimationFrame(tick);
  }

  stop() {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.last = 0;
  }

  private populate() {
    const { width, height } = this;
    if (!width || !height) return;
    const random = seeded(Math.round(width) * 31 + Math.round(height));

    const count = Math.max(4, Math.round(width / 110));
    this.clouds = Array.from({ length: count }, (_, i) => {
      const depth = random();
      return {
        at: (i + random() * 0.7) / count,
        y: (0.05 + random() * 0.4) * height,
        size: (0.55 + depth * 0.75) * Math.min(height * 1.1, 150),
        speed: 4 + depth * 9,
        alpha: 0.45 + depth * 0.45,
        from: (i / count) * 0.85,
      };
    });

    const rain = RAIN[this.kind] ?? 0;
    const snow = this.kind === 'snow' ? 1 : 0;
    const area = (width * height) / 10000;
    const drops = Math.min(260, Math.round(area * (rain * 9 + snow * 6)));
    this.drops = Array.from({ length: drops }, () => {
      const depth = random();
      return {
        x: random() * (width + 40) - 20,
        y: random() * height,
        speed: snow ? 18 + depth * 30 : 320 + depth * 380,
        length: snow ? 1 + depth * 1.8 : 7 + depth * 13,
        sway: random() * Math.PI * 2,
      };
    });

    const starry =
      this.phase === 'night' &&
      (this.kind === 'clear' || this.kind === 'partly');
    this.stars = starry
      ? Array.from({ length: Math.round(width / 14) }, () => ({
          x: random() * width,
          y: random() * height * 0.75,
          size: 0.5 + random() * 1.1,
          phase: random() * Math.PI * 2,
        }))
      : [];
  }

  private draw(dt: number) {
    const { ctx, width, height } = this;
    if (!ctx || !width || !height) return;
    this.time += dt;
    ctx.clearRect(0, 0, width, height);
    const sky = skyFor(this.kind, this.phase);

    for (const star of this.stars) {
      ctx.globalAlpha = 0.45 + 0.4 * Math.sin(this.time * 1.3 + star.phase);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(star.x, star.y, star.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    if (this.kind === 'clear' || this.kind === 'partly') this.drawLight();

    this.drawClouds(dt, sky.clouds, sky.cloudColor);
    if (this.kind === 'fog') this.drawFog();
    if (this.drops.length) this.drawDrops(dt);
    if (this.kind === 'storm') this.drawFlash(dt);
  }

  /** The sun, low at dawn and dusk, or the moon: a soft disc with a glow. */
  private drawLight() {
    const { ctx, width, height } = this;
    if (!ctx) return;
    const night = this.phase === 'night';
    const low = this.phase === 'dawn' || this.phase === 'dusk';
    // Between the temperature on the left and the hours on the right.
    const x = width * (this.phase === 'dawn' ? 0.44 : 0.52);
    const y = height * (low ? 0.62 : 0.3);
    const radius = Math.min(height * 0.16, 22);
    const color = night
      ? '236, 240, 255'
      : low
        ? '255, 196, 140'
        : '255, 244, 214';
    const glow = ctx.createRadialGradient(x, y, 0, x, y, radius * 5);
    glow.addColorStop(0, `rgba(${color}, ${night ? 0.35 : 0.55})`);
    glow.addColorStop(1, `rgba(${color}, 0)`);
    ctx.fillStyle = glow;
    ctx.fillRect(x - radius * 5, y - radius * 5, radius * 10, radius * 10);
    ctx.fillStyle = `rgba(${color}, ${night ? 0.9 : 0.95})`;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  /** One soft cloud, drawn once per colour and stamped for every cloud. */
  private sprite(color: string): HTMLCanvasElement {
    if (this.cloudSprite && this.cloudSpriteColor === color) {
      return this.cloudSprite;
    }
    const sprite = document.createElement('canvas');
    sprite.width = 240;
    sprite.height = 120;
    const ctx = sprite.getContext('2d');
    if (ctx) {
      const random = seeded(7);
      for (let i = 0; i < 12; i++) {
        const along = random();
        const radius = 22 + Math.sin(along * Math.PI) * (16 + random() * 14);
        const x = 40 + along * 160;
        const y = 82 - radius * (0.5 + random() * 0.3);
        const puff = ctx.createRadialGradient(x, y, 0, x, y, radius);
        puff.addColorStop(0, 'rgba(255,255,255,0.95)');
        puff.addColorStop(0.7, 'rgba(255,255,255,0.7)');
        puff.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = puff;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, sprite.width, sprite.height);
    }
    this.cloudSprite = sprite;
    this.cloudSpriteColor = color;
    return sprite;
  }

  private drawClouds(dt: number, cover: number, color: string) {
    const { ctx, width } = this;
    if (!ctx) return;
    const sprite = this.sprite(color);
    for (const cloud of this.clouds) {
      const shown = Math.max(0, Math.min(1, (cover - cloud.from) * 5));
      if (!shown) continue;
      const w = cloud.size * 2;
      const loop = width + w * 2;
      cloud.at = (cloud.at + (cloud.speed * dt) / loop) % 1;
      ctx.globalAlpha = cloud.alpha * shown;
      ctx.drawImage(
        sprite,
        cloud.at * loop - w,
        cloud.y - cloud.size / 2,
        w,
        cloud.size
      );
    }
    ctx.globalAlpha = 1;
  }

  private drawFog() {
    const { ctx, width, height } = this;
    if (!ctx) return;
    for (let i = 0; i < 3; i++) {
      const y = height * (0.25 + i * 0.2);
      const shift = Math.sin(this.time * 0.12 + i * 2) * width * 0.08;
      const band = ctx.createLinearGradient(0, y - 26, 0, y + 26);
      band.addColorStop(0, 'rgba(255,255,255,0)');
      band.addColorStop(0.5, 'rgba(255,255,255,0.16)');
      band.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = band;
      ctx.fillRect(shift - width * 0.1, y - 26, width * 1.2, 52);
    }
  }

  private drawDrops(dt: number) {
    const { ctx, width, height } = this;
    if (!ctx) return;
    const snow = this.kind === 'snow';
    if (snow) {
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      for (const drop of this.drops) {
        drop.y += drop.speed * dt;
        drop.x += Math.sin(this.time * 0.9 + drop.sway) * 12 * dt;
        if (drop.y > height + 4) drop.y = -4;
        ctx.beginPath();
        ctx.arc(drop.x, drop.y, drop.length, 0, Math.PI * 2);
        ctx.fill();
      }
      return;
    }
    // One path for every streak: cheap even with a couple of hundred.
    ctx.beginPath();
    for (const drop of this.drops) {
      drop.y += drop.speed * dt;
      drop.x += drop.speed * 0.12 * dt;
      if (drop.y - drop.length > height) drop.y = -drop.length;
      if (drop.x > width + 20) drop.x -= width + 40;
      ctx.moveTo(drop.x - drop.length * 0.12, drop.y - drop.length);
      ctx.lineTo(drop.x, drop.y);
    }
    ctx.strokeStyle = 'rgba(220, 232, 245, 0.42)';
    ctx.lineWidth = 1;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  /** A storm lights the whole sky for a moment, every several seconds. */
  private drawFlash(dt: number) {
    const { ctx, width, height } = this;
    if (!ctx || !dt) return;
    this.nextFlash -= dt;
    if (this.nextFlash <= 0) {
      this.flash = 0.22;
      this.nextFlash = 5 + ((this.time * 7) % 6);
    }
    if (this.flash <= 0) return;
    ctx.fillStyle = `rgba(255,255,255,${this.flash})`;
    ctx.fillRect(0, 0, width, height);
    this.flash -= dt * 0.9;
  }
}
