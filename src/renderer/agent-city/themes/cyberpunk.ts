import type { CityTheme } from '../city-theme';

/** A rainy neon street at night. */
export const CYBERPUNK_THEME: CityTheme = {
  id: 'cyberpunk',
  sky: ['#04010c', '#0f0326', '#2a0a4a', '#5a0f5e'],
  stars: true,
  moon: { body: '#ff2e88', halo: '#6a1250' },
  skyline: { far: '#160c30', mid: '#1f1142' },
  building: {
    body: '#120a28',
    edge: '#2e1a5c',
    windowDark: '#0e0820',
    windowsLit: ['#00f0ff', '#ff2e88', '#ffe600', '#8a5cff'],
    litShare: 0.38,
  },
  street: { sidewalk: '#150d2a', road: '#07040f', roadLine: '#ff2e88', puddle: '#00f0ff' },
  rain: { drops: 80, colour: '#5d7bff' },
  traffic: { body: '#2b1d52', head: '#00f0ff', tail: '#ff2e88' },
  billboard: { text: 'CLAUDE//CITY', neon: '#ff2e88' },
  ink: '#05020a',
  frame: { border: '#2a1a50', glow: 'rgba(255, 46, 136, 0.18)', scanlines: true },
  agent: {
    hues: ['#00f0ff', '#ff2e88', '#ffe600', '#b6ff00', '#ff7a00', '#c08bff', '#4dffd2'],
    coatBase: '#1a1033',
    skin: '#f2c6a0',
  },
  context: { track: '#2b1d52', fill: '#4dffd2', high: '#ff2e88' },
  districts: {
    research: { name: 'DATA ARCHIVE', tower: 'NET', neon: '#00f0ff' },
    execute: { name: 'EXEC FORGE', tower: 'RUN', neon: '#ff2e88' },
    delegate: { name: 'DRONE PORT', tower: 'SWRM', neon: '#a066ff' },
    plan: { name: 'THINK TANK', tower: 'IDEA', neon: '#5dff9a' },
    waiting: { name: 'NEEDS YOU', tower: 'WAIT', neon: '#ffe600' },
    idle: { name: 'KAFE 24/7', tower: 'CAFE', neon: '#ff8a3d' },
    inactive: { name: 'POOL CLUB', tower: 'SWIM', neon: '#3d7bff' },
  },
  hq: {
    backdrop: '#05020c',
    floor: '#100a22',
    floorLine: '#1a1033',
    wall: '#24154a',
    wallTop: '#3d2477',
    desk: '#2b1d52',
    deskEdge: '#4a2f8a',
    metal: '#1a1036',
    glow: 0.2,
  },
};
