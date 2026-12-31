import test from "node:test";
import assert from "node:assert/strict";
import { shelterAmbience, shelterMix } from "./camp-audio.js";
import { stories } from "./parentheses.js";
import { landscapeAmbience, storyFade } from "./landscape-audio.js";
import { perspective, reflections } from "./story-acoustics.js";
import { haltPlayer, haltTheme, scoreFor, scorePlayer } from "./story-score.js";

test("each story has its own playable score with breathing space before the final fade", () => {
  const scores = new Set();
  for (const { id, minutes } of stories) {
    const events = scoreFor(id);
    assert.ok(events.some(e => e.voice === "bow"));
    assert.ok(events.some(e => e.voice !== "bow"));
    assert.equal(events[0].start, 0);
    for (const [i, event] of events.entries()) {
      assert.ok(i === 0 || event.start >= events[i-1].start);
      assert.ok(event.start + event.length < minutes * 60);
      assert.ok(event.note >= 30 && event.note <= 90);
      assert.ok(Math.abs(event.side) <= 1);
    }
    scores.add(JSON.stringify(events));
  }
  assert.equal(scores.size, stories.length);
  assert.ok(scoreFor("orage").every(e => e.voice === "bow" || e.start > 153));
});

test("distance separates the walker from the wind, rock walls isolate the listener", () => {
  const close = perspective({walkerDistance: 4});
  const far = perspective({walkerDistance: 140});
  assert.ok(far.foot < .02 && close.foot === 1);
  assert.ok(far.air > close.air && far.detail < close.detail);
  const passage = perspective({walkerDistance: 140, tunnel: 1});
  assert.equal(passage.outside, 0);
  assert.ok(passage.foot > .5);
  assert.equal(storyFade(null), 1);
  assert.equal(storyFade({dawn: 711}), .5);
  assert.equal(storyFade({dawn: 720}), 0);
  assert.equal(storyFade({dawn: 450, sleepRemaining: 5}), 1);
  assert.equal(storyFade({dawn: 450, sleepRemaining: 1.5}), .5);
  assert.equal(storyFade({dawn: 450, sleepRemaining: 0}), 0);
  assert.equal(storyFade({dawn: 450, sleepRemaining: 9.5, campNight: {dreamRemaining: 1.5}}), .5);
  assert.equal(storyFade({sleepRemaining: 6, campNight: {dreamRemaining: 0}}), 1);
});

function context() {
  const tones = [], buffers = [], gains = [], filters = [];
  function param() {
    return { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {},
      setTargetAtTime(v) { assert.ok(Number.isFinite(v)); this.value = v; } };
  }
  function node() {
    return {
      gain: param(), frequency: param(), detune: param(), pan: param(), Q: param(), playbackRate: param(),
      threshold: param(), ratio: param(), attack: param(), release: param(), knee: param(),
      connect: dest => dest, start(time) { this.begin = time; }, stop(time) { this.end = time; },
    };
  }
  return {
    tones, buffers, gains, filters,
    currentTime: 0, sampleRate: 1000, destination: node(),
    createBuffer(channels, size) {
      const data = Array.from({length: channels}, () => new Float32Array(size));
      return { getChannelData: ch => data[ch] };
    },
    createGain() { const n = node(); gains.push(n); return n; },
    createOscillator() { const n = node(); tones.push(n); return n; },
    createBufferSource() { const n = node(); buffers.push(n); return n; },
    createBiquadFilter() { const n = node(); filters.push(n); return n; }, createStereoPanner: node, createConvolver: node, createDynamicsCompressor: node,
  };
}

