import { mix } from './colour';

/** A 3×5 pixel font: each glyph is 15 bits, row by row. Letters are drawn in capitals. */
const GLYPHS: Readonly<Record<string, string>> = {
  A: '010101111101101',
  B: '110101110101110',
  C: '011100100100011',
  D: '110101101101110',
  E: '111100110100111',
  F: '111100110100100',
  G: '011100101101011',
  H: '101101111101101',
  I: '111010010010111',
  J: '001001001101010',
  K: '101101110101101',
  L: '100100100100111',
  M: '101111111101101',
  N: '110101101101101',
  O: '010101101101010',
  P: '110101110100100',
  Q: '010101101110011',
  R: '110101110101101',
  S: '011100010001110',
  T: '111010010010010',
  U: '101101101101111',
  V: '101101101101010',
  W: '101101111111101',
  X: '101101010101101',
  Y: '101101010010010',
  Z: '111001010100111',
  '0': '111101101101111',
  '1': '010110010010111',
  '2': '110001010100111',
  '3': '110001010001110',
  '4': '101101111001001',
  '5': '111100110001110',
  '6': '011100111101111',
  '7': '111001010010010',
  '8': '111101111101111',
  '9': '111101111001110',
  ' ': '000000000000000',
  '-': '000000111000000',
  _: '000000000000111',
  '/': '001001010100100',
  '.': '000000000000010',
  ':': '000010000010000',
  '!': '010010010000010',
  '?': '110001010000010',
  '(': '010100100100010',
  '+': '000010111010000',
  ')': '010001001001010',
  '>': '100010001010100',
  '%': '101001010100101',
  '#': '101111101111101',
};

/** Height of a line of text, in pixels. */
export const GLYPH_HEIGHT = 5;

/** The text in capitals with only the characters the font can draw. */
export function drawableText(text: string): string {
  return [...text.toUpperCase()].filter((character) => character in GLYPHS).join('');
}

/** Width in pixels of `text` once made drawable. */
export function textWidth(text: string): number {
  const length = drawableText(text).length;
  return length === 0 ? 0 : length * 4 - 1;
}

/** Draws `text` with its top-left corner at `x`, `y`. */
export function drawText(context: CanvasRenderingContext2D, text: string, x: number, y: number, colour: string): void {
  context.fillStyle = colour;
  [...drawableText(text)].forEach((character, index) => {
    const bits = GLYPHS[character] ?? '';
    for (let bit = 0; bit < bits.length; bit++) {
      if (bits[bit] === '1') context.fillRect(x + index * 4 + (bit % 3), y + Math.floor(bit / 3), 1, 1);
    }
  });
}

/** Draws `text` as a neon tube: a soft halo in `colour` around a brighter core. */
export function drawNeonText(
  context: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  colour: string,
): void {
  context.globalAlpha = 0.3;
  for (const [dx, dy] of [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ] as const) {
    drawText(context, text, x + dx, y + dy, colour);
  }
  context.globalAlpha = 1;
  drawText(context, text, x, y, mix(colour, '#ffffff', 0.45));
}
