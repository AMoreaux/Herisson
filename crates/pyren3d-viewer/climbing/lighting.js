// The key light is above and to the left, matching the Cycles rock and
// equipment renders. The sun rises across the face in simulated game time.
const clamp = x => Math.max(0, Math.min(1, x));
const smooth = x => clamp(x) ** 2 * (3 - 2 * clamp(x));

export function daylight(state) {
  const hour = state.hour ?? 13;
  const horizon = 7 - Math.abs(hour - 13);
  const day = state.sleeping ? 0 : smooth((horizon + .86) / 1.8);
  const low = 1 - smooth(horizon / 4.5);
  const cloud = clamp(state.surface?.severity ?? 0);
  return {
    darkness: 1 - day,
    gold: low * day * (1 - cloud),
    density: day * (1 - .84 * cloud),
    x: .63 + .52 * low, y: 1.08 - .42 * low,
  };
}

// Rasterise overlapping limbs into one small mask in local centimetres.
// Drawing it once avoids darker joints where two segments meet.
const masks = new WeakMap();
export function castShadow(c, view, rig, light, bag) {
  const { pose: {hip}, neck, head, limbs } = rig;
  const center = view(hip);
  let mask = masks.get(c);
  if (!mask) {
    const canvas = c.canvas.ownerDocument.createElement("canvas");
    canvas.width = canvas.height = 192;
    mask = canvas.getContext("2d");
    masks.set(c, mask);
  }
  mask.setTransform(.5, 0, 0, .5, 96 - center.x * .5, 96 - center.y * .5);
  mask.clearRect(center.x - 192, center.y - 192, 384, 384);
  mask.lineCap = mask.lineJoin = "round";
  mask.strokeStyle = "#141324";
  function cast(width, ...points) {
    mask.beginPath();
    for (const p of points) {
      const q = view({ x: p.x - p.y * light.x, y: 0, z: p.z + p.y * light.y });
      mask.lineTo(q.x, q.y);
    }
    mask.lineWidth = width;
    mask.stroke();
  }
  function shadeContact(p, lift, size) {
    const q = view(p);
    c.save();
    c.translate(q.x + 1.8, q.y + 2.8);
    c.scale(size, size * .72);
    const shade = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    shade.addColorStop(0, "#130e18bf");
    shade.addColorStop(.4, "#19152574");
    shade.addColorStop(1, "#15122200");
    c.globalAlpha *= 1 - clamp(lift);
    c.fillStyle = shade;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
  }
  for (const { shoulder, elbow, grip, root, knee, ankle, toe, handLift, footLift } of limbs) {
    cast(13, shoulder, elbow);
    cast(9, elbow, grip);
    cast(12, grip, { ...grip, z: grip.z + .035 });
    cast(19, root, knee);
    cast(13, knee, ankle);
    cast(12, ankle, toe);
    shadeContact(grip, handLift, 12);
    shadeContact(toe, footLift, 14);
  }
  cast(32, hip, { ...neck, z: neck.z - .09 });
  cast(14, neck, head);
  cast(22, head, { ...head, z: head.z + .035 });
  if (bag) cast(30, { ...hip, y: hip.y - .16, z: hip.z + .12 }, { ...neck, y: neck.y - .20, z: neck.z - .18 });
  c.save();
  const x = center.x - 192, y = center.y - 192;
  c.globalAlpha = .1 + light.density * .36;
  c.drawImage(mask.canvas, x, y, 384, 384);
  c.restore();
}

// Tint the whole scene including the rig. The headlamp follows the gaze
// when climbing. Keep the bed visible at camp and preserve night vision.
export function atmosphere(c, w, h, light, state, rig, project, zoom) {
  c.save();
  if (light.gold > .001) {
    const sun = c.createLinearGradient(0, 0, w * .82, h);
    sun.addColorStop(0, "#ffbd6261");
    sun.addColorStop(.55, "#ffad5012");
    sun.addColorStop(1, "#22365759");
    c.globalAlpha = light.gold;
    c.fillStyle = sun;
    c.fillRect(0, 0, w, h);
  }
  if (light.darkness > .001) {
    const source = state.sleeping ? rig.pose.hip : rig.head;
    const beam = project({ x: source.x + (state.sleeping ? 0 : .46 * rig.look),
      y: 0, z: source.z + (state.sleeping ? -.35 : .35 * rig.pitch - .1) });
    const dark = c.createRadialGradient(beam.x, beam.y, 0, beam.x, beam.y, zoom * 1.68);
    dark.addColorStop(0, state.gear.lamp ? "#fff0bc32" : "#101c3f96");
    dark.addColorStop(.34, state.gear.lamp ? "#13234449" : "#0f1b3eaf");
    dark.addColorStop(.74, "#0b1737bd");
    dark.addColorStop(1, "#060e23e0");
    c.globalAlpha = light.darkness;
    c.fillStyle = dark;
    c.fillRect(0, 0, w, h);
  }
  c.restore();
}