test("the first camp birds wait for dawn, answer and never catch up missed songs", () => {
  const ctx = context(), mix = landscapeAmbience(ctx);
  const scene = { adventure: true, altitude: 1900, sun: -4, azimuth: 70, wind: 4, rain: 0 };
  const play = wakeSeconds => mix({ ...scene, wakeSeconds }, .5);
  mix({ ...scene, sun: -14, wakeSeconds: 2.1 }, .5);
  assert.equal(ctx.tones.length, 0);
  mix(null, 0);
  play(0);
  assert.equal(ctx.tones.length, 0);
  play(2.1);
  const first = ctx.tones.length;
  assert.ok(first >= 2 && first <= 5);
  mix(null, 0);
  play(2.1);
  play(9.8);
  assert.equal(ctx.tones.length, first);
  play(10.6);
  assert.ok(ctx.tones.length > first);
  mix(null, 0);
});

test("stereo reflections arrive after the direct sound and decay", () => {
  const impulse = reflections(context());
  assert.notDeepEqual(impulse.getChannelData(0), impulse.getChannelData(1));
  for (const side of [0, 1]) {
    const data = impulse.getChannelData(side);
    assert.ok(data.slice(0, 35).every(x => x === 0));
    assert.ok(data.slice(2400).every(x => Math.abs(x) < .01));
  }
});

test("a meteor has one response, with no pile-up of old notes after seeking", () => {
  const ctx = context();
  const play = scorePlayer(ctx, ctx.destination, "etoiles", new Set());
  play({storySeconds: 77, meteor: false});
  const count = ctx.tones.length;
  assert.ok(count > 0 && count <= 12);
  play({storySeconds: 77.1, meteor: true});
  const responding = ctx.tones.length;
  assert.ok(responding > count);
  play({storySeconds: 77.2, meteor: true});
  assert.equal(ctx.tones.length, responding);
  play({storySeconds: 78, meteor: false});
  play({storySeconds: 84, meteor: true});
  assert.ok(ctx.tones.length > responding);
});

test("seek, pause and exit retire the previous music and steps without affecting exploration", () => {
  const ctx = context(), mix = landscapeAmbience(ctx);
  const scene = { story: "traversee", storySeconds: 2, walking: true, walkerDistance: 6,
    altitude: 1800, sun: 9, azimuth: 80, wind: 4, rain: 0, windPan: 0 };
  mix(scene, .45);
  const previous = ctx.tones.slice();
  assert.ok(previous.length > 0);
  assert.equal(ctx.buffers.length, 2);
  mix(scene, .45);
  assert.equal(ctx.buffers.length, 2);
  mix({...scene, storySeconds: 540}, .45);
  assert.ok(previous.every(n => n.end < .4));
  mix(null, 0);
  assert.ok(ctx.tones.every(n => n.end < .4));
  const count = ctx.tones.length;
  mix({...scene, story: null, storySeconds: null, walking: false}, .45);
  assert.equal(ctx.tones.length, count);
  mix(null, 0);
});

test("the gale, thunderstorm and meadow have room for the landscape alone", () => {
  const score = scoreFor("traversee");
  for (const start of [150, 330, 450]) {
    assert.ok(score.every(e => e.start + e.length <= start || e.start >= start + 30));
  }
});

test("music and footsteps follow the live audio clock", () => {
  const ctx = context(), mix = landscapeAmbience(ctx);
  ctx.currentTime = 1.75;
  mix({ story: "traversee", storySeconds: 2, walking: true, walkerDistance: 6,
    altitude: 1800, sun: 9, azimuth: 80, wind: 4, rain: 0, windPan: 0 }, .45, .65, 1);
  assert.ok(ctx.tones.length > 0);
  assert.ok(ctx.tones.every(tone => tone.begin >= 1.75));
  assert.ok(ctx.buffers[1].begin > 1.75);
  mix(null, 0);
});

test("the three-minute firefly leaves the two flashes and their thunder unscored", () => {
  assert.equal(stories.length, 13);
  assert.equal(stories.some(s => s.id === "vent"), false);
  assert.equal(stories.find(s => s.id === "luciole").minutes, 3);
  assert.ok(scoreFor("luciole").every(e => e.start + e.length < 82 || e.start >= 108));
});

