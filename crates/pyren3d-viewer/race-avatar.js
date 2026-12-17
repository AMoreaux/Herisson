export const avatars = {
  sommet: "Sommet",
  renard: "Renard",
  isard: "Isard",
  ours: "Ours",
  aigle: "Aigle",
  loup: "Loup",
};

export function avatarId(value) {
  return typeof value === "string" && Object.hasOwn(avatars, value) ? value : "sommet";
}

export function avatarIcon(value) {
  return `<svg class="bib-avatar" aria-hidden="true" viewBox="0 0 96 96"><use href="assets/race-avatars.svg#${avatarId(value)}"/></svg>`;
}

export function athleteIdentity(uid, storage) {
  let profile;
  try {
    if (uid) profile = JSON.parse((storage ?? localStorage).getItem("pyrenees3d.avatar.v1." + uid));
  } catch {
    // A missing or unreadable local profile is equivalent to an empty one.
  }
  return {
    name: typeof profile?.alias === "string" ? profile.alias.trim().normalize("NFC") : "",
    badge: avatarId(profile?.badge),
  };
}
