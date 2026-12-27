import test from "node:test";
import assert from "node:assert/strict";
import { mountVideo, videoFormat } from "./studio-video.js";

test("video export negotiates a supported local format", () => {
  assert.equal(videoFormat(undefined), undefined);
  assert.equal(videoFormat({ isTypeSupported: () => false }), undefined);
  assert.equal(videoFormat({ isTypeSupported: t => t === "video/mp4" }), "video/mp4");
  assert.equal(videoFormat({ isTypeSupported: () => true }), "video/webm;codecs=vp8");
});

test("export restores the take on completion and invalidates late frames on cancel and close", async t => {
  const doc = new EventTarget();
  const links = [];
  doc.createElement = () => ({ click() { links.push(this.download); } });
  let recorder, stopped = 0;
  class Recorder {
    static isTypeSupported() { return true; }
    constructor() { recorder = this; }
    start() { this.state = "recording"; }
    stop() { this.state = "inactive"; }
    flush() {
      this.ondataavailable({ data: new Blob(["frame"]) });
      this.onstop();
    }
  }
  // Each test file has its own globals. Avoid the browser's delayed URL cleanup.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  globalThis.document = doc;
  globalThis.MediaRecorder = Recorder;
  t.after(() => { delete globalThis.document; delete globalThis.MediaRecorder; });
  const canvas = new EventTarget();
  canvas.setAttribute = canvas.removeAttribute = () => {};
  canvas.captureStream = fps => {
    assert.equal(fps, 24);
    return { getTracks: () => [{ stop() { stopped++; } }] };
  };
  const dialog = { open: true, toggleAttribute() {} };
  const elements = {};
  const el = key => elements[key] ??= {};
  const state = { active: true, playing: true, duration: 12, cursor: 3 };
  function send(command, args) {
    if (command === "seek") Object.assign(state, { cursor: args.time, playing: false });
    if (command === "toggle") state.playing = !state.playing;
    return { ...state };
  }
  const exportVideo = mountVideo({ canvas, dialog, el, send, hint() {} });
  const press = () => el("video").onclick();
  const draw = () => {
    canvas.dispatchEvent(new Event("herisson-photo"));
    t.mock.timers.tick(1);
  };
  press();
  assert.equal(el("director").inert, true);
  assert.equal(el("highlights").inert, true);
  assert.equal(el("cameras").inert, true);
  assert.equal(state.cursor, 0);
  press();
  draw();
  assert.equal(recorder, undefined);
  assert.equal(state.cursor, 3);
  assert.ok(state.playing);
  // A late first frame after a timeout cannot start a second take.
  press();
  t.mock.timers.tick(8001);
  draw();
  assert.equal(recorder, undefined);
  assert.equal(el("director").inert, false);
  assert.equal(state.cursor, 3);
  assert.ok(state.playing);
  press();
  draw();
  assert.equal(state.cursor, 0);
  assert.ok(state.playing);
  Object.assign(state, { playing: false, cursor: 12 });
  exportVideo.sync(state);
  recorder.flush();
  assert.match(links[0], /^herisson-\d+\.webm$/);
  assert.equal(state.cursor, 3);
  assert.ok(state.playing);
  assert.equal(el("png").inert, false);
  press();
  draw();
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  recorder.flush();
  doc.hidden = false;
  assert.equal(state.cursor, 3);
  // A stalled encoder must also restore a paused replay, with no download.
  state.playing = false;
  press();
  draw();
  t.mock.timers.tick(40000);
  recorder.flush();
  assert.equal(state.cursor, 3);
  assert.equal(state.playing, false);
  assert.equal(el("transport").inert, false);
  press();
  draw();
  dialog.open = false;
  exportVideo.cancel();
  recorder.flush();
  assert.equal(links.length, 1);
  assert.equal(stopped, 4);
  t.mock.timers.tick(30001);
});