test("the Aneto trio has three independent footfalls and stops one by one", () => {
  const ctx = context(), mix = landscapeAmbience(ctx);
  const scene = { story: "orage", storySeconds: 30, footing:"stone", walking:true,
    walkerDistance:6, altitude:3250, sun:-3, azimuth:90, wind:20, rain:0, windPan:0 };
  const team = [-.6, 0, .6].map((walkerPan, stride) => ({ walkerPan, stride, walkerDistance:6, moving:true }));
  const play = () => mix({...scene, team}, .5);
  play();
  assert.equal(ctx.buffers.length, 4);
  play();
  assert.equal(ctx.buffers.length, 4);
  team[0].moving = false;
  team[0].stride++;
  team[2].stride++;
  play();
  assert.equal(ctx.buffers.length, 5);
  assert.ok(scoreFor("orage").every(e => e.start + e.length < 175 || e.start >= 208));
  mix(null, 0);
});

test("each new film keeps its own timing and translates audio cues after a seek", () => {
  const cues = { noel:12, aube:92, lac:125, retour:156, frontales:115, gypaete:10, goutte:174, eclipse:121, loup:165, automnes:68, braise:86, souffle:105 };
  for (const [story, storySeconds] of Object.entries(cues)) {
    const ctx = context(), mix = landscapeAmbience(ctx);
    const scene = { story, storySeconds, dawn:333, walking:false, walkerDistance:10, altitude:2400, sun:-6, azimuth:99, wind:20, rain:0, windPan:0 };
    mix(scene,.55);
    if(story === "eclipse") assert.equal(storyFade(scene),0);
    else assert.ok(ctx.buffers.length>1 || ctx.tones.length>0,story);
    mix(null,0);
  }
  for(const storySeconds of [115,120,125,130])
    assert.equal(storyFade({story:"eclipse",storySeconds,dawn:360}),0);
  assert.equal(storyFade({story:"eclipse",storySeconds:148,dawn:440}),1);
  assert.equal(perspective({story:"goutte",storySeconds:211}).outside,0);
  assert.equal(perspective({story:"goutte",storySeconds:272}).outside,1);
});

const adventure = {
  adventure: true, walkerDistance: 6, story: null, storySeconds: null,
  altitude: 2050, sun: 12, azimuth: 110, wind: 5, rain: 0, stride: null,
};

test("the walker breathes with the chest and never queues a breath", () => {
  const ctx = context(), mix = landscapeAmbience(ctx);
  mix(adventure, .45);
  const sources = ctx.buffers.length;
  mix({ ...adventure, breath: 1 }, .45);
  const gain = ctx.gains.at(-1).gain;
  const inhale = gain.value;
  assert.ok(inhale > 0);
  mix({ ...adventure, breath: -1 }, .45);
  assert.ok(gain.value > inhale);
  mix(adventure, .45);
  assert.equal(gain.value, 0);
  assert.equal(ctx.buffers.length, sources);
  mix(null, 0);
});

test("the passing hiker has independent contacts and can walk away alone", () => {
  const ctx = context(), mix = landscapeAmbience(ctx);
  const play = (stride, other) => mix({ ...adventure, stride, companion: other == null ? null :
    { adventure: true, walkerDistance: 4, walkerPan: .8, stride: other } }, .45);
  play(0, 1);
  play(0, 1);
  assert.equal(ctx.buffers.length, 3);
  play(null, 0);
  assert.equal(ctx.buffers.length, 4);
  play(null, null);
  play(0, null);
  assert.equal(ctx.buffers.length, 5);
  mix(null, 0);
});

test("scree strikes once per bounce and loses brightness in the distance without another step", () => {
  const ctx = context(), mix = landscapeAmbience(ctx);
  mix(adventure, .45);
  const strikes = () => ctx.filters.filter(b => b.Q.value === 12);
  const before = strikes().length;
  const hit = (id, distance) => mix({ ...adventure, pebble: [id, distance, -.7, .85] }, .45);
  hit(1, 2);
  hit(1, 2);
  assert.equal(strikes().length, before + 1);
  const near = strikes().at(-1).frequency.value;
  hit(2, 15);
  assert.equal(strikes().length, before + 2);
  assert.ok(strikes().at(-1).frequency.value < near);
  mix(null, 0);
});

