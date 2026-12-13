import { describe, expect, it } from 'vitest';
import { fitCity } from './use-fitted-city';

const sharp = { isUpscaled: false };

describe('fitCity', () => {
  it('scales as far as the street fits whole, then fills the rest of the width, never growing taller', () => {
    expect(fitCity(1440, 1620)).toEqual({ scale: 3, pixelScale: 3, width: 480, height: 270, ...sharp });
    expect(fitCity(1920, 540)).toEqual({ scale: 2, pixelScale: 2, width: 960, height: 270, ...sharp });
    expect(fitCity(1400, 420)).toEqual({ scale: 420 / 270, pixelScale: 2, width: 900, height: 270, ...sharp });
  });

  it('never comes out a pixel short of the street when the width decides the scale', () => {
    for (const width of [481, 483, 485, 496, 1001, 2399, 3997]) {
      expect(fitCity(width, 5000).width, String(width)).toBe(480);
    }
  });

  it('draws sharp pixels at the next whole number of device pixels, up to 6', () => {
    expect(fitCity(1400, 420, 2)).toMatchObject({ pixelScale: 4, isUpscaled: false });
    expect(fitCity(1440, 1620, 2)).toMatchObject({ scale: 3, pixelScale: 6, isUpscaled: false });
  });

  it('says when CSS must enlarge past 6, so pixels stay hard-edged', () => {
    expect(fitCity(4800, 2700)).toMatchObject({ scale: 10, pixelScale: 6, isUpscaled: true });
    expect(fitCity(1650, 950, 2)).toMatchObject({ pixelScale: 6, isUpscaled: true });
  });

  it('keeps the street whole when the height is short, letting the view scroll', () => {
    expect(fitCity(960, 100)).toEqual({ scale: 1, pixelScale: 1, width: 960, height: 270, ...sharp });
  });

  it('shrinks the street to the width in a narrow space', () => {
    expect(fitCity(240, 1000)).toEqual({ scale: 0.5, pixelScale: 1, width: 480, height: 270, ...sharp });
    expect(fitCity(0, 1000)).toEqual({ scale: 0, pixelScale: 1, width: 480, height: 270, ...sharp });
  });
});
