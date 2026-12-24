// Match sun.rs::solar_position at Aneto for the shared scene clock.
// At -2 degrees the direct daylight term in ambient_at reaches one half.
// Compare the sine of the elevation to avoid computing azimuth or acos.
const rad = Math.PI / 180;
const latitude = 42.6311 * rad;
const longitude = 0.6567;
const threshold = Math.sin(-2 * rad);

export function daylight(scene) {
  const ms = scene.getTime();
  const t = (ms / 86400000 - 10957.5) / 36525;
  const l = ((280.46646 + t * (36000.76983 + t * 0.0003032)) % 360) * rad;
  const m = (357.52911 + t * (35999.05029 - 0.0001537 * t)) * rad;
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const c = Math.sin(m) * (1.914602 - t * (0.004817 + 0.000014 * t))
    + Math.sin(2 * m) * (0.019993 - 0.000101 * t) + Math.sin(3 * m) * 0.000289;
  const omega = (125.04 - 1934.136 * t) * rad;
  const apparent = l + (c - 0.00569 - 0.00478 * Math.sin(omega)) * rad;
  const tilt = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const eps = (tilt + 0.00256 * Math.cos(omega)) * rad;
  const dec = Math.asin(Math.sin(eps) * Math.sin(apparent));
  const y = Math.tan(eps / 2) ** 2;
  const correction = y * Math.sin(2 * l) - 2 * e * Math.sin(m)
    + 4 * e * y * Math.sin(m) * Math.cos(2 * l)
    - 0.5 * y * y * Math.sin(4 * l) - 1.25 * e * e * Math.sin(2 * m);
  const hour = ((ms / 240000) % 360 + longitude - 180) * rad + correction;
  return Math.sin(latitude) * Math.sin(dec) + Math.cos(latitude) * Math.cos(dec) * Math.cos(hour) >= threshold;
}
