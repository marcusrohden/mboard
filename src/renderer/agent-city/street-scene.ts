import { CITY_STAGES, type CityStage } from '../../domain';
import type { CityScene, Point, SceneBounds, WalkerKind, Waypoint } from './city-scene';
import type { CityTheme } from './city-theme';
import { CITY_STAGE_WORDS } from './city-text';
import { mix, seededRandom, toRgb } from './colour';
import { drawNeonText, drawText, textWidth } from './pixel-font';

/**
 * The street's own size in pixels: the seven shops, the pavement and the road. The city is at least this big, and
 * grows to fill the view, the street kept centred and on the ground (ADR 0025).
 */
export const CITY_WIDTH = 560;
export const CITY_HEIGHT = 270;

/** The line under a district's name, saying what an agent there is doing. Not themed: it explains the stage. */
export function cityStageStatus(stage: CityStage): string {
  return `(${CITY_STAGE_WORDS[stage].toUpperCase()})`;
}

export type { Point, Waypoint, WalkerKind } from './city-scene';

const DISTRICT_WIDTH = 80;
const PAVEMENT_Y = 234;
const SHOP_TOP = 187;
const SHOP_HEIGHT = 38;
const SIGN_TOP = 167;
const STREET_TOP = 224;
const ROAD_TOP = 240;
const SKY_BOTTOM = 230;
const RAIN_DRIFT = 0.15;
const PUDDLES_PER_STREET = 9;
const BUILDING_HEIGHTS = [150, 172, 138, 184, 128, 160, 142] as const;

interface Car {
  x: number;
  y: number;
  speed: number;
  width: number;
  height: number;
  trail: boolean;
}

interface RainDrop {
  x: number;
  y: number;
  speed: number;
}

function districtLeft(stage: CityStage): number {
  return CITY_STAGES.indexOf(stage) * DISTRICT_WIDTH;
}

/** The pool club's strip of water along its shop's floor, where sessions not active swim (ADR 0072). */
export const STREET_POOL_WATER = {
  left: districtLeft('inactive') + 11,
  top: SHOP_TOP + SHOP_HEIGHT - 13,
  right: districtLeft('inactive') + 51,
  bottom: SHOP_TOP + SHOP_HEIGHT - 4,
} as const;

/**
 * Where the `index`th session not active swims (ADR 0072): four along the water and three rows deep, each row two
 * pixels further forward and a little to the right, so every swimmer's shoulders are under the surface.
 */
function poolPlace(index: number): Point {
  const column = index % 4;
  const row = Math.floor(index / 4) % 3;
  return { x: STREET_POOL_WATER.left + 7 + column * 7 + row * 2, y: STREET_POOL_WATER.top + 3 + row * 2 };
}

/**
 * The neon street: seven shops side by side, one per stage, each with its name and status on a sign, the pool club
 * last, where agents idle past the person's limit swim (ADR 0067, ADR 0072). It works in the street's own pixels, 560×270; on a bigger canvas the sky, skyline, road, traffic and rain reach out to
 * `bounds` around it. Everything that never moves is painted once by `paintStatic`; `paintBehind` and
 * `paintInFront` add the few moving pixels each frame, around the agents.
 */