test("pole tips click once per rocky contact on the steps bus", () => {
  const ctx = context(), mix = landscapeAmbience(ctx);
  const play = (stride, poleStone) => mix({ ...adventure, stride, footing: "stone", poleStone }, .45);
  const clicks = () => ctx.filters.filter(b => b.Q.value === 16).length;
  play(0, false);
  const before = clicks();
  play(1, true);
  play(1, true);
  play(null, true);
  assert.equal(clicks(), before + 1);
  play(0, true);
  assert.equal(clicks(), before + 2);
  mix(null, 0);
});

test("braking downhill adds a scrape and uphill loads the toe once per contact", () => {
  const ctx = context(), mix = landscapeAmbience(ctx);
  mix(adventure, .45);
  function contact(stride, slopeDeg, extra) {
    const start = ctx.filters.length;
    const scene = { ...adventure, stride, slopeDeg, footing: "stone", ...extra };
    mix(scene, .45);
    mix(scene, .45);
    return ctx.filters.slice(start);
  }
  const scrape = filters => filters.filter(f => f.Q.value === 1.2 && f.frequency.value === 2160);
  assert.equal(scrape(contact(0, -21)).length, 1);
  const climb = contact(1, 21);
  assert.equal(scrape(climb).length, 0);
  assert.equal(climb.filter(f => f.Q.value === 1.1 && f.frequency.value === 580).length, 1);
  assert.equal(scrape(contact(0, -21, { splash: true })).length, 0);
  assert.equal(scrape(contact(1, -21, { grip: true })).length, 0);
  assert.equal(contact(null, -21).length, 0);
  mix(null, 0);
});

test("winter steps separate muffled snow, breaking crust and steel on bare ice", () => {
  function bands(footing, crampons, companion = false) {
    const ctx = context(), mix = landscapeAmbience(ctx);
    mix(adventure, .45);
    const start = ctx.filters.length;
    mix({ ...adventure, footing, crampons, stride: companion ? null : 0,
      companion: companion ? { stride: 0, walkerDistance: 3 } : null }, .45);
    return ctx.filters.slice(start);
  }
  const powder = bands("powder", true);
  assert.ok(powder.length && powder.every(b => b.frequency.value < 1000));
  const crust = bands("crust", true);
  assert.ok(crust.some(b => b.frequency.value === 3650));
  const metal = filters => filters.filter(b => b.Q.value >= 10).length;
  assert.equal(metal(crust), 0);
  assert.equal(metal(bands("ice", false)), 0);
  assert.equal(metal(bands("ice", true)), 2);
  assert.equal(metal(bands("ice", true, true)), 0);
});

test("Aventure follows each contact once and a silent halt still keeps the landscape", () => {
  const ctx = context(), mix = landscapeAmbience(ctx);
  const contact = stride => mix({ ...adventure, stride, footing: "stone" }, .45);
  contact(null);
  assert.equal(ctx.buffers.length, 1);
  contact(0);
  contact(0);
  assert.equal(ctx.buffers.length, 2);
  contact(1);
  contact(null);
  mix({ ...adventure, panorama: true }, .45, 0);
  assert.equal(ctx.buffers.length, 3);
  assert.equal(ctx.tones.length, 0);
  contact(1);
  assert.equal(ctx.buffers.length, 4);
  mix(null, 0);
  assert.ok(ctx.buffers[0].end < .5);
});

