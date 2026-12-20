// A small score for the walks. Each entry gives the entrance (film
// seconds), the bass note (MIDI), a phrase and its duration. Unscored space
// is intentional, especially while thunder crosses the lake.
const phrases = {
  // Offsets are fractions of the phrase. The same rising fifth comes back
  // upside down at the hut, and an octave higher in the sky.
  dawn:   [[.08, 12], [.21, 19], [.48, 26], [.54, 28], [.73, 23]],
  answer: [[.06, 28], [.22, 26], [.31, 23], [.62, 19], [.75, 14]],
  water:  [[.04, 19], [.16, 26], [.21, 28], [.44, 31], [.68, 28], [.76, 26]],
  wood:   [[.06, 12], [.12, 19], [.27, 21], [.49, 15], [.55, 19], [.73, 14]],
  frost:  [[.09, 31], [.32, 26], [.67, 24]],
  home:   [[.04, 19], [.23, 12], [.35, 16], [.53, 23], [.72, 19], [.81, 24]],
  sky:    [[.14, 26], [.34, 31], [.63, 35], [.72, 38]],
  shadow: [],
};
const replies = {
  dawn: [[.31, 16], [.58, 19], [.8, 31]],
  answer: [[.22, 14], [.47, 19], [.78, 7]],
  water: [[.08, 12], [.32, 19], [.51, 26], [.82, 19]],
  wood: [[.27, 7], [.64, 12]],
  home: [[.1, 7], [.35, 12], [.6, 26], [.78, 16], [.83, 12]],
};
const scores = {
  aube: [
    [0, 38, "shadow", 16], [13, 38, "dawn", 25], [56, 35, "frost", 23],
    [103, 43, "answer", 32], [157, 38, "water", 24], [214, 35, "shadow", 26],
    [259, 43, "dawn", 33], [316, 45, "answer", 27], [375, 38, "dawn", 32],
    [420, 43, "water", 24], [477, 45, "shadow", 26], [514, 38, "dawn", 29],
    [542, 43, "answer", 28], [612, 45, "sky", 33], [665, 38, "home", 36],
  ],
  lac: [
    [0, 40, "water", 19], [49, 38, "frost", 27], [116, 35, "shadow", 25],
    [160, 40, "water", 23], [182, 38, "answer", 22], [243, 43, "dawn", 21],
    [297, 38, "water", 27], [370, 35, "wood", 27], [417, 40, "water", 23],
    [468, 43, "shadow", 26], [527, 38, "water", 32], [569, 45, "sky", 29],
    [627, 43, "answer", 21], [676, 38, "water", 26],
  ],
  retour: [
    [0, 43, "home", 23], [37, 38, "answer", 19], [98, 35, "wood", 24],
    [147, 38, "shadow", 27], [214, 43, "home", 30], [249, 45, "dawn", 19],
    [312, 38, "frost", 27], [390, 35, "answer", 21], [440, 43, "home", 28],
    [486, 45, "answer", 23], [520, 38, "home", 29], [584, 43, "sky", 31],
    [642, 45, "answer", 21], [679, 38, "home", 25],
  ],
  vent: [
    [0, 40, "wood", 16], [23, 35, "wood", 13], [54, 40, "shadow", 19],
    [87, 38, "frost", 18], [121, 43, "sky", 23], [153, 38, "frost", 17],
  ],
  orage: [
    [0, 35, "shadow", 14], [39, 33, "shadow", 12], [95, 35, "shadow", 13],
    [164, 38, "water", 19], [189, 43, "answer", 16], [212, 38, "home", 20],
  ],
  etoiles: [
    [0, 38, "frost", 21], [34, 43, "dawn", 17], [66, 38, "shadow", 29],
    [114, 35, "sky", 28], [158, 43, "shadow", 36], [207, 45, "answer", 19],
    [235, 38, "shadow", 23], [265, 38, "dawn", 23],
  ],
  songe: [
    [0, 38, "home", 18], [24, 45, "sky", 17], [52, 35, "wood", 14],
    [83, 38, "dawn", 25], [111, 43, "water", 17], [133, 38, "frost", 16],
    [157, 35, "shadow", 12], [178, 38, "water", 23], [198, 43, "sky", 26],
    [220, 45, "answer", 23], [245, 38, "frost", 15], [269, 38, "home", 20],
  ],
  // The rock cuts carry the tails of the previous phrase. Leave several
  // exits to wind, rain and footsteps alone, especially over the high pass.
  traversee: [
    [0, 38, "dawn", 15], [25, 45, "wood", 10], [43, 43, "water", 12],
    [64, 38, "answer", 12], [83, 35, "sky", 14], [105, 40, "wood", 10],
    [123, 35, "shadow", 12], [164, 40, "frost", 12], [183, 38, "wood", 12],
    [204, 35, "frost", 13], [223, 43, "dawn", 14], [244, 38, "water", 11],
    [265, 45, "answer", 11], [285, 40, "shadow", 12], [324, 35, "frost", 12],
    [343, 38, "water", 12], [363, 43, "sky", 13], [386, 40, "frost", 10],
    [404, 38, "home", 12], [424, 45, "answer", 11], [445, 38, "home", 10],
    [484, 43, "water", 12], [504, 38, "shadow", 13], [523, 45, "sky", 11],
    [544, 40, "shadow", 13], [565, 43, "sky", 10], [583, 38, "home", 11],
  ],
};