export class StreetScene implements CityScene {
  readonly width = CITY_WIDTH;
  readonly height = CITY_HEIGHT;
  readonly anchor = 'bottom';
  /** Room over an agent on the pavement for its labels, before they would reach the top of the sky. */
  readonly labelSpace = 190;
  readonly #theme: CityTheme;
  readonly #flyingCars: Car[] = [
    { x: 0, y: 58, speed: 46, width: 10, height: 3, trail: true },
    { x: 157, y: 92, speed: -30, width: 8, height: 3, trail: true },
  ];
  readonly #roadCars: Car[] = [
    { x: 314, y: 248, speed: 60, width: 16, height: 5, trail: false },
    { x: 471, y: 261, speed: -48, width: 16, height: 5, trail: false },
  ];
  #rain: RainDrop[] = [];
  #isRaining = true;
  #bounds: SceneBounds = { left: 0, right: CITY_WIDTH, top: 0, bottom: CITY_HEIGHT };
  readonly #towerSigns: { x: number; y: number; width: number; height: number }[] = [];

  constructor(theme: CityTheme) {
    this.#theme = theme;
  }

  /** Reaches out to `bounds` for the next paint. */
  resize(bounds: SceneBounds): void {
    this.#bounds = bounds;
    this.#matchRainToArea();
  }

  /**
   * Where an agent of `kind` stands, or hovers, as the `index`th in `stage`'s district. A session not active swims in
   * the pool club's water.
   */
  slot(stage: CityStage, index: number, kind: WalkerKind): Point {
    const centre = districtLeft(stage) + DISTRICT_WIDTH / 2;
    if (kind === 'subagent') return { x: centre - 22 + (index % 5) * 11, y: 200 + (index % 2) * 4 };
    if (stage === 'inactive') return poolPlace(index);
    const column = index % 4;
    const row = Math.floor(index / 4) % 3;
    return { x: centre - 21 + column * 14 + row * 5, y: PAVEMENT_Y - 1 + (column % 2) * 2 + row * 3 };
  }

  /** Where a new agent comes into view: walking in from the left, or flying in high. */
  entry(kind: WalkerKind): Point {
    const left = this.#bounds.left;
    return kind === 'subagent' ? { x: left - 10, y: 150 } : { x: left - 12, y: PAVEMENT_Y };
  }

  /** The way from `from` to `to`: along the pavement for a session, straight for a drone. */
  route(from: Point, to: Point, kind: WalkerKind): Waypoint[] {
    if (kind === 'subagent') return [to];
    return [{ x: from.x, y: PAVEMENT_Y }, { x: to.x, y: PAVEMENT_Y }, to];
  }

  /** The way out of view: off to the right for a session, up and away for a drone. */
  exit(from: Point, kind: WalkerKind): Waypoint[] {
    if (kind === 'subagent') return [{ x: from.x, y: this.#bounds.top - 12 }];
    return [
      { x: from.x, y: PAVEMENT_Y },
      { x: this.#bounds.right + 14, y: PAVEMENT_Y },
    ];
  }

  /** Sets how many raindrops fall: none when motion is reduced. */
  setMotion(isFalling: boolean): void {
    this.#isRaining = isFalling;
    this.#matchRainToArea();
  }

  /** Keeps as many drops as the sky's area calls for: those already falling stay, new ones are added at random. */
  #matchRainToArea(): void {
    const { left, right, top } = this.#bounds;
    const share = ((right - left) * (ROAD_TOP - top)) / (CITY_WIDTH * ROAD_TOP);
    const wanted = this.#isRaining ? Math.round(this.#theme.rain.drops * share) : 0;
    if (this.#rain.length > wanted) this.#rain.length = wanted;
    while (this.#rain.length < wanted) {
      this.#rain.push({
        x: left + Math.random() * (right - left),
        y: top + Math.random() * (ROAD_TOP - top),
        speed: 160 + Math.random() * 80,
      });
    }
  }

  /** Paints everything that never moves. */
  paintStatic(context: CanvasRenderingContext2D): void {
    this.#paintSky(context);
    this.#paintSkyline(context, 11, this.#theme.skyline.far, 60, 150, this.#theme.building.litShare * 0.5);
    this.#paintBillboard(context, 300, 70);
    this.#paintSkyline(context, 29, this.#theme.skyline.mid, 40, 110, this.#theme.building.litShare);
    this.#towerSigns.length = 0;
    CITY_STAGES.forEach((stage, index) => this.#paintDistrict(context, stage, index));
    this.#paintStreet(context);
  }

  /** Paints the moving pixels that agents walk in front of: flying traffic, shop effects, flickering signs. */
  paintBehind(context: CanvasRenderingContext2D, seconds: number, step: number): void {
    this.#paintCars(context, this.#flyingCars, step);
    CITY_STAGES.forEach((stage) => this.#paintShopEffect(context, stage, districtLeft(stage) + 20, 194, seconds));
    const frame = Math.floor(seconds * 12);
    this.#towerSigns.forEach((sign, index) => {
      if ((frame + index * 17) % 97 < 3) {
        context.fillStyle = this.#theme.ink;
        context.fillRect(sign.x, sign.y, sign.width, sign.height);
      }
    });
  }

  /** Paints what passes in front of agents: road traffic and rain. */
  paintInFront(context: CanvasRenderingContext2D, _seconds: number, step: number): void {
    this.#paintCars(context, this.#roadCars, step);
    context.fillStyle = this.#theme.rain.colour;
    context.globalAlpha = 0.45;
    for (const drop of this.#rain) {
      drop.y += drop.speed * step;
      drop.x -= drop.speed * step * RAIN_DRIFT;
      if (drop.y > ROAD_TOP) {
        const { left, right, top } = this.#bounds;
        drop.y = top - 4;
        drop.x = left + Math.random() * (right - left + RAIN_DRIFT * (ROAD_TOP - top) + 4);
      }
      context.fillRect(Math.round(drop.x), Math.round(drop.y), 1, 3);
    }
    context.globalAlpha = 1;
  }

  #paintSky(context: CanvasRenderingContext2D): void {
    const { left, right, top } = this.#bounds;
    const width = right - left;
    const height = SKY_BOTTOM - top;
    const image = context.createImageData(width, height);
    const bands = this.#theme.sky.map(toRgb);
    const bayer = [0, 2, 3, 1];
    for (let y = 0; y < height; y++) {
      const position = (y / height) * (bands.length - 1);
      const band = Math.min(bands.length - 2, Math.floor(position));
      const blend = position - band;
      for (let x = 0; x < width; x++) {
        const threshold = (bayer[(x & 1) + (y & 1) * 2] ?? 0) + 0.5;
        const colour = (blend * 4 > threshold ? bands[band + 1] : bands[band]) ?? [0, 0, 0];
        const offset = (y * width + x) * 4;
        image.data[offset] = colour[0];
        image.data[offset + 1] = colour[1];
        image.data[offset + 2] = colour[2];
        image.data[offset + 3] = 255;
      }
    }
    const transform = context.getTransform();
    context.putImageData(image, left + transform.e, top + transform.f);
    if (this.#theme.stars) {
      const random = seededRandom(7);
      const stars = Math.round((60 * width * height) / (CITY_WIDTH * SKY_BOTTOM));
      for (let star = 0; star < stars; star++) {
        context.fillStyle = random() > 0.8 ? '#ffffff' : '#8a7ab8';
        context.fillRect(left + Math.floor(random() * width), top + Math.floor(random() * height * 0.6), 1, 1);
      }
    }
    this.#paintDisc(context, 410, 38, 18, this.#theme.moon.halo);
    this.#paintDisc(context, 410, 38, 13, this.#theme.moon.body);
    this.#paintDisc(context, 405, 34, 4, mix(this.#theme.moon.body, '#ffffff', 0.3));
  }

  #paintDisc(
    context: CanvasRenderingContext2D,
    centreX: number,
    centreY: number,
    radius: number,
    colour: string,
  ): void {
    context.fillStyle = colour;
    for (let y = -radius; y <= radius; y++) {
      const half = Math.floor(Math.sqrt(radius * radius - y * y));
      context.fillRect(centreX - half, centreY + y, half * 2 + 1, 1);
    }
  }

  #paintSkyline(
    context: CanvasRenderingContext2D,
    seed: number,
    colour: string,
    minHeight: number,
    maxHeight: number,
    litShare: number,
  ): void {
    const towers = { colour, minHeight, maxHeight, litShare };
    const rightward = seededRandom(seed);
    for (let x = -5; x < this.#bounds.right; ) x += this.#paintSkylineTower(context, x, rightward, towers);
    const leftward = seededRandom(seed + 1000);
    for (let x = -5; x > this.#bounds.left; ) {
      const width = 10 + Math.floor(leftward() * 24);
      x -= width + Math.floor(leftward() * 3);
      this.#paintSkylineTower(context, x, seededRandom(seed * 31 + x), towers, width);
    }
  }

  /**
   * Paints one background tower whose left edge is at `x`, and returns how far the next one starts. Towers grow
   * outward from the street's left edge in a fixed order, so resizing the city never reshuffles the skyline.
   */
  #paintSkylineTower(
    context: CanvasRenderingContext2D,
    x: number,
    random: () => number,
    {
      colour,
      minHeight,
      maxHeight,
      litShare,
    }: { colour: string; minHeight: number; maxHeight: number; litShare: number },
    fixedWidth?: number,
  ): number {
    const { windowsLit } = this.#theme.building;
    const width = fixedWidth ?? 10 + Math.floor(random() * 24);
    const height = minHeight + Math.floor(random() * (maxHeight - minHeight));
    context.fillStyle = colour;
    context.fillRect(x, STREET_TOP + 1 - height, width, height);
    if (random() > 0.6) context.fillRect(x + (width >> 1), STREET_TOP + 1 - height - 6, 1, 6);
    context.globalAlpha = 0.55;
    for (let windowY = STREET_TOP + 4 - height; windowY < STREET_TOP - 1; windowY += 4) {
      for (let windowX = x + 2; windowX < x + width - 2; windowX += 3) {
        if (random() >= litShare) continue;
        context.fillStyle = windowsLit[Math.floor(random() * windowsLit.length)] ?? colour;
        context.fillRect(windowX, windowY, 1, 1);
      }
    }
    context.globalAlpha = 1;
    return width + Math.floor(random() * 3);
  }

  #paintBillboard(context: CanvasRenderingContext2D, x: number, y: number): void {
    const { text, neon } = this.#theme.billboard;
    const width = textWidth(text) + 8;
    context.fillStyle = this.#theme.ink;
    context.fillRect(x, y, width, 11);
    this.#paintGlowFrame(context, x, y, width, 11, neon);
    drawNeonText(context, text, x + 4, y + 3, neon);
  }

  #paintGlowFrame(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    neon: string,
  ): void {
    context.globalAlpha = 0.25;
    context.strokeStyle = neon;
    context.lineWidth = 3;
    context.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
    context.globalAlpha = 1;
    context.lineWidth = 1;
    context.strokeStyle = mix(neon, '#ffffff', 0.25);
    context.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
  }

  #paintDistrict(context: CanvasRenderingContext2D, stage: CityStage, index: number): void {
    const { building, ink } = this.#theme;
    const look = this.#theme.districts[stage];
    const left = index * DISTRICT_WIDTH;
    const height = BUILDING_HEIGHTS[index] ?? 150;
    const top = STREET_TOP - height;
    const random = seededRandom(100 + index);

    context.fillStyle = building.body;
    context.fillRect(left + 4, top, 72, height);
    context.fillStyle = building.edge;
    context.fillRect(left + 4, top, 1, height);
    context.fillRect(left + 4, top, 72, 1);
    context.globalAlpha = 0.8;
    for (let windowY = top + 6; windowY < SIGN_TOP - 6; windowY += 7) {
      for (let windowX = left + 9; windowX < left + 58; windowX += 6) {
        const isLit = random() < building.litShare;
        context.fillStyle = isLit
          ? (building.windowsLit[Math.floor(random() * building.windowsLit.length)] ?? building.windowDark)
          : building.windowDark;
        context.fillRect(windowX, windowY, 3, 3);
      }
    }
    context.globalAlpha = 1;

    const tower = { x: left + 62, y: top + 14, width: 9, height: look.tower.length * 6 + 4 };
    context.fillStyle = ink;
    context.fillRect(tower.x, tower.y, tower.width, tower.height);
    [...look.tower].forEach((letter, letterIndex) =>
      drawNeonText(context, letter, left + 65, top + 17 + letterIndex * 6, look.neon),
    );
    this.#towerSigns.push(tower);

    this.#paintShopInterior(context, stage, left + 8, SHOP_TOP + 1, 64, SHOP_HEIGHT - 2);
    this.#paintGlowFrame(context, left + 7, SHOP_TOP, 66, SHOP_HEIGHT, look.neon);

    const status = cityStageStatus(stage);
    context.fillStyle = ink;
    context.fillRect(left + 7, SIGN_TOP, 66, 18);
    drawNeonText(context, look.name, left + 40 - (textWidth(look.name) >> 1), SIGN_TOP + 3, look.neon);
    drawText(context, status, left + 40 - (textWidth(status) >> 1), SIGN_TOP + 11, mix(look.neon, ink, 0.25));
  }

  #paintShopInterior(
    context: CanvasRenderingContext2D,
    stage: CityStage,
    x: number,
    y: number,
    width: number,
    height: number,
  ): void {
    const neon = this.#theme.districts[stage].neon;
    const dim = mix(neon, '#000000', 0.55);
    const floor = y + height;
    const right = x + width;
    context.fillStyle = mix(neon, this.#theme.ink, 0.85);
    context.fillRect(x, y, width, height);
    context.fillStyle = mix(neon, this.#theme.ink, 0.7);
    context.fillRect(x, floor - 3, width, 3);
    if (stage === 'research') {
      for (let screen = 0; screen < 3; screen++) {
        const screenX = right - 52 + screen * 17;
        this.#paintGlowFrame(context, screenX, y + 4, 14, 10, neon);
        context.fillStyle = dim;
        for (let line = 0; line < 3; line++)
          context.fillRect(screenX + 2, y + 6 + line * 3, 6 + ((screen + line) % 3) * 2, 1);
      }
      context.fillRect(right - 52, floor - 12, 48, 2);
      context.fillRect(right - 52, floor - 7, 48, 2);
    } else if (stage === 'execute') {
      for (let rack = 0; rack < 2; rack++) {
        context.fillStyle = '#0a0a12';
        context.fillRect(right - 30 + rack * 13, y + 3, 10, height - 6);
        this.#paintGlowFrame(context, right - 30 + rack * 13, y + 3, 10, height - 6, dim);
      }
      context.fillStyle = dim;
      context.fillRect(right - 58, floor - 10, 22, 2);
      this.#paintGlowFrame(context, right - 56, floor - 20, 16, 9, neon);
    } else if (stage === 'delegate') {
      for (let pad = 0; pad < 2; pad++) {
        context.fillStyle = dim;
        context.fillRect(right - 56 + pad * 26, floor - 5, 22, 2);
        drawNeonText(context, 'H', right - 46 + pad * 26, y + 5, neon);
      }
    } else if (stage === 'plan') {
      context.fillStyle = '#d8e0e8';
      context.fillRect(right - 50, y + 4, 34, 15);
      context.fillStyle = dim;
      context.fillRect(right - 46, y + 8, 8, 1);
      context.fillRect(right - 38, y + 8, 1, 6);
      context.fillRect(right - 38, y + 13, 10, 1);
      context.fillRect(right - 30, y + 7, 6, 4);
    } else if (stage === 'waiting') {
      context.fillStyle = dim;
      context.fillRect(right - 54, floor - 9, 30, 2);
      context.fillRect(right - 52, floor - 7, 1, 4);
      context.fillRect(right - 27, floor - 7, 1, 4);
      context.strokeStyle = neon;
      context.strokeRect(right - 17.5, y + 4.5, 10, 10);
      context.fillStyle = neon;
      context.fillRect(right - 12, y + 6, 1, 4);
      context.fillRect(right - 12, y + 9, 3, 1);
    } else if (stage === 'inactive') {
      this.#paintPoolInterior(context, neon, dim, x, y, right, floor);
    } else {
      context.fillStyle = dim;
      context.fillRect(right - 58, floor - 12, 40, 3);
      context.fillRect(right - 58, floor - 9, 2, 6);
      context.fillStyle = '#1a1a26';
      context.fillRect(right - 14, floor - 22, 10, 19);
      context.fillStyle = neon;
      context.fillRect(right - 12, floor - 18, 6, 2);
      context.fillStyle = '#ffffff';
      context.fillRect(right - 40, floor - 14, 2, 2);
      context.fillRect(right - 30, floor - 14, 2, 2);
    }
  }

  /** The pool club's shop: a strip of water with a ladder, a lounger and a parasol in the district's colour. */
  #paintPoolInterior(
    context: CanvasRenderingContext2D,
    neon: string,
    dim: string,
    x: number,
    y: number,
    right: number,
    floor: number,
  ): void {
    const water = STREET_POOL_WATER;
    const waterWidth = water.right - water.left;
    context.fillStyle = '#d8e0e8';
    context.fillRect(water.left, water.top - 1, waterWidth, 1);
    context.fillStyle = mix(neon, this.#theme.ink, 0.35);
    context.fillRect(water.left, water.top, waterWidth, water.bottom - water.top);
    context.fillStyle = mix(neon, '#ffffff', 0.35);
    for (let lane = 0; lane < 2; lane++) context.fillRect(water.left + 2, water.top + 3 + lane * 3, waterWidth - 4, 1);
    context.fillStyle = '#d8e0e8';
    context.fillRect(x + 38, floor - 17, 1, 6);
    context.fillRect(x + 41, floor - 17, 1, 6);
    context.fillRect(x + 38, floor - 15, 4, 1);
    context.fillStyle = dim;
    context.fillRect(right - 17, floor - 6, 12, 2);
    context.fillRect(right - 6, floor - 10, 2, 5);
    context.fillRect(right - 16, floor - 4, 1, 2);
    context.fillStyle = neon;
    context.fillRect(right - 18, y + 4, 14, 2);
    context.fillRect(right - 15, y + 2, 8, 2);
    context.fillStyle = dim;
    context.fillRect(right - 11, y + 6, 1, 14);
  }

  #paintStreet(context: CanvasRenderingContext2D): void {
    const { street } = this.#theme;
    const { left, right } = this.#bounds;
    const width = right - left;
    const firstTile = left - (((left % 12) + 12) % 12);
    const firstDash = left - (((left % 16) + 16) % 16);
    context.fillStyle = street.sidewalk;
    context.fillRect(left, STREET_TOP, width, ROAD_TOP - STREET_TOP);
    context.fillStyle = mix(street.sidewalk, '#000000', 0.3);
    for (let x = firstTile; x < right; x += 12) context.fillRect(x, STREET_TOP, 1, ROAD_TOP - STREET_TOP);
    context.fillStyle = street.road;
    context.fillRect(left, ROAD_TOP, width, CITY_HEIGHT - ROAD_TOP);
    context.fillStyle = street.roadLine;
    for (let x = firstDash; x < right; x += 16) context.fillRect(x, 255, 8, 1);
    context.globalAlpha = 0.25;
    for (let tile = Math.floor(left / CITY_WIDTH); tile * CITY_WIDTH < right; tile++) {
      const random = seededRandom(5 + tile * 31);
      for (let puddle = 0; puddle < PUDDLES_PER_STREET; puddle++) {
        context.fillStyle = random() > 0.5 ? street.puddle : street.roadLine;
        context.fillRect(
          tile * CITY_WIDTH + Math.floor(random() * CITY_WIDTH),
          244 + Math.floor(random() * 22),
          10 + Math.floor(random() * 14),
          1,
        );
      }
    }
    context.globalAlpha = 1;
  }

  #paintCars(context: CanvasRenderingContext2D, cars: readonly Car[], step: number): void {
    const { traffic } = this.#theme;
    for (const car of cars) {
      car.x += car.speed * step;
      if (car.speed > 0 && car.x > this.#bounds.right + 20) car.x = this.#bounds.left - 20;
      if (car.speed < 0 && car.x < this.#bounds.left - 20) car.x = this.#bounds.right + 20;
      const x = Math.round(car.x);
      const isGoingRight = car.speed > 0;
      context.fillStyle = traffic.body;
      context.fillRect(x, car.y, car.width, car.height);
      context.fillStyle = traffic.head;
      context.fillRect(isGoingRight ? x + car.width : x - 1, car.y + 1, 1, 1);
      context.fillStyle = traffic.tail;
      context.fillRect(isGoingRight ? x - 1 : x + car.width, car.y + 1, 1, 1);
      if (car.trail) {
        context.globalAlpha = 0.25;
        context.fillRect(isGoingRight ? x - 8 : x + car.width, car.y + 1, 8, 1);
        context.globalAlpha = 1;
      }
    }
  }

  #paintShopEffect(context: CanvasRenderingContext2D, stage: CityStage, x: number, y: number, seconds: number): void {
    const neon = this.#theme.districts[stage].neon;
    const frame = Math.floor(seconds * 12);
    if (stage === 'research') {
      context.fillStyle = mix(neon, '#ffffff', 0.5);
      for (let screen = 0; screen < 3; screen++)
        context.fillRect(x + screen * 17 + 2 + ((frame + screen * 3) % 10), y, 1, 1);
    } else if (stage === 'execute') {
      for (let led = 0; led < 6; led++) {
        context.fillStyle = (frame * 7 + led * 13) % 5 === 0 ? '#ffffff' : (frame + led) % 3 ? neon : this.#theme.ink;
        context.fillRect(x + 22 + (led % 2) * 13, y + 2 + Math.floor(led / 2) * 5, 2, 1);
      }
      if (frame % 6 < 2) {
        context.fillStyle = '#ffd27a';
        context.fillRect(x + 2 + (frame % 3), y + 10 - (frame % 2), 1, 1);
      }
    } else if (stage === 'delegate') {
      context.globalAlpha = 0.4 + 0.4 * Math.abs(Math.sin(seconds * 3));
      context.fillStyle = neon;
      context.fillRect(x - 4, y + 24, 22, 1);
      context.fillRect(x + 22, y + 24, 22, 1);
      context.globalAlpha = 1;
    } else if (stage === 'plan') {
      if (frame % 8 < 6) {
        context.fillStyle = mix(neon, '#ffffff', 0.5);
        context.fillRect(x + 6 + (frame % 30), y + 1, 2, 1);
      }
    } else if (stage === 'waiting') {
      if (frame % 12 < 7) drawNeonText(context, '!', x - 6, y + 3, neon);
    } else if (stage === 'inactive') {
      context.fillStyle = 'rgba(255, 255, 255, 0.7)';
      for (let glint = 0; glint < 3; glint++) {
        const drift = (Math.floor(frame / 2) + glint * 13) % 34;
        context.fillRect(x - 8 + drift, y + 20 + (glint % 2) * 3, 2, 1);
      }
    } else {
      context.fillStyle = 'rgba(255, 255, 255, 0.55)';
      for (let puff = 0; puff < 3; puff++) {
        const rise = (frame + puff * 3) % 8;
        context.fillRect(x + 43 + ((rise >> 2) % 2), y + 7 - rise, 1, 1);
      }
    }
  }
}

/** Makes the street scene, for `CityEngine`'s `createScene`. */
export function createStreetScene(theme: CityTheme): StreetScene {
  return new StreetScene(theme);
}
