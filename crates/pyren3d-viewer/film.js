import { outdoorLevel } from "./story-acoustics.js";
import { dreamRenderer } from "./dream.js";
// The viewer advances only when the encoder is ready for another frame.
import { storyMix } from "./parentheses.js";
import { landscapeAmbience, storyFade } from "./landscape-audio.js";
import { waterAmbience } from "./water-audio.js";

const width = 3840, height = 2160, fps = 24, rate = 48000;
const videoOptions = { width, height, frameRate: fps, bitrate: 16_000_000 };
const soundOptions = { numberOfChannels: 2, sampleRate: rate, bitrate: 192_000 };

export function shot(index, duration) {
  const time = index / fps;
  return { time, step: index === 0 ? 0 : 1 / fps,
    fade: Math.min(1, time / 1.5, (duration - time) / 6) };
}

// The muxer occasionally seeks back to fill the MP4 header. Keep compressed
// chunks in browser-managed Blobs without copying a whole film into JS memory.
export function patchFile(file, { position, data }) {
  if (position > file.size) throw new RangeError("Écriture MP4 discontinue.");
  return new Blob([file.slice(0, position), data, file.slice(position + data.byteLength)],
    { type: "video/mp4" });
}

function compose(ctx, canvas, tunnel, fade, dream, time) {
  ctx.drawImage(canvas, 0, 0);
  dream?.(ctx, time);
  if (tunnel > 0) {
    // The interactive tunnel is a DOM overlay. Close a soft iris on the cut.
    const r = width * 0.86 * (1 - tunnel) ** 2;
    const iris = ctx.createRadialGradient(width/2, height/2, r, width/2, height/2, r + 180);
    iris.addColorStop(0, "rgba(3,6,10," + tunnel**5 + ")");
    iris.addColorStop(1, "#03060a");
    ctx.fillStyle = iris;
    ctx.fillRect(0, 0, width, height);
  }
  if (fade < 1) {
    ctx.fillStyle = "rgba(3,8,16," + (1 - fade) + ")";
    ctx.fillRect(0, 0, width, height);
  }
}

// Render in short blocks. Replay the preceding soundscape for thunder tails,
// then crossfade half a second of overlap to avoid clicks between noise beds.
function soundtrack() {
  const scenes = [];
  let previous, written = 0;
  const volume = id => document.getElementById(id).valueAsNumber / 100;
  const { nature, music, muted } = storyMix;
  const sky = volume("landscape-volume"), streams = volume("water-volume");
  return {
    record(scene, water) { scenes.push({ time: scene.storySeconds, scene, water }); },
    async flush(audio, end, last) {
      const start = Math.max(0, written - 6);
      const ctx = new OfflineAudioContext(2, Math.round((end - start) * rate), rate);
      const ambient = landscapeAmbience(ctx), flow = waterAmbience(ctx);
      for (const { time, scene, water } of scenes) {
        if (time < start) continue;
        if (muted) continue;
        if (sky) ambient(scene, sky, music, nature, time - start);
        const outside = nature * storyFade(scene) * outdoorLevel(scene);
        if (streams) flow(water, streams * outside, time - start);
      }
      const block = await ctx.startRendering();
      const until = last ? end : end - 0.5;
      const buffer = new AudioBuffer({ numberOfChannels: 2, sampleRate: rate,
        length: Math.round((until - written) * rate) });
      const offset = Math.round((written - start) * rate);
      const tail = [];
      for (let channel = 0; channel < 2; channel++) {
        const input = block.getChannelData(channel), out = buffer.getChannelData(channel);
        out.set(input.subarray(offset, offset + out.length));
        if (previous) {
          const old = previous[channel];
          for (let i = 0; i < old.length; i++) {
            const angle = i / old.length * Math.PI / 2;
            out[i] = old[i] * Math.cos(angle) + out[i] * Math.sin(angle);
          }
        }
        if (last) {
          const n = Math.min(rate, out.length);
          for (let i = 0; i < n; i++) out[out.length - 1 - i] *= i/n;
        }
        tail.push(input.slice(offset + out.length));
      }
      await audio.add(buffer);
      previous = tail;
      written = until;
      while (scenes.length && scenes[0].time < written - 6) scenes.shift();
    },
  };
}

// Only the synthetic clock drives the movie. Waiting for the tab to return
// must not skip the next shot or leave the viewer locked on cancellation.
async function visible(signal) {
  while (document.hidden) {
    signal.throwIfAborted();
    await new Promise(resolve => {
      const wake = () => {
        document.removeEventListener("visibilitychange", wake);
        signal.removeEventListener("abort", wake);
        resolve();
      };
      document.addEventListener("visibilitychange", wake);
      signal.addEventListener("abort", wake);
    });
  }
}

