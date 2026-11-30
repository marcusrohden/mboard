import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import type { Preferences } from '../../shared/contract';
import { PlatformState } from './platform-state';
import { buildTrayMenu } from './tray-menu';

function actions() {
  return {
    openWindow: vi.fn(),
    openSettings: vi.fn(),
    chooseFolder: vi.fn(),
    toggleOpenAtLogin: vi.fn(),
    quit: vi.fn(),
  };
}

describe('buildTrayMenu', () => {
  it('lists the items in the spec order, with separators', () => {
    const menu = buildTrayMenu({ openAtLogin: true, notificationsAvailable: null }, actions());
    expect(menu.map((item) => item.label ?? item.type)).toEqual([
      'Open mboard',
      'Settings…',
      'Change board folder…',
      'separator',
      'Open at login',
      'separator',
      'Quit',
    ]);
  });

  it('shows Open at login as a checkbox reflecting the preference', () => {
    const on = buildTrayMenu({ openAtLogin: true, notificationsAvailable: null }, actions());
    const off = buildTrayMenu({ openAtLogin: false, notificationsAvailable: null }, actions());
    expect(on.find((item) => item.label === 'Open at login')).toMatchObject({ type: 'checkbox', checked: true });
    expect(off.find((item) => item.label === 'Open at login')).toMatchObject({ type: 'checkbox', checked: false });
  });

  it('asks for the opposite value when Open at login is clicked', () => {
    const handlers = actions();
    const menu = buildTrayMenu({ openAtLogin: true, notificationsAvailable: null }, handlers);
    menu.find((item) => item.label === 'Open at login')?.click?.();
    expect(handlers.toggleOpenAtLogin).toHaveBeenCalledWith(false);
  });

  it.each<[boolean | null, boolean]>([
    [null, false],
    [true, false],
    [false, true],
  ])('shows "Notifications unavailable" only when notificationsAvailable is false (%s)', (available, shown) => {
    const preferences: Preferences = { openAtLogin: true, notificationsAvailable: available };
    const item = buildTrayMenu(preferences, actions()).find((entry) => entry.label === 'Notifications unavailable');
    expect(item !== undefined).toBe(shown);
    if (item !== undefined) {
      expect(item.enabled).toBe(false);
      expect(item.click).toBeUndefined();
    }
  });

  it('wires Open mboard, Settings, Change board folder and Quit to their actions', () => {
    const handlers = actions();
    const menu = buildTrayMenu({ openAtLogin: true, notificationsAvailable: null }, handlers);
    for (const label of ['Open mboard', 'Settings…', 'Change board folder…', 'Quit']) {
      menu.find((item) => item.label === label)?.click?.();
    }
    expect(handlers.openWindow).toHaveBeenCalledOnce();
    expect(handlers.openSettings).toHaveBeenCalledOnce();
    expect(handlers.chooseFolder).toHaveBeenCalledOnce();
    expect(handlers.quit).toHaveBeenCalledOnce();
  });
});

interface DecodedPng {
  width: number;
  height: number;
  bitDepth: number;
  colourType: number;
  interlaced: boolean;
  rgba: Uint8Array;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const RGBA_BYTES_PER_PIXEL = 4;

function paethPredictor(left: number, above: number, aboveLeft: number): number {
  const estimate = left + above - aboveLeft;
  const toLeft = Math.abs(estimate - left);
  const toAbove = Math.abs(estimate - above);
  const toAboveLeft = Math.abs(estimate - aboveLeft);
  if (toLeft <= toAbove && toLeft <= toAboveLeft) return left;
  return toAbove <= toAboveLeft ? above : aboveLeft;
}

function unfilterScanline(filter: number, line: Buffer, previous: Uint8Array): Uint8Array {
  const current = new Uint8Array(line.length);
  for (let index = 0; index < line.length; index++) {
    const left = index >= RGBA_BYTES_PER_PIXEL ? current[index - RGBA_BYTES_PER_PIXEL]! : 0;
    const above = previous[index]!;
    const aboveLeft = index >= RGBA_BYTES_PER_PIXEL ? previous[index - RGBA_BYTES_PER_PIXEL]! : 0;
    const predictions = [0, left, above, (left + above) >> 1, paethPredictor(left, above, aboveLeft)];
    current[index] = (line[index]! + predictions[filter]!) & 0xff;
  }
  return current;
}

/** Decodes a non-interlaced 8-bit RGBA PNG, the only kind a menu-bar template image here should be. */
function decodePng(png: Buffer): DecodedPng {
  expect(png.subarray(0, PNG_SIGNATURE.length)).toEqual(PNG_SIGNATURE);
  const imageData: Buffer[] = [];
  let header: Buffer | undefined;
  for (let offset = PNG_SIGNATURE.length; offset < png.length; ) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') header = data;
    if (type === 'IDAT') imageData.push(data);
    offset += 12 + length;
  }
  if (header === undefined) throw new Error('The PNG has no IHDR chunk.');
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const stride = width * RGBA_BYTES_PER_PIXEL;
  const scanlines = inflateSync(Buffer.concat(imageData));
  const rgba = new Uint8Array(stride * height);
  let previous: Uint8Array = new Uint8Array(stride);
  for (let row = 0; row < height; row++) {
    const start = row * (stride + 1);
    previous = unfilterScanline(scanlines[start]!, scanlines.subarray(start + 1, start + 1 + stride), previous);
    rgba.set(previous, row * stride);
  }
  return { width, height, bitDepth: header[8]!, colourType: header[9]!, interlaced: header[12] === 1, rgba };
}

