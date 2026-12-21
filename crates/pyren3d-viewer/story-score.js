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
  noel: [
    [0,38,"sky",17], [19,45,"frost",11], [34,38,"home",15], [53,42,"answer",12],
    [71,47,"sky",11], [87,43,"wood",15], [108,38,"dawn",17], [130,45,"sky",15],
    [154,38,"home",17], [177,42,"frost",12], [191,47,"answer",12],
    [210,43,"home",13], [225,38,"sky",10],
  ],
  frontales: [
    [0,35,"shadow",19], [21,38,"sky",18], [49,38,"wood",13], [66,40,"wood",11],
    [83,43,"dawn",17], [126,45,"answer",18], [191,35,"shadow",17],
    [214,38,"dawn",24], [244,45,"sky",21], [266,38,"home",26],
  ],
  gypaete: [
    [0,40,"frost",13], [38,35,"shadow",19], [77,38,"sky",27], [111,45,"sky",26],
    [157,40,"answer",21], [191,38,"shadow",14], [210,43,"dawn",14],
  ],
  goutte: [
    [0,33,"shadow",18], [32,43,"water",18], [62,40,"water",19], [91,45,"water",16],
    [118,50,"water",19], [151,38,"shadow",13], [193,31,"frost",28],
    [227,38,"sky",21], [265,43,"water",15], [285,50,"sky",11],
  ],
  eclipse: [
    [0,43,"home",22], [28,40,"answer",17], [55,38,"shadow",19], [84,31,"shadow",21],
    [138,43,"frost",25], [181,40,"dawn",19], [212,43,"sky",21],
  ],
  loup: [
    [0,31,"shadow",14], [23,38,"wood",11], [48,35,"shadow",16], [74,38,"home",19],
    [103,40,"water",12], [121,31,"shadow",15],
  ],
  automnes: [
    [0,38,"dawn",24], [33,45,"water",15], [55,43,"dawn",25], [86,40,"wood",15],
    [106,38,"dawn",27], [141,35,"shadow",16], [158,31,"frost",10], [190,38,"dawn",16], [210,38,"answer",23],
  ],
  braise: [
    [0,33,"wood",11], [17,38,"wood",15], [38,45,"frost",13], [59,50,"sky",19],
    [87,45,"sky",20], [116,40,"answer",21], [148,33,"home",18],
  ],
  souffle: [
    [0,38,"wood",21], [42,43,"wood",17], [72,45,"water",18], [108,35,"sky",22],
    [149,30,"shadow",25], [197,35,"frost",16], [236,43,"water",22], [265,38,"sky",19],
  ],
  aube: [
    [0,38,"shadow",12], [15,38,"dawn",17], [40,35,"frost",16], [61,38,"dawn",22],
    [86,45,"answer",15], [104,50,"sky",21], [133,50,"dawn",19],
    [158,45,"water",19], [183,38,"answer",22], [212,38,"home",18],
  ],
  lac: [
    [0,38,"shadow",12], [17,40,"water",18], [39,35,"wood",15], [59,40,"water",19],
    [82,47,"frost",16], [108,52,"sky",22], [143,47,"answer",16],
    [164,40,"water",19], [188,35,"frost",17], [212,38,"home",18],
  ],
  retour: [
    [0,38,"shadow",12], [16,43,"home",17], [43,38,"answer",16], [68,35,"wood",17],
    [94,43,"home",21], [120,35,"shadow",14], [151,38,"frost",24],
    [179,45,"sky",17], [207,50,"answer",22], [237,43,"home",19], [272,38,"home",18],
  ],
  // A pair of bright notes answers the lamps. The storm plays alone.
  luciole: [
    [0, 45, "water", 12], [15, 40, "answer", 12], [31, 43, "home", 14],
    [49, 38, "sky", 17], [66, 35, "shadow", 10],
    [108, 40, "sky", 17], [129, 38, "frost", 12], [145, 43, "home", 13],
    [161, 45, "water", 12],
  ],
  // Low strings on the approach. Let the final two rolls of thunder
  // decay in the valley before the first high notes on the crest.
  orage: [
    [0, 35, "shadow", 12], [35, 38, "shadow", 11], [72, 33, "shadow", 12],
    [96, 35, "shadow", 10], [136, 38, "shadow", 12],
    [208, 43, "sky", 11], [221, 38, "answer", 12],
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
  // Let the wind, thunder and the meadow at dusk have whole scenes to
  // themselves. The first notes after a bend arrive in the open air.
  traversee: [
    [0, 38, "dawn", 21], [35, 45, "answer", 17], [66, 43, "home", 15],
    [95, 40, "water", 19], [126, 38, "wood", 14],
    [185, 35, "sky", 17], [216, 40, "frost", 14], [246, 38, "dawn", 17],
    [276, 43, "water", 16], [304, 35, "shadow", 13],
    [369, 38, "answer", 14], [396, 40, "sky", 17], [425, 45, "dawn", 18],
    [487, 43, "home", 15], [516, 38, "frost", 17], [544, 40, "sky", 16],
    [575, 38, "home", 18],
  ],
};

