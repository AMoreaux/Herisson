import test from "node:test";
import assert from "node:assert/strict";
import { stories } from "./parentheses.js";
import { landscapeAmbience, storyFade } from "./landscape-audio.js";
import { perspective, reflections } from "./story-acoustics.js";
import { scoreFor, scorePlayer } from "./story-score.js";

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
});

function context() {
  const tones = [], buffers = [], gains = [];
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
    tones, buffers, gains,
    currentTime: 0, sampleRate: 1000, destination: node(),
    createBuffer(channels, size) {
      const data = Array.from({length: channels}, () => new Float32Array(size));
      return { getChannelData: ch => data[ch] };
    },
    createGain() { const n = node(); gains.push(n); return n; },
    createOscillator() { const n = node(); tones.push(n); return n; },
    createBufferSource() { const n = node(); buffers.push(n); return n; },
    createBiquadFilter: node, createStereoPanner: node, createConvolver: node, createDynamicsCompressor: node,
  };
}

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
  assert.equal(stories.length, 16);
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
  const cues = { frontales:115, gypaete:10, goutte:174, eclipse:121, loup:165, automnes:68, braise:86, souffle:105 };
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

test("Aventure follows each contact once, with no score or steps during a halt", () => {
  const ctx = context(), mix = landscapeAmbience(ctx);
  const contact = stride => mix({ ...adventure, stride, footing: "stone" }, .45);
  contact(null);
  assert.equal(ctx.buffers.length, 1);
  contact(0);
  contact(0);
  assert.equal(ctx.buffers.length, 2);
  contact(1);
  contact(null);
  mix({ ...adventure, panorama: true }, .45);
  assert.equal(ctx.buffers.length, 3);
  assert.equal(ctx.tones.length, 0);
  contact(1);
  assert.equal(ctx.buffers.length, 4);
  mix(null, 0);
  assert.ok(ctx.buffers[0].end < .5);
});

test("Aventure keeps texture in the phone drone and opens up quiet sounds at rest", () => {
  const drone = { ...adventure, walkerDistance: 43 };
  const above = perspective(drone), rest = perspective({ ...drone, panorama: true });
  assert.ok(above.foot > .2 && above.foot < perspective(adventure).foot);
  assert.ok(rest.detail > above.detail && rest.air < above.air);
  assert.ok(perspective({ ...adventure, walkerDistance: 300 }).foot < .018);
});

test("Aventure lake droplets give way to the lodge and leave no stage in free exploration", () => {
  const ctx = context(), mix = landscapeAmbience(ctx);
  const lake = { ...adventure, shore: 1 };
  mix(lake, 0);
  assert.equal(ctx.buffers.length, 0);
  mix(lake, .45);
  assert.equal(ctx.tones.length, 1);
  mix({ ...lake, indoor: true, stride: 0, thunder: [5, .8, 0] }, .45);
  assert.equal(ctx.tones.length, 4); // drop, then the three sounds of the door
  assert.ok(ctx.buffers[0].end < .5);
  assert.equal(ctx.buffers.length, 2);
  mix({ ...lake, thunder: [5, .8, 0] }, .45);
  assert.equal(ctx.buffers.length, 3);
  assert.equal(ctx.tones.length, 5);
  mix({ ...lake, adventure: false, stride: 1 }, .45);
  assert.equal(ctx.tones.length, 5);
  assert.equal(ctx.buffers.length, 4);
  mix(null, 0);
});
