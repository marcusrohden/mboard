import { describe, expect, it } from 'vitest';
import { fitCity } from './use-fitted-city';

describe('fitCity', () => {
  it('scales as far as the street fits whole, then fills the rest of the space', () => {
    expect(fitCity(1440, 1620)).toEqual({ scale: 3, pixelScale: 3, width: 480, height: 540 });
    expect(fitCity(1920, 540)).toEqual({ scale: 2, pixelScale: 2, width: 960, height: 270 });
    expect(fitCity(1400, 420)).toEqual({ scale: 420 / 270, pixelScale: 2, width: 900, height: 270 });
  });

  it('draws sharp pixels at the next whole number of device pixels, up to 6', () => {
    expect(fitCity(1400, 420, 2)).toMatchObject({ pixelScale: 4 });
    expect(fitCity(1440, 1620, 2)).toMatchObject({ scale: 3, pixelScale: 6 });
    expect(fitCity(4800, 2700)).toMatchObject({ scale: 10, pixelScale: 6 });
  });

  it('keeps the street whole when the height is short, letting the view scroll', () => {
    expect(fitCity(960, 100)).toEqual({ scale: 1, pixelScale: 1, width: 960, height: 270 });
  });

  it('shrinks the street to the width in a narrow space', () => {
    expect(fitCity(240, 1000)).toEqual({ scale: 0.5, pixelScale: 1, width: 480, height: 270 });
    expect(fitCity(0, 1000)).toEqual({ scale: 0, pixelScale: 1, width: 480, height: 270 });
  });
});
