// The way in on a day with a theme: everything it needs, loaded as one.
import { play } from "./scene.js";
import site from "./site.js";
import { parts } from "./holiday.js";

Object.assign(parts, { play, site });