export function scoreFor(story) {
  return arrange(story, scores[story] ?? []);
}

function arrange(story, cues) {
  return cues.flatMap(([start, bass, name, length]) => {
    const glass = name === "sky" || name === "frost" ||
      (story === "automnes" && name === "dawn" && (start === 0 || start >= 168));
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

function schedule(ctx, bus, players, score) {
  let cursor = 0;
  return (seconds, at) => {
    // Schedule just ahead of the renderer's 100 ms polls. After a seek
    // pick up sustained notes at their current age, never replay the attacks.
    while (cursor < score.length && score[cursor].start <= seconds + .18) {
      const event = score[cursor++];
      const delta = event.start - seconds;
      if (delta + event.length > .04)
        play(ctx, bus, players, event, at + Math.max(0, delta), Math.max(0, -delta));
    }
  };
}

// Borrow a complete phrase, including its original harmony and timing.
// Weather or light changes can colour the next entrance without cutting a note.
export function haltTheme(scene) {
  if (scene.rain >= 4 || scene.thunder) return ["orage", "shadow"];
  if (scene.ridge === "sommet") return ["gypaete", "sky"];
  if (scene.ridge === "col") return ["traversee", "answer"];
  const lake = scene.shore != null && scene.shore <= 55;
  if (scene.rain > 0) return ["goutte", "water"];
  if (scene.sun < -6) {
    if (lake) return ["songe", "water"];
    if (scene.forest) return ["loup", "wood"];
    if (scene.altitude >= 2600) return ["frontales", "sky"];
    return ["etoiles", "sky"];
  }
  if (scene.sun < 0 && scene.azimuth > 180 && !lake && !scene.snow && !scene.rock && !scene.forest)
    return ["luciole", "sky"];
  if (scene.sun < 0 && scene.azimuth > 180) return ["braise", "wood"];
  if (scene.sun < 10) return scene.azimuth < 180 ? ["aube", "dawn"] : ["retour", "home"];
  if (lake) return ["lac", "water"];
  if (scene.snow) return ["eclipse", "frost"];
  if (scene.wind >= 25) return ["gypaete", "sky"];
  if (scene.altitude >= 2600) return ["traversee", "frost"];
  if (scene.forest) return ["automnes", "wood"];
  if (scene.altitude < 1900) return ["souffle", "wood"];
  return ["traversee", "answer"];
}

export function haltPlayer(ctx, bus, players) {
  let phrase, start, next, entrance, index;
  return (scene, at) => {
    if (!scene) {
      phrase = null;
      return;
    }
    if (!phrase || at >= next) {
      const [story, motif] = haltTheme(scene);
      // Start on the chosen motif, then follow the score's progression
      // until the landscape calls for another theme.
      const cues = scores[story];
      const first = cues.findIndex(cue => cue[2] === motif);
      index = entrance === cues[first] ? (index + 1) % cues.length : first;
      entrance = cues[first];
      const cue = cues[index];
      // Retain the original cue time for timbre and stereo placement.
      const notes = arrange(story, [cue]).map(note => ({ ...note, start: note.start - cue[0] }));
      phrase = schedule(ctx, bus, players, notes);
      start = at;
      next = start + Math.max(...notes.map(n => n.start + n.length)) + 12;
    }
    phrase(at - start, at);
  };
}

export function scorePlayer(ctx, bus, story, players) {
  const advance = schedule(ctx, bus, players, scoreFor(story));
  let meteor = false;
  return (scene, at = ctx.currentTime) => {
    const seconds = scene.storySeconds;
    advance(seconds, at);
    const listening = story === "etoiles" || (story === "traversee" && seconds >= 500)
      || (story === "luciole" && seconds >= 110 && seconds < 132);
    if (scene.meteor && !meteor && listening) {
      const notes = story === "etoiles" && seconds >= 150 && seconds < 200 ? [79, 74, 83, 81] : [74, 81, 78, 76];
      const i = Math.floor(seconds) % notes.length;
      play(ctx, bus, players, { note: notes[i], length: 4, side: i % 2 ? .56 : -.56, voice: "glass" }, at);
    }
    meteor = scene.meteor;
  };
}
