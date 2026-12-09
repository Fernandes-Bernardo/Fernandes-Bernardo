// The banner variations. Each module exports build(theme) → SVG text.
import * as mission from './mission.mjs';
import * as xdrive from './xdrive.mjs';

const VARIATIONS = { mission, xdrive };

export const CHOSEN = 'mission';
export const BANNERS = Object.keys(VARIATIONS);
export const buildBanner = (id, theme) => VARIATIONS[id].build(theme);