test("Aventure chooses playable phrases from the light, weather and surroundings", () => {
  for (const [conditions, story, motif] of [
    [{ ridge: "col", altitude: 2800 }, "traversee", "answer"],
    [{ ridge: "sommet" }, "gypaete", "sky"],
    [{ ridge: "sommet", thunder: true }, "orage", "shadow"],
    [{}, "traversee", "answer"], [{ forest: true }, "automnes", "wood"],
    [{ altitude: 2800 }, "traversee", "frost"], [{ snow: true }, "eclipse", "frost"],
    [{ rain: 1 }, "goutte", "water"], [{ wind: 32 }, "gypaete", "sky"],
    [{ altitude: 1700 }, "souffle", "wood"], [{ forest: true, sun: -12 }, "loup", "wood"],
    [{ altitude: 2800, sun: -12 }, "frontales", "sky"],
    [{ sun: -3, azimuth: 280, rock: true }, "braise", "wood"],
    [{ shore: 0 }, "lac", "water"], [{ shore: 5, sun: -12 }, "songe", "water"],
    [{ sun: -12 }, "etoiles", "sky"], [{ sun: 4 }, "aube", "dawn"],
    [{ sun: -3, azimuth: 280 }, "luciole", "sky"],
    [{ sun: 4, azimuth: 260 }, "retour", "home"], [{ rain: 5, shore: 5 }, "orage", "shadow"],
  ]) {
    const scene = { ...adventure, ...conditions };
    assert.deepEqual(haltTheme(scene), [story, motif]);
    const ctx = context();
    haltPlayer(ctx, ctx.destination, new Set())(scene, 8);
    assert.ok(ctx.tones.length && ctx.tones.every(n => n.begin >= 8));
  }
});

test("a halt uses the audio clock, leaves silence and waits for the next phrase to change theme", () => {
  const ctx = context(), play = haltPlayer(ctx, ctx.destination, new Set());
  play({ ...adventure, shore: 3 }, 40);
  const initial = ctx.tones.length;
  assert.equal(ctx.tones[0].frequency.value, 440 * 2 ** ((40 - 69) / 12));
  const night = { ...adventure, sun: -16 };
  play(night, 40.1);
  assert.equal(ctx.tones.length, initial);
  for (let i = 2; i < 210; i++) play(night, 40 + i / 10);
  const count = ctx.tones.length;
  assert.ok(count > initial);
  const end = Math.max(...ctx.tones.map(t => t.end));
  play(night, end + 11.9);
  assert.equal(ctx.tones.length, count);
  play(night, end + 12.1);
  assert.equal(ctx.tones[count].frequency.value, 440 * 2 ** ((35 - 69) / 12));
  // The next cue of the same night moves on from the first bass note.
  const second = ctx.tones.length;
  play(night, end + 55);
  assert.equal(ctx.tones[second].frequency.value, 440 * 2 ** ((43 - 69) / 12));
});

test("only panorama starts the music, waking cancels the phrase without restarting the wind", () => {
  const ctx = context(), mix = landscapeAmbience(ctx);
  // Above the tree line there is no birdsong to count as a score voice.
  const halt = { ...adventure, altitude: 3000, panorama: true };
  mix(adventure, .45, .3);
  mix({ ...halt, stride: 0 }, .45, .3);
  assert.equal(ctx.tones.length, 0);
  mix(halt, .45, .3);
  const first = ctx.tones.slice();
  assert.ok(first.some(t => t.end > 10));
  ctx.currentTime = 1;
  mix(adventure, .45, .3);
  assert.ok(first.every(t => t.end <= 2));
  ctx.currentTime = 7;
  mix(halt, .45, .3);
  assert.ok(ctx.tones.length > first.length);
  assert.equal(ctx.buffers.filter(b => b.loop).length, 1);
  mix(null, 0);
  assert.ok(ctx.tones.every(t => t.end < 7.5));
});

test("Aventure keeps texture in the phone drone and opens up quiet sounds at rest", () => {
  const drone = { ...adventure, walkerDistance: 43 };
  const above = perspective(drone), rest = perspective({ ...drone, panorama: true });
  assert.ok(above.foot > .2 && above.foot < perspective(adventure).foot);
  assert.ok(rest.detail > above.detail && rest.air < above.air);
  assert.ok(perspective({ ...drone, ridgeGust: 1 }).air > above.air);
  assert.ok(perspective({ ...adventure, walkerDistance: 300 }).foot < .018);
});

