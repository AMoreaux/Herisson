// Real modal, WebGL assets and controls without a live expedition or account.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const viewer = new URL("../crates/pyren3d-viewer/", import.meta.url);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM,
  args: ["--enable-unsafe-swiftshader"],
});
try {
  for (const [width, height] of [[740, 360], [320, 568], [1120, 720], [390, 844], [568, 320], [480, 320]]) {
    const mobile = width < 800;
    const page = await browser.newPage({
      viewport: { width, height }, hasTouch: mobile, isMobile: mobile,
      reducedMotion: mobile ? "reduce" : "no-preference",
    });
    page.setDefaultTimeout(11000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== "https://hut.test") return route.abort();
      const file = url.pathname.slice(1) || "index.html";
      const directory = file.startsWith("supabase/") ? new URL("../", import.meta.url) : viewer;
      const body = await readFile(new URL(file, directory)).catch(() => null);
      if (!body) return route.abort();
      return route.fulfill({ body, contentType: ({
        html: "text/html", css: "text/css", js: "text/javascript", webp: "image/webp",
      })[file.split(".").pop()] || "application/octet-stream" });
    });
    // A missing portrait still permits the full 3D visit.
    if (width === 480) await page.route("**/huts/keeper.bin", route => route.abort());
    await page.goto("https://hut.test/");
    const landscape = !mobile ? "realiste" : width === 390 ? "diorama" : "illustre";
    await page.evaluate(async style => {
      document.getElementById(style).checked = true;
      document.documentElement.removeAttribute("data-launch");
      document.body.hidden = false;
      document.body.setAttribute("data-adventure", "");
      for (const link of document.querySelectorAll("link[rel=css]")) link.rel = "stylesheet";
      const { refugeRoom } = await import("./adventure-room.js");
      window.services = [];
      window.update = refugeRoom(event => {
        const action = event.target.closest("[data-av]")?.dataset.av;
        if (action) services.push(action);
      }, document.createElement("div"), () => ({
        style:[0,1,1,2,0,1,1],
        models:["kiprun-run-900-pluie-h","chaussures-sentier",null,"salomon-adv-skin-5",null,null,null,null,null,"poles"],
      }));
      window.state = {
        adventure: true, scene: Date.parse("2026-07-14T10:30Z")/1000,
        weather: { temp: 12, label: "Soleil" },
        journal: { at: "Hospice de France", room: "refuge:way/63820853", drops: 330, light: 1 },
      };
      update(state, innerWidth < 800);
      if (innerWidth <= 320 || innerHeight <= 360) {
        document.body.dataset.account = "a";
        localStorage.setItem('herisson.guide.v2.["a","b"]', JSON.stringify({mode:"playing",step:5,seen:[]}));
        const { mountTutorial } = await import("./adventure-tutorial.js");
        const guide = mountTutorial(document.createElement("dialog"), () => {}, () => {}, () => {}, () => "b");
        guide.tick(state,"");
      }
    }, landscape);
    const room = page.locator("#av-room");
    const control = css => room.locator(css);
    const press = css => mobile ? control(css).tap() : control(css).click();
    const marker = key => 'nav [data-av="' + key + '"]';
    await page.waitForSelector("#av-room:not(.hut-loading)");
    assert.equal(await room.evaluate(r => r.classList.contains("hut-offline")), false);
    const shot = () => room.getAttribute("data-shot");
    if (mobile) assert.equal(await shot(), null);
    else {
      assert.equal(await shot(), "arrival");
      await control("[data-skip]").evaluate(b => b.click());
    }
    await control(marker("advice")).waitFor();
    assert.deepEqual(await control(".hut-stage canvas").evaluate(canvas => {
      const gl = canvas.getContext("webgl2");
      const program = gl.getParameter(gl.CURRENT_PROGRAM);
      return ["diorama", "realistic"].map(key => gl.getUniform(program,gl.getUniformLocation(program,key)));
    }), [landscape === "diorama", landscape === "realiste"]);
    assert.equal(await control("nav [data-feature]:visible").count(),1);
    assert.ok(await control("nav button:visible").evaluateAll(buttons =>
      buttons.every(b => b.offsetWidth >= 44 && b.offsetHeight >= 44)));
    assert.ok(await room.evaluate(r => r.scrollWidth <= r.clientWidth && r.scrollHeight <= r.clientHeight));
    if (width <= 320 || height <= 360) await control("#av-tutorial").waitFor();
    if (!mobile || width === 390) {
      await press("[data-seat]");
      assert.equal(await shot(), "table");
      await press("[data-topic=path]");
      assert.match(await control(".hut-life span").innerText(), /gardien/);
      await press("[data-topic=pack]");
      assert.match(await control(".hut-life span").innerText(), /pluie/);
      await page.keyboard.press("Escape");
      assert.deepEqual(await page.evaluate(() => services), []);
      for (const kind of ["cup", "meal"]) {
        assert.equal(await page.evaluate(k => update.play(k, "Service"),kind), !mobile);
        if (!mobile) {
          assert.equal(await shot(), kind);
          await control("[data-skip]").evaluate(b => b.click());
        }
      }
      for (const kind of ["sleep","nap"]) {
        await page.evaluate(k => {
          state.journal.rest = { kind:k, remaining:k === "nap" ? 20 : 2 * 3600 };
          state.journal.restDuration = k === "nap" ? 1200 / 3.25 : 8 * 3600 / 3.25;
          update(state);
        },kind);
        assert.equal(await shot(),kind);
        assert.equal(await page.locator("#hut-rest[data-film] time").innerText(),kind === "nap" ? "00:20" : "02:00:00");
        const wake = '[data-av="wake"]';
        if (kind === "sleep") {
          assert.match(await page.locator("#hut-rest .rest-alarm").innerText(), /Réveil prévu à 19:00/);
          await page.locator("#hut-rest " + wake).click();
        } else {
          await page.locator("#hut-rest").getByRole("button", { name: "Voir le refuge" }).click();
          await page.evaluate(() => update(state));
          assert.equal(await shot(), null);
          assert.equal(await page.locator("#hut-rest").isVisible(),false);
          await press(wake);
        }
        assert.deepEqual(await page.evaluate(() => services.splice(0)), ["wake"]);
        await page.evaluate(() => {
          delete state.journal.rest;
          update(state);
        });
        if (kind === "sleep" && !mobile) {
          assert.equal(await shot(),"wake");
          await control("[data-skip]").evaluate(b => b.click());
        }
      }
    }
    const canvas = control(".hut-stage canvas");
    const list = control("button[data-list]");
    await press("button[data-list]");
    assert.equal(await list.innerText(), "Intérieur");
    assert.equal(await control("nav button span:visible").count(),9);
    assert.ok(await control(marker("advice")).evaluate(b => b === document.activeElement));
    // Scrolling all the way to the exit must leave an accessible return.
    await control(marker("exit")).scrollIntoViewIfNeeded();
    assert.ok(await list.evaluate(b => b.getBoundingClientRect().bottom <= innerHeight));
    await press("button[data-list]");
    assert.ok(await canvas.evaluate(c => c === document.activeElement));
    await press("button[data-list]");
    assert.ok(await control(".hut-stage").evaluate(el => el.scrollTop === 0));
    await page.keyboard.press("Escape");
    assert.equal(await list.innerText(), "Services");
    assert.ok(await canvas.isVisible());
    if (width === 390) {
      // Releasing the second thumb must not stop or redirect the joystick.
      const session = await page.context().newCDPSession(page);
      const touch = (type,...touchPoints) => session.send("Input.dispatchTouchEvent",{type,touchPoints});
      const box = await control(".hut-stick").boundingBox();
      const finger = { x: box.x+box.width/2, y: box.y+6, id: 1 };
      const other = { x: 238, y: 630, id: 2 };
      await touch("touchStart",finger);
      await touch("touchStart",finger,other);
      await touch("touchEnd",other);
      assert.ok(await control(".hut-stick i").evaluate(i => !!i.style.transform));
      await touch("touchEnd");
      await session.detach();
    }
    // The projected sign must move when walking, even with reduced motion.
    const desk = control(marker("advice"));
    const before = await desk.evaluate(b => b.style.getPropertyValue("--x"));
    if (mobile) {
      const joystick = await control(".hut-stick").boundingBox();
      await page.mouse.move(joystick.x+joystick.width/2, joystick.y+5);
      await page.mouse.down();
    } else await page.keyboard.down("z");
    await page.waitForFunction(x =>
      document.querySelector('#av-room nav [data-av="advice"]').style.getPropertyValue("--x") !== x, before);
    if (mobile) await page.mouse.up();
    else await page.keyboard.up("z");
    if (!mobile) {
      await press(marker("advice"));
      await control("[data-stop]").waitFor();
      await page.keyboard.press("Escape");
      assert.deepEqual(await page.evaluate(() => services), []);
      await press(marker("advice"));
      await page.waitForFunction(() => services.includes("advice"));
      assert.deepEqual(await page.evaluate(() => services), ["advice"]);
      await page.keyboard.press("e");
      assert.deepEqual(await page.evaluate(() => services), ["advice", "advice"]);
    }
    if (width === 390) {
      // Return to the entrance before casting the floor ray. Time spent
      // holding the stick varies with the software renderer's frame rate.
      await press("[data-turn]");
      await press("[data-turn]");
      const box = await control(".hut-stage canvas").boundingBox();
      const old = await desk.evaluate(b => b.style.getPropertyValue("--x"));
      await page.touchscreen.tap(box.x + box.width/2, box.y + box.height*.71);
      await page.waitForFunction(x =>
        document.querySelector('#av-room nav [data-av="advice"]').style.getPropertyValue("--x") !== x, old);
    }
    const position = () => room.evaluate(r => r.hutListener.position);
    async function travel(button, expected) {
      await press(button);
      await control("[data-stop]").waitFor({ state: "hidden" });
      assert.deepEqual(await position(), expected);
    }
    // Project the actual mesh using the settled walking camera. Physical
    // taps must also work upstairs, with the floating signs switched off.
    async function tapObject(anchor, floorZ = 0) {
      const [x,y] = await canvas.evaluate(async (c,{anchor,floorZ}) => {
        const { viewpoint } = await import("./refuge-walk.js");
        const {position,yaw} = c.closest("dialog").hutListener;
        const r = c.getBoundingClientRect();
        const view = viewpoint(position,yaw,-.105,c.clientWidth,c.clientHeight,floorZ+1.58);
        const [u,v] = view.project(anchor);
        return [r.left+u,r.top+v];
      },{anchor,floorZ});
      if (mobile) await page.touchscreen.tap(x,y);
      else await page.mouse.click(x,y);
    }
    async function visitMaia() {
      await travel("[data-dining]",[-6.02,-2.56]);
      // Aim at her chest, visible both sitting upright and leaning over a map.
      await tapObject([-8.892,-1.26,1.22]);
      await page.waitForSelector("#av-room[data-shot=table]");
      assert.deepEqual(await position(),[-9.98,-.61]);
      await press("[data-skip]");
    }

    await travel("[data-turn]",[10,.18]);
    await control(marker("dorm")).waitFor();
    for (const key of ["bench", "exit"]) assert.ok(await control(marker(key)).isHidden());
    if (width === 390 || !mobile) {
      await press("[data-signs]");
      assert.equal(await control("nav button:visible").count(), 0);
      if (mobile) {
        await travel("[data-turn]",[0,-3.15]);
        await visitMaia();
        assert.deepEqual(await page.evaluate(() => services),[]);
        await travel("[data-turn]",[10,.18]);
      }
      await tapObject([9.58,-2.89,4.58],2.9);
    } else await press(marker("dorm"));
    await page.waitForFunction(() => services.at(-1) === "dorm");
    if (!mobile) {
      await page.evaluate(() => document.querySelector('#av-room nav [data-av="exit"]').click());
      await page.waitForSelector("#av-room[data-shot=departure]");
      await control("[data-skip]").evaluate(b => b.click());
      assert.equal(await page.evaluate(() => services.filter(a => a === "exit").length),1);
    }
    await press("button[data-list]");
    assert.equal(await control("nav button:visible").count(), 9);
    await press(marker("map"));
    assert.equal(await page.evaluate(() => services.at(-1)), "map");
    if (width === 390) {
      // Changing refuge must reload the scene and clear the previous path.
      // At dawn in La Renclusa the map gesture must still leave Maïa tappable.
      await page.evaluate(() => {
        state.journal.room = "refuge:way/220270171";
        state.journal.at = "La Renclusa";
        state.scene = Date.parse("2026-07-14T03:30Z")/1000;
        update(state);
      });
      await page.waitForSelector("#av-room:not(.hut-loading)");
      assert.equal(await room.evaluate(r => r.classList.contains("hut-offline")),false);
      await page.waitForFunction(() => !!document.getElementById("av-room").hutListener);
      assert.deepEqual(await position(),[0,-3.15]);
      if (await control("[data-signs]").getAttribute("aria-pressed") === "true") await press("[data-signs]");
      // Look to the right of the entrance and touch a green locker.
      const box = await canvas.boundingBox();
      await page.mouse.move(box.x+box.width*.7,box.y+box.height*.52);
      await page.mouse.down();
      await page.mouse.move(box.x+box.width*.4,box.y+box.height*.52);
      await page.mouse.up();
      await page.waitForFunction(() => document.getElementById("av-room").hutListener.yaw > .4);
      await tapObject([1.672,-.32,1.3]);
      await page.waitForFunction(() => services.at(-1) === "pack");
      await visitMaia();
      await travel("[data-turn]",[10,.18]);
      await tapObject([9.58,-2.89,4.58],2.9);
      await page.waitForFunction(() => services.at(-1) === "dorm");
      assert.deepEqual(await page.evaluate(() => services.slice(-2)),["pack","dorm"]);
      // Travel on the actual floor of each hut, with the labels switched off.
      for (const [id,name,point,anchor,z] of [
        ["way/1190012180","Refuge de Vénasque",[9.4,.16],[8.77,-2.78,1.64],0],
        ["node/11190742937","Refuge du Maupas",[9.44,1.24],[8.76,-1.98,1.55],0],
        ["way/326817179","Refuge du Portillon",[10,.18],[9.58,-2.89,4.58],2.9],
        ["way/390374444","Cap de Llauset",[12,.18],[11.58,-2.89,4.58],2.9],
      ]) {
        await page.evaluate(([id,name])=>{
          services.length = 0;
          state.journal.room = "refuge:"+id;
          state.journal.at = name;
          update(state);
        },[id,name]);
        await page.waitForSelector("#av-room:not(.hut-loading)");
        assert.ok(!await room.evaluate(r=>r.classList.contains("hut-offline")),name);
        await page.waitForFunction(()=>!!document.getElementById("av-room").hutListener);
        if (await control("[data-signs]").getAttribute("aria-pressed") === "true") await press("[data-signs]");
        if (name === "Refuge du Portillon") {
          await travel("[data-dining]",[-8.52,1.08]);
          await tapObject([-9,3.664,1.66]);
          await page.waitForFunction(()=>services.at(-1)==="kitchen");
          await travel("[data-dining]",[0,-3.15]);
          await travel("[data-dining]",[-8.52,1.08]);
          await tapObject([-9.15,3.36,.98]);
          await page.waitForFunction(()=>services.at(-1)==="map");
        }
        await travel("[data-turn]",point);
        assert.equal(await room.evaluate(r=>r.hutListener.z),z);
        assert.equal(await control("[data-turn] span").innerText(),"Accueil");
        await tapObject(anchor,z);
        await page.waitForFunction(()=>services.at(-1)==="dorm");
        await travel("[data-turn]",[0,-3.15]);
      }
      await press("button[data-list]");
    }
    await page.evaluate(() => {
      state.journal.busy = 5;
      update(state);
    });
    assert.ok(await control(marker("exit")).isDisabled());
    await page.evaluate(() => {
      state.journal.incident = true;
      update(state);
    });
    assert.equal(await control("nav button:disabled").count(), 9);
    await page.evaluate(() => update(null));
    assert.ok(await room.isHidden());
    assert.ok(await room.evaluate(r => !r.hutListener && r.hutShotTime == null));

    if (!mobile) {
      // Missing optional scenery must never lock the player inside the room.
      await page.route("**/huts/common.bin", route => route.abort());
      await page.evaluate(() => {
        state.journal.incident = false;
        state.journal.busy = 0;
        update(state);
      });
      await page.waitForSelector("#av-room.hut-offline");
      await press(marker("exit"));
      assert.equal(await page.evaluate(() => services.at(-1)), "exit");
    }
    assert.deepEqual(errors, []);
    console.log("Refuge", width, height, "OK");
    await page.close();
  }
} finally {
  await browser.close();
}
