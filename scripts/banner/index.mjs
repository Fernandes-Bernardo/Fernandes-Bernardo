// The banner variations. Each module exports build(theme) → SVG text.
//   mission  differential robot: dock → pick up a part → deliver → back to the dock
//   xdrive   four omni wheels at 45°: collect three balls, slide into position, shoot
//   slam     three omni wheels (kiwi): explore an unknown field and map it, once
// CHOSEN is the one the README shows; switching is this one line and a rebuild.
import * as mission from './mission.mjs';
import * as xdrive from './xdrive.mjs';
import * as slam from './slam.mjs';

const VARIATIONS = { mission, xdrive, slam };

export const CHOSEN = 'mission';
export const BANNERS = Object.keys(VARIATIONS);
export const buildBanner = (id, theme) => VARIATIONS[id].build(theme);