const MENU_BAR_ICONS = [
  { file: 'menu-bar-iconTemplate.png', size: 18 },
  { file: 'menu-bar-iconTemplate@2x.png', size: 36 },
] as const;

async function readMenuBarIcon(file: string): Promise<DecodedPng> {
  return decodePng(await readFile(new URL(file, import.meta.url)));
}

function alphaAt(icon: DecodedPng, x: number, y: number): number {
  return icon.rgba[(y * icon.width + x) * RGBA_BYTES_PER_PIXEL + 3]!;
}

describe('menu bar icon', () => {
  it.each(MENU_BAR_ICONS)('$file is a $size px, 8-bit RGBA PNG', async ({ file, size }) => {
    const icon = await readMenuBarIcon(file);
    expect([icon.width, icon.height, icon.bitDepth, icon.colourType, icon.interlaced]).toEqual([
      size,
      size,
      8,
      6,
      false,
    ]);
  });

  it.each(MENU_BAR_ICONS)('$file is solid black with the shape in the alpha channel', async ({ file }) => {
    const { rgba } = await readMenuBarIcon(file);
    let opaque = 0;
    let transparent = 0;
    for (let offset = 0; offset < rgba.length; offset += RGBA_BYTES_PER_PIXEL) {
      const alpha = rgba[offset + 3]!;
      if (alpha > 0) expect([rgba[offset], rgba[offset + 1], rgba[offset + 2]]).toEqual([0, 0, 0]);
      if (alpha === 255) opaque++;
      if (alpha === 0) transparent++;
    }
    expect(opaque).toBeGreaterThan(0);
    expect(transparent).toBeGreaterThan(0);
  });

  it('draws the 2x rendition as the 1x shape scaled up', async () => {
    const [standard, retina] = await Promise.all(MENU_BAR_ICONS.map(({ file }) => readMenuBarIcon(file)));
    for (let y = 0; y < standard!.height; y++) {
      for (let x = 0; x < standard!.width; x++) {
        const alpha = alphaAt(standard!, x, y);
        if (alpha !== 0 && alpha !== 255) continue;
        const block = [
          alphaAt(retina!, 2 * x, 2 * y),
          alphaAt(retina!, 2 * x + 1, 2 * y),
          alphaAt(retina!, 2 * x, 2 * y + 1),
          alphaAt(retina!, 2 * x + 1, 2 * y + 1),
        ];
        const blockAlpha = block.reduce((sum, value) => sum + value, 0) / block.length;
        expect(blockAlpha > 127, `pixel ${x},${y}`).toBe(alpha === 255);
      }
    }
  });
});

describe('PlatformState', () => {
  it('does not notify preference listeners when nothing changed', () => {
    const state = new PlatformState();
    const listener = vi.fn();
    state.onPreferencesChange(listener);
    state.setOpenAtLogin(false);
    expect(listener).not.toHaveBeenCalled();
  });

  it('replaces a banner entry for the same task rather than duplicating it', () => {
    const state = new PlatformState();
    const first = { taskId: 'a', title: 'A', due: '2026-11-16', overdue: false };
    state.recordDelivery('failed', [first]);
    state.recordDelivery('failed', [{ ...first, overdue: true }]);
    expect(state.reminderBanner()).toEqual([{ ...first, overdue: true }]);
  });

  it('keeps the banner when a later notification is shown', () => {
    const state = new PlatformState();
    state.recordDelivery('failed', [{ taskId: 'a', title: 'A', due: '2026-11-16', overdue: false }]);
    state.recordDelivery('shown', []);
    expect(state.reminderBanner()).toHaveLength(1);
    expect(state.preferences().notificationsAvailable).toBe(true);
  });

  it('returns copies so callers cannot change the banner', () => {
    const state = new PlatformState();
    state.recordDelivery('failed', [{ taskId: 'a', title: 'A', due: '2026-11-16', overdue: false }]);
    state.reminderBanner().pop();
    expect(state.reminderBanner()).toHaveLength(1);
  });
});
