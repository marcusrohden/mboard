import { contextPercent, isShareHigh } from '../../domain';
import type { CityTheme } from './city-theme';
import { mix } from './colour';
import { GLYPH_HEIGHT, drawText, textWidth } from './pixel-font';
import type { CanvasFactory } from './pixel-sprites';

const BAR_WIDTH = 8;
const BAR_HEIGHT = 3;
const PADDING = 1;
const WARNING_SIGN = ['00100', '01110', '01010', '11111', '11011'];
const WARNING_SIGN_WIDTH = 5;
const HOURGLASS = ['11111', '01110', '00100', '01110', '11111'];

/** The height of a gauge, in the city's pixels. */
export const CONTEXT_GAUGE_HEIGHT = GLYPH_HEIGHT + PADDING * 2;

/**
 * The context gauge drawn over each agent (ADR 0026): a bar and the percentage of its context window used. Once
 * `isShareHigh` the bar turns to the theme's warning colour and a warning sign stands beside it. Each
 * gauge is drawn once per whole percentage and reused, so the cache holds at most 101.
 */
export class ContextGauges {
  readonly #factory: CanvasFactory;
  readonly #theme: CityTheme;
  readonly #byPercent = new Map<number, HTMLCanvasElement>();
  #hourglass: HTMLCanvasElement | undefined;
  #cannotDraw = false;

  constructor(factory: CanvasFactory, theme: CityTheme) {
    this.#factory = factory;
    this.#theme = theme;
  }

  /** The gauge for `share`, from 0 to 1, or `undefined` where canvases can't be drawn on. */
  gauge(share: number): HTMLCanvasElement | undefined {
    const percent = contextPercent(share);
    if (!this.#byPercent.has(percent) && !this.#cannotDraw) {
      const gauge = this.#paint(percent, isShareHigh(share));
      if (gauge === null) this.#cannotDraw = true;
      else this.#byPercent.set(percent, gauge);
    }
    return this.#byPercent.get(percent);
  }

  /** The hourglass shown beside the gauge of an agent waiting on background work, drawn once. */
  hourglass(): HTMLCanvasElement | undefined {
    if (this.#hourglass === undefined && !this.#cannotDraw) {
      const canvas = this.#factory(WARNING_SIGN_WIDTH + PADDING * 2, CONTEXT_GAUGE_HEIGHT);
      const context = canvas?.getContext('2d');
      if (!canvas || !context) {
        this.#cannotDraw = true;
        return undefined;
      }
      context.fillStyle = 'rgba(5, 2, 10, 0.75)';
      context.fillRect(0, 0, canvas.width, canvas.height);
      this.#paintBitmap(context, HOURGLASS, PADDING, PADDING, mix(this.#theme.context.fill, '#ffffff', 0.35));
      this.#hourglass = canvas;
    }
    return this.#hourglass;
  }

  get size(): number {
    return this.#byPercent.size;
  }

  #paint(percent: number, isHigh: boolean): HTMLCanvasElement | null {
    const { track, fill, high } = this.#theme.context;
    const label = `${percent}%`;
    const signWidth = isHigh ? WARNING_SIGN_WIDTH + PADDING : 0;
    const width = PADDING + signWidth + BAR_WIDTH + PADDING + textWidth(label) + PADDING;
    const canvas = this.#factory(width, CONTEXT_GAUGE_HEIGHT);
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return null;

    context.fillStyle = 'rgba(5, 2, 10, 0.75)';
    context.fillRect(0, 0, width, CONTEXT_GAUGE_HEIGHT);
    if (isHigh) this.#paintBitmap(context, WARNING_SIGN, PADDING, PADDING, high);

    const barLeft = PADDING + signWidth;
    const barTop = Math.floor((CONTEXT_GAUGE_HEIGHT - BAR_HEIGHT) / 2);
    context.fillStyle = track;
    context.fillRect(barLeft, barTop, BAR_WIDTH, BAR_HEIGHT);
    context.fillStyle = isHigh ? high : fill;
    context.fillRect(
      barLeft,
      barTop,
      Math.max(percent > 0 ? 1 : 0, Math.round((BAR_WIDTH * percent) / 100)),
      BAR_HEIGHT,
    );

    const textColour = isHigh ? high : mix(fill, '#ffffff', 0.35);
    drawText(context, label, barLeft + BAR_WIDTH + PADDING, PADDING, textColour);
    return canvas;
  }

  #paintBitmap(
    context: CanvasRenderingContext2D,
    bitmap: readonly string[],
    left: number,
    top: number,
    colour: string,
  ): void {
    context.fillStyle = colour;
    bitmap.forEach((row, y) =>
      [...row].forEach((bit, x) => {
        if (bit === '1') context.fillRect(left + x, top + y, 1, 1);
      }),
    );
  }
}
