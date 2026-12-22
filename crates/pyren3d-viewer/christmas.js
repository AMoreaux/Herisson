// Each arrival is measured from the film clock so seeking restores the gifts.
const arrivals = [42, 94, 162, 216];
function ease(x) {
  const u = Math.min(1, Math.max(0, x));
  return u*u*(3-2*u);
}
export function delivery(t) {
  const index = arrivals.findIndex(at => Math.abs(t-at) < 14);
  const local = t - (arrivals[index] ?? t);
  return { index, local, camp: index === 1 || index === 3,
    presence: index < 0 ? 0 : ease((14-Math.abs(local))/6) };
}
