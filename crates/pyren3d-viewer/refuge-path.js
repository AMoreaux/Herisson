// Intersect the open intervals where the segment is inside each axis range.
// Merely touching a corner or walking along an edge is allowed.
function contact(from, to, rect) {
  let time = -Infinity, leave = 1, axis, edge;
  for (let i = 0; i < 2; i++) {
    const delta = to[i] - from[i];
    if (!delta) {
      if (from[i] <= rect[i] || from[i] >= rect[i + 2]) return null;
      continue;
    }
    const near = delta > 0 ? rect[i] : rect[i + 2];
    const far = delta > 0 ? rect[i + 2] : rect[i];
    const enter = (near - from[i]) / delta;
    if (enter > time) {
      time = enter;
      axis = i;
      edge = near;
    }
    leave = Math.min(leave, (far - from[i]) / delta);
  }
  return time >= 0 && time < leave ? { time, axis, edge } : null;
}

// Metres in the room's XY plane. Rectangles already include walking clearance.
export function floorPlan(bounds, barriers) {
  const [left, bottom, right, top] = bounds;
  function free([x, y]) {
    return x >= left && x <= right && y >= bottom && y <= top
      && !barriers.some(([x0, y0, x1, y1]) => x > x0 && x < x1 && y > y0 && y < y1);
  }

  function move(from, [dx, dy]) {
    const to = [
      Math.max(left, Math.min(right, from[0] + dx)),
      Math.max(bottom, Math.min(top, from[1] + dy)),
    ];
    // Clip only the blocked component. Recheck the slide against nearby furniture.
    for (;;) {
      let first = null;
      for (const rect of barriers) {
        const hit = contact(from, to, rect);
        if (hit && (!first || hit.time < first.time)) first = hit;
      }
      if (!first) return to;
      to[first.axis] = first.edge;
    }
  }

  const corners = barriers.flatMap(([x0, y0, x1, y1]) =>
    [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]).filter(free);
  const visible = (a, b) => !barriers.some(rect => contact(a, b, rect));

  function route(from, to) {
    if (!free(from) || !free(to)) return [];
    if (visible(from, to)) return [to];
    // The shortest path around furniture turns only at exposed corners.
    // Dijkstra on this small visibility graph avoids a grid and grid snapping.
    const points = [from, to, ...corners];
    const distance = points.map(() => Infinity);
    const previous = [], visited = [];
    distance[0] = 0;
    for (;;) {
      let best = Infinity, next;
      for (let i = 0; i < points.length; i++) {
        if (!visited[i] && distance[i] < best) {
          best = distance[i];
          next = i;
        }
      }
      if (next === undefined) return [];
      if (next === 1) {
        const path = [];
        for (let i = next; i !== 0; i = previous[i]) path.push(points[i]);
        return path.reverse();
      }
      visited[next] = true;
      const a = points[next];
      for (let i = 0; i < points.length; i++) {
        if (visited[i]) continue;
        const b = points[i];
        const cost = best + Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (cost < distance[i] && visible(a, b)) {
          distance[i] = cost;
          previous[i] = next;
        }
      }
    }
  }

  return { free, move, route, visible };
}
