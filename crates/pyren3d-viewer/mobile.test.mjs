import test from "node:test";
import assert from "node:assert/strict";
import { gestures, transform } from "./mobile.js";

test("two fingers pinch, rotate across north and tilt around their centre", () => {
  const result = transform({x:0,y:0},{x:60,y:0},{x:30,y:-40},{x:30,y:80});
  assert.deepEqual(result, {scale:2, rotation:90, dy:20});
  const short = transform({x:0,y:0},{x:-90,y:1},{x:0,y:0},{x:-90,y:-1});
  assert.ok(Math.abs(short.rotation) < 2);
});

test("only a single stationary touch can issue a destination", () => {
  const callbacks = {}, commands = [];
  const surface = {
    addEventListener(type, cb) { callbacks[type] = cb; },
    setPointerCapture() {},
    classList: { contains() { return false; } },
  };
  gestures(surface, change => commands.push(change));
  function touch(type, id, x, y = 80) {
    callbacks[type]({
      type, pointerId:id, clientX:x, clientY:y, pointerType:"touch",
      target:{closest:()=>false}, stopImmediatePropagation(){}, preventDefault(){},
    });
  }
  touch("pointerdown",1,100);
  touch("pointerup",1,102);
  touch("pointerdown",2,100);
  touch("pointercancel",2,100);
  touch("pointerdown",3,100);
  touch("pointermove",3,135);
  touch("pointerup",3,100);
  touch("pointerdown",4,10);
  touch("pointerdown",5,40);
  touch("pointermove",5,70);
  touch("pointerup",5,70);
  touch("pointerup",4,10);
  touch("pointerdown",6,40);
  touch("lostpointercapture",6,40);
  touch("pointerup",6,40);
  assert.deepEqual(commands, [
    {tap:true,x:102,y:80},
    {dx:35,dy:0},
    {scale:2,rotation:0,dy:0},
  ]);
});