export function scoreFor(story) {
  return scores[story].flatMap(([start, bass, name, length]) => {
    const glass = name === "sky" || name === "frost";
    return [
      { start, note: bass, length, voice: "bow", side: -.26 },
      { start: start + length * .18, note: bass + 7, length: length * .73, voice: "bow", side: .32 },
      ...(replies[name] ?? []).map(([offset, interval], i) => ({
        start: start + length * offset + .053, note: bass + interval,
        length: 5.2, voice: "felt", side: i % 2 ? -.52 : .52, velocity: .54,
      })),
      ...phrases[name].map(([offset, interval], i) => ({
        start: start + length * offset, note: bass + interval,
        length: glass ? 6 : name === "wood" ? 2 : 4.8,
        voice: glass ? "glass" : "felt", side: Math.sin(i * 2 + start) * .46,
      })),
    ];
  }).sort((a, b) => a.start - b.start);
}

// One dry attack and a differently tuned, slower resonance. The partials
// fade at different rates so the tail softens instead of just getting quieter.
function play(ctx, bus, players, { note, length, voice, side, velocity = 1 }, start, elapsed = 0) {
  const hz = 440 * 2 ** ((note - 69) / 12);
  const pan = ctx.createStereoPanner();
  pan.pan.value = side;
  pan.connect(bus);
  const bow = voice === "bow";
  const partials = bow
    ? [[1, .035, 1], [1.004, .027, .95], [2, .025, .88], [2.993, .015, .8], [4, .008, .7], [5.017, .004, .64]]
    : voice === "glass"
      ? [[1, .051, 1], [1.003, .024, .7], [2.67, .008, .22], [4.1, .004, .12]]
      : [[1, .098, 1], [1.003, .047, .86], [2.001, .071, .67], [3.004, .04, .43], [4.015, .019, .19], [5.03, .014, .12], [7.09, .009, .08]];
  for (const [ratio, amplitude, decay] of partials) {
    const duration = length * decay;
    if (elapsed >= duration - .04) continue;
    const oscillator = ctx.createOscillator(), envelope = ctx.createGain();
    oscillator.frequency.value = hz * ratio;
    if (bow) {
      // Slightly different drift in each harmonic keeps long swells alive.
      for (let i = 0; i < duration - elapsed; i++)
        oscillator.detune.linearRampToValueAtTime(3.2 * Math.sin(i * 1.7 + ratio + note), start + i);
    } else {
      oscillator.detune.setValueAtTime(8, start);
      oscillator.detune.exponentialRampToValueAtTime(.1, start + .08);
    }
    const attack = bow ? duration * .36 : voice === "glass" ? .042 : .009;
    const release = bow ? duration * .59 : attack;
    const end = start + duration - elapsed;
    const level = velocity * amplitude * (elapsed <= release ? 1 :
      bow ? (duration - elapsed) / (duration - release) : Math.exp(-7 * (elapsed - release) / duration));
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(level, start + Math.max(.025, attack - elapsed));
    if (bow) {
      envelope.gain.linearRampToValueAtTime(level, start + Math.max(.025, release - elapsed));
      envelope.gain.linearRampToValueAtTime(0, end);
    } else {
      envelope.gain.exponentialRampToValueAtTime(.00001, end);
    }
    oscillator.connect(envelope).connect(pan);
    players.add(oscillator);
    oscillator.onended = () => players.delete(oscillator);
    oscillator.start(start);
    oscillator.stop(end);
  }
}

export function scorePlayer(ctx, bus, story, players) {
  const score = scoreFor(story);
  let cursor = 0, meteor = false;
  return (scene, at = ctx.currentTime) => {
    const seconds = scene.storySeconds;
    // Schedule just ahead of the renderer's 100 ms polls. After a seek
    // pick up sustained notes at their current age, never replay the attacks.
    while (cursor < score.length && score[cursor].start <= seconds + .18) {
      const event = score[cursor++];
      const delta = event.start - seconds;
      if (delta + event.length > .04)
        play(ctx, bus, players, event, at + Math.max(0, delta), Math.max(0, -delta));
    }
    if (scene.meteor && !meteor && (story === "etoiles" || (story === "traversee" && seconds >= 500))) {
      const notes = story === "etoiles" && seconds >= 150 && seconds < 200 ? [79, 74, 83, 81] : [74, 81, 78, 76];
      const i = Math.floor(seconds) % notes.length;
      play(ctx, bus, players, { note: notes[i], length: 4, side: i % 2 ? .56 : -.56, voice: "glass" }, at);
    }
    meteor = scene.meteor;
  };
}
