import { createHash, randomBytes } from "node:crypto";
import { BibDenied, check } from "./race-rules.mjs";

const digest = (value) => createHash("sha256").update(value).digest("hex");

export const bibOwner = (id, uid) => digest(id + ":" + uid);

export function validateRequest(body, { uid, phone, owner, claimed }) {
  check(body && typeof body === "object");
  const { op } = body;
  if (phone !== undefined) {
    if (
      typeof phone !== "string" ||
      !/^[a-f0-9]{64}$/.test(phone) ||
      !["scan", "read", "forecast", "prepare", "act", "cheer", "unpair"].includes(op)
    )
      throw new BibDenied();
  } else {
    check(claimed || owner || (typeof uid === "string" && uid.length > 0), "Compte requis.");
    if (op === "list") {
      check(typeof uid === "string" && uid.length > 0, "Compte requis.");
      return;
    }
    check(["create", "join", "read", "forecast", "prepare", "act", "cheer", "pair", "unpair"].includes(op));
  }
}

// A QR code and the resulting device credential are never interchangeable.
// Only their digests live in the private, versioned race journal.
function mobileOwner(room, hash, scan, now) {
  const player = room.players.find((p) => p.phone?.hash === hash);
  if (!player || player.phone.pending !== scan || player.phone.until <= now) throw new BibDenied();
  return player.owner;
}

// Keep the original credentials intact. A concurrent write may revoke a
// pairing, so resolve the owner again on each read and each save retry.
export function resolveOwner(room, { uid, phone, owner }, op, now) {
  if (phone) return mobileOwner(room, digest(phone), op === "scan", now);
  if (owner?.startsWith("phone:")) return mobileOwner(room, owner.slice(6), false, now);
  return owner || bibOwner(room.id, uid);
}

export function pairPhone(room, me, op, now) {
  check(
    !me.phone || me.phone.pending || me.phone.until <= now,
    "Un téléphone est déjà associé. Déconnecte-le d’abord.",
  );
  const pending = op === "pair";
  const until = Math.min(now + (pending ? 120000 : 86400000), room.start + (room.limitHours ?? 12) * 3600000);
  check(until > now, "Course terminée.");
  const token = randomBytes(32).toString("hex");
  me.phone = { hash: digest(token), pending, until };
  return { token, until };
}