test("Aventure lake droplets give way to the lodge and leave no stage in free exploration", () => {
  const ctx = context(), mix = landscapeAmbience(ctx);
  const lake = { ...adventure, shore: 1 };
  mix(lake, 0);
  assert.equal(ctx.buffers.length, 0);
  mix(lake, .45);
  assert.equal(ctx.tones.length, 1);
  mix({ ...lake, indoor: true, shot: "arrival", shotTime: .15, stride: 0, thunder: [5, .8, 0] }, .45);
  assert.equal(ctx.tones.length, 1); // only the lake drop
  assert.ok(ctx.buffers[0].end < .5);
  assert.equal(ctx.buffers.length, 4); // two beds and two short latch contacts without the atlas
  mix({ ...lake, thunder: [5, .8, 0] }, .45);
  assert.equal(ctx.buffers.length, 5);
  assert.equal(ctx.tones.length, 2);
  mix({ ...lake, adventure: false, stride: 1 }, .45);
  assert.equal(ctx.tones.length, 2);
  assert.equal(ctx.buffers.length, 6);
  mix(null, 0);
});

test("the refuge door follows the live animation and never schedules a skipped close", () => {
  const ctx = context(), mix = landscapeAmbience(ctx);
  const play = (shot, shotTime, volume = .45) => mix({ indoor: true, shot, shotTime }, volume);
  play("arrival", 0);
  play("arrival", .16);
  play("arrival", .16);
  assert.equal(ctx.buffers.length, 3);
  play(null);
  ctx.currentTime = 3;
  play(null);
  assert.equal(ctx.buffers.length, 3);
  play("departure", 4.3);
  play("departure", 4.55);
  play("departure", 7.16);
  play("departure", 7.16);
  assert.equal(ctx.buffers.length, 6);
  play("arrival", .16, 0);
  play("arrival", .16);
  play("arrival", 3.5);
  assert.equal(ctx.buffers.length, 7); // resumed bed only
  mix(null, 0);
});

test("indoor contacts use actual travel, suppress jumps and reset on pause, menus and mute", () => {
  const ctx = context(), levels = {}, mix = landscapeAmbience(ctx, levels);
  const walk = (time, y, yaw = 0, volume = .45) => {
    ctx.currentTime = time;
    mix({ indoor: true, listener: y == null ? null : { position: [0, y], yaw } }, volume);
  };
  walk(0, -3.15);
  walk(.16, -3.15, Math.PI);
  assert.equal(ctx.buffers.length, 1);
  walk(.32, -2.68);
  assert.equal(ctx.buffers.length, 3); // heel and sole on the mat
  const mat = ctx.filters.at(-1).frequency.value;
  walk(.48, -2.23);
  walk(.64, -1.68);
  assert.equal(ctx.buffers.length, 5);
  assert.ok(ctx.filters.at(-1).frequency.value > mat);
  walk(.8, null);
  walk(.96, -.4);
  walk(1.12, 3);
  walk(2, 2);
  levels.steps = 0;
  walk(2.16, 1.4);
  walk(2.32, .8);
  assert.equal(ctx.buffers.length, 5);
  levels.steps = 1;
  walk(2.48, .8, 0, 0);
  assert.equal(ctx.gains[0].gain.value, 0);
  walk(2.64, 0);
  assert.equal(ctx.buffers.length, 6);
  walk(2.8, .51);
  assert.equal(ctx.buffers.length, 8);
  mix(null, 0);
});

