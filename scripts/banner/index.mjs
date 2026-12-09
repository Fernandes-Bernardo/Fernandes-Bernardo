// The banner variations. Each module exports build(theme) → SVG text.
import * as mission from './mission.mjs';

const VARIATIONS = { mission };

export const CHOSEN = 'mission';
export const BANNERS = Object.keys(VARIATIONS);
export const buildBanner = (id, theme) => VARIATIONS[id].build(theme);
