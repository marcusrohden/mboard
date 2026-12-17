import type { CityTheme } from '../city-theme';

/** A calm slate-blue night lit in soft violet, teal, amber and rose: clean glowing panels rather than harsh neon. */
export const PASTEL_NIGHT_THEME: CityTheme = {
  id: 'pastel-night',
  sky: ['#12131c', '#171925', '#1d2031', '#272a42'],
  stars: true,
  moon: { body: '#b3a0ff', halo: '#35315a' },
  skyline: { far: '#1a1c2b', mid: '#1f2234' },
  building: {
    body: '#23263a',
    edge: '#3a3e5a',
    windowDark: '#1a1c2b',
    windowsLit: ['#9d84f5', '#66d2d8', '#eab868', '#ef86a3'],
    litShare: 0.3,
  },
  street: { sidewalk: '#262a40', road: '#171825', roadLine: '#9d84f5', puddle: '#66d2d8' },
  rain: { drops: 45, colour: '#6f78a8' },
  traffic: { body: '#33375a', head: '#8fe6ea', tail: '#ef86a3' },
  billboard: { text: 'CLAUDE//CITY', neon: '#9d84f5' },
  ink: '#14151f',
  frame: { border: '#3a3e5a', glow: 'rgba(157, 132, 245, 0.16)', scanlines: false },
  agent: {
    hues: ['#9d84f5', '#66d2d8', '#eab868', '#ef86a3', '#86dcae', '#f3a07e', '#c2b4ff'],
    coatBase: '#23263a',
    skin: '#f0c9a6',
  },
  context: { track: '#33375a', fill: '#86dcae', high: '#eab868' },
  districts: {
    research: { name: 'DATA ARCHIVE', tower: 'NET', neon: '#66d2d8' },
    execute: { name: 'EXEC FORGE', tower: 'RUN', neon: '#ef86a3' },
    delegate: { name: 'DRONE PORT', tower: 'SWRM', neon: '#9d84f5' },
    plan: { name: 'THINK TANK', tower: 'IDEA', neon: '#86dcae' },
    waiting: { name: 'NEEDS YOU', tower: 'WAIT', neon: '#eab868' },
    idle: { name: 'KAFE 24/7', tower: 'CAFE', neon: '#f3a07e' },
    inactive: { name: 'POOL CLUB', tower: 'SWIM', neon: '#7aa7f5' },
  },
  hq: {
    backdrop: '#0e0f17',
    floor: '#1b1e2e',
    floorLine: '#23273b',
    wall: '#2c3048',
    wallTop: '#454a6b',
    desk: '#33375a',
    deskEdge: '#4a5078',
    metal: '#262a40',
    glow: 0.14,
  },
};
