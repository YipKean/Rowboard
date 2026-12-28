// The Ngau calculator tab pill: the edge in front races ahead on a stiff
// spring and the edge behind follows on a looser one, so the pill stretches
// toward its new place and settles with a small bounce.
export const LEADING_EDGE  = { mass: 0.7, tension: 340, friction: 24 };
export const TRAILING_EDGE = { mass: 1.35, tension: 200, friction: 22 };
/** The narrowest the pill gets, as a share of one place. */
export const MIN_STRETCH   = 0.8;
