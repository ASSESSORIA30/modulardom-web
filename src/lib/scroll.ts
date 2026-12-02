import type Lenis from 'lenis';

/** the page's Lenis instance, when smooth scrolling is on */
let instance: Lenis | null = null;
export const setLenis = (l: Lenis | null) => {
  instance = l;
};

export function scrollToY(y: number, duration = 1.8) {
  if (instance) instance.scrollTo(y, { duration, easing: (t) => 1 - Math.pow(1 - t, 4) });
  else window.scrollTo({ top: y, behavior: 'smooth' });
}

/**
 * Lenis eases the wheel on its way to the page. A tour that follows the scroll exactly wants the
 * page's own scrolling instead (the trackpad's and the phone's momentum stay; nothing is added on top).
 */
export function setWheelSmoothing(on: boolean) {
  if (!instance || instance.options.smoothWheel === on) return;
  instance.options.smoothWheel = on;
  // stop any easing still under way, where it is, so the two never fight
  if (!on) instance.scrollTo(window.scrollY, { immediate: true, force: true });
}

export function stopScroll(stop: boolean) {
  if (instance) (stop ? instance.stop() : instance.start());
  document.documentElement.style.overflow = stop ? 'hidden' : '';
}