test("guided steps follow the entrance mat, slate floor and timber staircase", () => {
  function footfalls(hut,x=0) {
    const ctx = context(), mix = landscapeAmbience(ctx);
    const step = (t, y) => {
      ctx.currentTime = t;
      mix({ indoor: true, hut, listener: { position: [x, y], yaw: 0 } }, .45);
      return ctx.filters.at(-1).frequency.value;
    };
    step(0, -3.15);
    const mat = step(.16, -2.57);
    step(.32, -1.99);
    const floor = step(.48, -1.41);
    mix(null, 0);
    return { mat, floor };
  }
  const slate = footfalls("refuge:way/1190012180");
  const tile = footfalls("refuge:way/390374444");
  const stairs = footfalls("refuge:way/220270171",3);
  assert.deepEqual(slate,tile);
  assert.equal(footfalls("refuge:way/326817179",3).mat,stairs.mat);
  assert.equal(footfalls("refuge:way/63820853",3).mat,tile.floor);
  assert.ok(tile.mat < stairs.mat && stairs.mat < slate.floor);
});

const camp = {
  depth: 1, wind: 13, gust: 26, headwind: 0, pan: -.5, rain: 0,
  tarp: false, altitude: 1780, forest: false, snow: false,
};

test("canvas follows the shower, gusts, shelter and exposure of the actual pitch", () => {
  const sound = (changes, t = 0) => shelterMix({ ...camp, ...changes }, t);
  const dry = sound({}), drizzle = sound({ rain: .2 }), storm = sound({ rain: 9 });
  assert.equal(dry.taps + dry.patter, 0);
  assert.ok(drizzle.taps > 0 && drizzle.taps < storm.taps);
  assert.equal(drizzle.patter, 0);
  assert.ok(storm.patter > 0);
  assert.ok(dry.call > 0 && !storm.call && !sound({ altitude: 2900 }).call);
  assert.ok(sound({ tarp: true }).air > dry.air);
  assert.ok(sound({ forest: true }).air < dry.air);
  assert.ok(sound({ headwind: 1 }).air > sound({ headwind: -1 }).air);
  assert.ok(sound({ gust: 46 }).flutter > dry.flutter);
  assert.equal(sound({ wind: 0, gust: 0 }).flutter, 0);
  assert.ok(perspective({ campNight: camp }).outside < perspective({ campNight: { ...camp, tarp: true } }).outside);
  assert.equal(perspective({ campNight: { ...camp, depth: 0 } }).outside, 1);
});

test("distant calls wait for a quiet valley and the canvas fades before wake-up", () => {
  const ctx = context(), play = shelterAmbience(ctx);
  const scene = { campNight: camp, sleepRemaining: 93 };
  play(scene, .5, {});
  const master = ctx.gains[0].gain;
  assert.equal(master.value, .5);
  assert.equal(ctx.tones.length, 0);
  ctx.currentTime = 12;
  play(scene, .5);
  assert.equal(ctx.tones.length, 4);
  ctx.currentTime = 92;
  play({ ...scene, sleepRemaining: 1.5 }, .5);
  assert.equal(master.value, .25);
  assert.equal(ctx.tones.length, 8);
  play({ ...scene, sleepRemaining: 0 }, .5);
  assert.equal(master.value, 0);
  play(null, 0);
  assert.ok(ctx.buffers.every(b => b.end <= 92.4));
});

test("wet canvas carries across a dry dream and stops on mute, pause or waking", () => {
  const ctx = context(), play = landscapeAmbience(ctx);
  const night = { adventure: true, sun: -20, wind: 10, rain: 0, altitude: 1780, sleepRemaining: 100,
    campNight: { ...camp, rain: 4 } };
  const dream = { ...night, story: "aube", dawn: 420, storySeconds: 54, sun: 7 };
  play(night, .5);
  const loops = () => ctx.buffers.filter(b => b.loop && b.buffer.getChannelData(0).length !== 4000);
  const rain = loops();
  assert.equal(rain.length, 2);
  for (const { buffer } of rain) {
    const l = buffer.getChannelData(0), r = buffer.getChannelData(1);
    assert.ok(l.every(Number.isFinite) && r.every(Number.isFinite));
    assert.ok(l.some((v, i) => Math.abs(v - r[i]) > .01));
  }
  play(dream, .5);
  play(night, .5);
  assert.equal(loops().length, 2);
  assert.ok(rain.every(b => b.end === undefined));
  play(dream, .5, .65, 0);
  assert.ok(rain.every(b => b.end < .4));
  play(night, .5);
  assert.equal(loops()[2].buffer, rain[0].buffer);
  play(null, 0);
  assert.ok(loops().every(b => b.end < .4));
  play(night, .5);
  play({ ...night, campNight: null, wakeSeconds: 0 }, .5);
  assert.ok(loops().every(b => b.end < .4));
  play({ ...night, campNight: null, rain: 10 }, .5);
  assert.equal(loops().length, 6);
  play(null, 0);
});

