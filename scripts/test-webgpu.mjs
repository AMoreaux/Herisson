// Run against a local Trunk release, with a test identity and no outbound traffic.
import assert from "node:assert/strict";
import { stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { chromium } from "playwright";

const dist = resolve(process.argv[2] || "crates/pyren3d-viewer/dist");
await stat(resolve(dist, "terrain-v2.bin"));
const origin = "https://game.test";
const auth = `export function createClient() {
  const id = "e08e1e9d-ef44-4db4-b632-ac3181596225";
  const user = { id, identities: [{ id, user_id: id, provider: "custom:strava" }], user_metadata: {}, app_metadata: {}, email: "" };
  return {
    auth: {
      getSession: async () => ({data: {session: {user, access_token: "test"}}}),
      getUser: async () => ({data: {user}}),
      onAuthStateChange: () => ({data: {subscription: {unsubscribe() {}}}})
    },
    rpc: async () => ({data: null})
  };
}`;
async function routes(route) {
  const url = new URL(route.request().url());
  if (url.hostname === "esm.sh" && url.pathname.startsWith("/@supabase/")) {
    return route.fulfill({ contentType: "text/javascript", body: auth, headers: { "Access-Control-Allow-Origin": "*" } });
  }
  if (url.origin !== origin) return route.abort();
  const file = resolve(dist, url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1)));
  if (!file.startsWith(dist + sep) || !(await stat(file).catch(() => null))?.isFile()) {
    return route.fulfill({ status: 404, body: "" });
  }
  return route.fulfill({ path: file });
}

const softwareGpu = [
  "--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-vulkan=swiftshader",
  "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--use-webgpu-adapter=swiftshader",
  "--disable-gpu-watchdog", "--disable-accelerated-2d-canvas",
];
for (const loss of [false, true]) {
  const browser = await chromium.launch({ args: loss ? softwareGpu : ["--disable-gpu"] });
  try {
    const page = await browser.newPage({
      viewport: loss ? { width: 680, height: 520 } : { width: 375, height: 667 },
      isMobile: !loss, hasTouch: !loss, serviceWorkers: "block", locale: "fr-FR",
    });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("crash", () => errors.push("Chromium crashed"));
    page.setDefaultTimeout(180000);
    await page.route("**/*", routes);
    await page.addInitScript(testLoss => {
      if (!testLoss) {
        Object.defineProperty(navigator, "gpu", { value: undefined });
        return;
      }
      const request = GPUAdapter.prototype.requestDevice;
      GPUAdapter.prototype.requestDevice = async function (...args) {
        const device = await request.apply(this, args);
        window.testDevice = device;
        return device;
      };
      const create = GPUDevice.prototype.createBuffer;
      GPUDevice.prototype.createBuffer = function (desc) {
        if (desc.label === "discover-focus") window.focusMapped = !!desc.mappedAtCreation;
        return create.call(this, desc);
      };
    }, loss);
    await page.goto(origin + "/?qualite=eco#course/venasque");
    const button = name => page.getByRole("button", { name, exact: true });
    await button("Mon sac").first().click();
    console.log("Planner ready", await page.locator("#viewport").getAttribute("data-backend"));
    await page.getByText("Kit léger", { exact: true }).first().click();
    await button("Essayer avec un profil fictif").click();
    await page.locator("#course [data-do=launch]:enabled").click();
    const hud = () => JSON.parse(window.pyren3dCourse('{"action":"hud-now"}'));
    await page.locator("#solo-live").waitFor();
    const before = await page.evaluate(hud);
    if (loss) {
      assert.equal(await page.locator("#viewport").getAttribute("data-backend"), "webgpu");
      await page.waitForFunction(() => window.focusMapped !== undefined);
      assert.equal(await page.evaluate(() => window.focusMapped), false);
      console.log("Destroying WebGPU device during the run");
      await page.evaluate(() => window.testDevice.destroy());
    }
    await page.locator('html[data-render-mode="2d"] #solo-live .race-map').waitFor();
    await page.waitForFunction(t => JSON.parse(window.pyren3dCourse('{"action":"hud-now"}')).time > t + 2, before.time);
    await button("Pause").click();
    await button("Reprendre").click();
    assert.equal((await page.evaluate(hud)).runId, before.runId);
    assert.equal(await page.locator("#fatal").isVisible(), false);
    assert.equal(await page.locator("#map-alternative").isVisible(), false);
    assert.deepEqual(errors, []);
    console.log(loss ? "WebGPU to 2D during a run OK" : "2D without WebGPU OK");
  } finally {
    await browser.close();
  }
}
