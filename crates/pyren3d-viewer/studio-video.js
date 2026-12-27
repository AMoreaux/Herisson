// The canvas contains the scene only. Recording it needs neither screen
// sharing nor microphone access. One take runs in real time, at most 30 s
// of replay. A suspended tab must not silently produce a shortened film.
export function videoFormat(Recorder) {
  const formats = ["video/webm;codecs=vp8", "video/webm", "video/mp4"];
  return formats.find(type => Recorder?.isTypeSupported?.(type));
}

export function mountVideo({ canvas, dialog, el, send, hint }) {
  const button = el("video");
  const type = canvas.captureStream && videoFormat(globalThis.MediaRecorder);
  const inactive = "Exporter la vidéo";
  const failed = "L’export vidéo est indisponible sur cet appareil.";
  let take;

  function lock(active) {
    for (const key of ["photo", "replay", "highlights", "cameras", "details", "png", "transport", "director"]) {
      el(key).inert = active;
    }
    dialog.toggleAttribute("data-recording", active);
    button.textContent = active ? "Annuler l’export" : inactive;
  }

  function finish(current, message, restore = true) {
    if (take !== current) return;
    take = null;
    clearTimeout(current.timeout);
    canvas.removeEventListener("herisson-photo", current.ready);
    canvas.removeAttribute("data-studio-capture");
    if (current.recorder?.state === "recording") current.recorder.stop();
    current.stream?.getTracks().forEach(track => track.stop());
    lock(false);
    if (!restore || !dialog.open) return;
    try {
      send("seek", { time: current.cursor });
      if (current.playing) send("toggle");
    } catch { /* The adventure may have ended during encoding. */ }
    hint(message);
  }

  function save(current) {
    if (take !== current) return;
    if (!dialog.open || document.hidden || !current.done || !current.chunks.length) {
      return finish(current, failed);
    }
    const mime = current.recorder.mimeType || type;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob(current.chunks, { type: mime }));
    link.download = `herisson-${Date.now()}.${mime.startsWith("video/mp4") ? "mp4" : "webm"}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    finish(current, "Téléchargement de la vidéo demandé.");
  }

  button.onclick = () => {
    if (take) return finish(take, "Export annulé.");
    if (!type || el("png").disabled) return;
    let previous;
    try { previous = send("status"); } catch { return hint(failed); }
    if (!previous.active || previous.cursor == null) return;
    const current = take = { ...previous, chunks: [] };
    lock(true);
    hint("Préparation de la vidéo…");
    const fail = () => finish(current, failed);
    // Wait for the game to present the first frame of the selected shot.
    // Avoid re-entering the Rust frame callback from the photo event.
    current.ready = () => {
      if (take !== current) return;
      clearTimeout(current.timeout);
      try {
        current.stream = canvas.captureStream(24);
        const recorder = current.recorder = new MediaRecorder(current.stream, {
          mimeType: type, videoBitsPerSecond: 8000000,
        });
        recorder.ondataavailable = event => {
          if (take === current && event.data.size) current.chunks.push(event.data);
        };
        recorder.onerror = fail;
        recorder.onstop = () => save(current);
        recorder.start(1000);
        current.timeout = setTimeout(fail, 15000 + current.duration * 2000);
        setTimeout(() => {
          if (take !== current || !dialog.open) return;
          try {
            current.started = send("toggle").playing;
            if (!current.started) fail();
            else hint("Export en cours… Garde cet onglet ouvert.");
          } catch { fail(); }
        }, 0);
      } catch { fail(); }
    };
    try {
      send("seek", { time: 0 });
      canvas.addEventListener("herisson-photo", current.ready, { once: true });
      current.timeout = setTimeout(fail, 8000);
      canvas.setAttribute("data-studio-capture", "");
    } catch { fail(); }
  };
  document.addEventListener("visibilitychange", () => {
    if (take && document.hidden) finish(take, "Export interrompu, l’onglet a été masqué.");
  });
  return {
    sync(state) {
      button.hidden = state.cursor == null || !type;
      button.disabled = el("png").disabled;
      if (!take?.started || take.done || state.playing) return;
      if (state.cursor == null || state.cursor < state.duration) return finish(take, failed);
      take.done = true;
      hint("Finalisation de la vidéo…");
      take.recorder.stop();
    },
    cancel() {
      if (take) finish(take, "", false);
    },
  };
}