test("zip teeth sound only while the tent slider is moving", () => {
  const ctx = context(), play = landscapeAmbience(ctx);
  const scene = { adventure: true, altitude: 1900, sun: 7, azimuth: 70, wind: 4, rain: 0 };
  const sample = (wakeSeconds, zip) => play({ ...scene, wakeSeconds, zip }, .45);
  sample(8, null);
  const before = ctx.buffers.length;
  sample(8.1, 0);
  assert.equal(ctx.buffers.length, before);
  sample(8.2, .15);
  assert.equal(ctx.buffers.length, before + 1);
  assert.ok(ctx.buffers.at(-1).end <= .13);
  sample(8.2, .15);
  sample(9.8, 1);
  sample(10, null);
  assert.equal(ctx.buffers.length, before + 1);
  play(null, 0);
});

test("seeking into a howl resumes the active voices without replaying the pack", () => {
  const ctx = context(), mix = landscapeAmbience(ctx);
  mix({story:"loup",storySeconds:171,dawn:684,wind:4,windPan:0,altitude:2200,sun:-12,rain:0},.5);
  const calls = ctx.buffers.filter(b => b.buffer?.getChannelData(0).length > 4100);
  assert.deepEqual(calls.map(b=>b.buffer.getChannelData(0).length),[4700,4800]);
  for (const b of calls) {
    const data=b.buffer.getChannelData(0);
    assert.ok(data.every(Number.isFinite) && Math.max(...data)>.02);
  }
  mix(null,0);
});

test("the ridge falls quiet, then the score leaves room for wings, howls and fire", () => {
  for (const [story, end] of [["gypaete",230], ["loup",148], ["braise",171]]) {
    assert.ok(scoreFor(story).every(note => note.start + note.length < end), story);
  }
  for (let t = 115; t <= 130; t += .25) {
    assert.equal(storyFade({story:"eclipse",storySeconds:t,dawn:t*3}),0);
  }
  assert.ok(scoreFor("goutte").some(note => note.start > 285));
});

test("wet contacts, rock grips and cable transitions play once and never catch up on resume", async t => {
  const { loadFoley } = await import("./foley.js");
  const ctx = context(), cues = [];
  const makeSource = ctx.createBufferSource;
  ctx.createBufferSource = () => {
    const source = makeSource();
    source.start = (time, offset) => {
      if (source.buffer.duration) cues.push(offset);
    };
    return source;
  };
  ctx.decodeAudioData = async () => ({ duration: 48.9 });
  t.mock.method(globalThis, "fetch", async () => new Response("bank"));
  await loadFoley(ctx);
  const mix = landscapeAmbience(ctx, { wind: 0 });
  const play = scene => mix({ ...adventure, footing:"stone", ...scene }, .45);
  const ford = { stride: 0, splash: true, poleWater: true, cable: false };
  play(ford);
  play(ford);
  assert.equal(cues.length, 2);
  assert.ok(cues.some(n => n >= 8 && n < 11));
  assert.ok(cues.some(n => n >= 41.9 && n < 43.55));
  const climb = { stride: 1, cable: true, grip: true };
  play(climb);
  play(climb);
  assert.equal(cues.filter(n => n >= 11 && n < 12.8).length, 1);
  assert.equal(cues.filter(n => n >= 43.55).length, 1);
  mix(null, 0);
  play({ cable: true });
  assert.equal(cues.filter(n => n >= 43.55).length, 1);
  mix(null, 0);
});