export async function renderFilm(story, send, signal, progress) {
  const { CanvasSource, AudioBufferSource, Output, Mp4OutputFormat, StreamTarget,
    canEncodeAudio, canEncodeVideo } = await import("./mediabunny.js");
  const { captureLandscape } = await import("./faune.js");
  const codec = await canEncodeAudio("aac", soundOptions) ? "aac" : "opus";
  if (!await canEncodeVideo("avc", videoOptions) || !await canEncodeAudio(codec, soundOptions))
    throw new Error("Encodage 4K indisponible sur cet appareil.");
  const dream = story.id === "songe" ? dreamRenderer(matchMedia("(prefers-reduced-motion: reduce)").matches) : null;
  const canvas = document.getElementById("viewport");
  const film = new OffscreenCanvas(width, height);
  const ctx = film.getContext("2d", { alpha: false });
  let file = new Blob();
  const target = new StreamTarget(new WritableStream({
    write(chunk) { file = patchFile(file, chunk); },
  }), { chunked: true, chunkSize: 4 * 1024 * 1024 });
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target });
  const video = new CanvasSource(film, { codec: "avc", bitrate: videoOptions.bitrate, keyFrameInterval: 2 });
  const audio = new AudioBufferSource({ codec, bitrate: soundOptions.bitrate });
  output.addVideoTrack(video, { frameRate: fps });
  output.addAudioTrack(audio);
  output.setMetadataTags({ title: story.title, artist: "Hérisson",
    description: document.getElementById("credits-box").textContent.trim().replace(/\s+/g, " ") });
  const sounds = soundtrack();
  const duration = story.minutes * 60, count = Math.round(duration * fps);
  const command = (name, value) => {
    signal.throwIfAborted();
    const state = send(name, value);
    if (state.error) throw new Error(state.error);
    return state;
  };
  let active = false;
  function release() {
    if (!active) return;
    active = false;
    captureLandscape(null);
    send("film-end");
  }
  try {
    await output.start();
    command("film-begin");
    active = true;
    signal.addEventListener("abort", release, { once: true });
    captureLandscape(sounds.record);
    for (let index = 0; index < count; index++) {
      if (document.hidden) await visible(signal);
      const { time, step, fade } = shot(index, duration);
      let state = command("film-frame", step);
      // Wait for the first landscape and each change of valley. Repaint in
      // the same task as drawImage because WebGL clears after presentation.
      if (!index || state.tunnel === 1) {
        const deadline = performance.now() + 30000;
        while (state.pending) {
          if (performance.now() > deadline) throw new Error("Terrain trop lent à charger.");
          await new Promise(requestAnimationFrame);
          state = command("film-frame", 0);
        }
      }
      if (canvas.width !== width || canvas.height !== height || Math.abs(state.time - time) > 0.001)
        throw new Error("Le récit a été interrompu.");
      compose(ctx, canvas, state.tunnel, fade, dream, time);
      await video.add(time, 1/fps);
      const last = index + 1 === count;
      if (last || (index + 1) % (fps * 16) === 0)
        await sounds.flush(audio, (index + 1) / fps, last);
      if (index % 12 === 0) {
        progress(index / count);
        await new Promise(requestAnimationFrame);
      }
    }
    signal.throwIfAborted();
    await output.finalize();
    return file;
  } catch (error) {
    if (output.state === "started") await output.cancel().catch(() => {});
    throw error;
  } finally {
    signal.removeEventListener("abort", release);
    release();
  }
}

export function openCinema(parent, story, send, onClose) {
  const box = document.createElement("dialog");
  box.className = "ph-cinema";
  box.setAttribute("aria-label", "Film 4K");
  const size = Math.round(story.minutes * 60 * (videoOptions.bitrate + soundOptions.bitrate) / 8e6);
  box.innerHTML = `
    <small>4K UHD · 24 i/s · ${story.minutes} min</small>
    <h2></h2>
    <video hidden controls playsinline></video>
    <div role="status">Le film est calculé sur cet ordinateur (environ ${size} Mo).
      ${storyMix.muted ? "Le son est coupé." : "Le film reprend ton mixage sonore."} Garde cet onglet au premier plan. Le film disparaît à la fermeture du lecteur.</div>
    <progress hidden aria-label="Préparation du film"></progress>
    <div class="ph-play">
      <button data-render>Préparer le film</button>
      <a hidden download="herisson-${story.id}-4k.mp4">Télécharger le MP4</a>
      <button data-dismiss>Retour au récit</button>
    </div>`;
  parent.append(box);
  const el = selector => box.querySelector(selector);
  el("h2").textContent = story.title;
  const render = el("[data-render]"), dismiss = el("[data-dismiss]");
  const message = el("[role=status]"), meter = el("progress");
  const player = el("video"), link = el("a");
  const controller = new AbortController();
  const { signal } = controller;
  function close() {
    controller.abort();
    player.pause();
    player.removeAttribute("src");
    player.load();
    if (link.hasAttribute("href")) URL.revokeObjectURL(link.href);
    box.close();
    box.remove();
    onClose();
  }
  box.oncancel = e => { e.preventDefault(); close(); };
  dismiss.onclick = close;
  render.onclick = async () => {
    render.hidden = true;
    dismiss.textContent = "Annuler";
    dismiss.focus();
    meter.hidden = false;
    message.textContent = "Préparation du paysage…";
    const start = performance.now();
    try {
      const file = await renderFilm(story, send, signal, fraction => {
        if (signal.aborted) return;
        meter.value = fraction;
        const remaining = Math.ceil((performance.now() - start) / 60000 * (1 - fraction) / fraction);
        const estimate = fraction < 0.05 ? "" : " · environ " + remaining + (remaining === 1 ? " min restante" : " min restantes");
        const status = "Rendu du film · " + Math.floor(fraction * 100) + " %" + estimate;
        if (message.textContent !== status) message.textContent = status;
      });
      if (signal.aborted) return;
      player.src = link.href = URL.createObjectURL(file);
      player.hidden = link.hidden = false;
      box.classList.add("ph-player");
      message.textContent = "Film prêt · " + Math.round(file.size / 1e6) + " Mo";
      player.focus();
    } catch (error) {
      if (!signal.aborted) {
        console.warn("Film 4K", error);
        message.textContent = "Préparation interrompue. Vérifie que cet onglet reste visible et que ton navigateur prend en charge la vidéo 4K.";
      }
    } finally {
      dismiss.textContent = "Retour au récit";
      meter.hidden = true;
    }
  };
  box.showModal();
  return { close };
}
