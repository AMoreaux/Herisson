// Only the gesture key travels between players. Each recipient sees their own language.
export const gestures = Object.freeze({
  hello: ["Salut !", "Hi!", "¡Hola!"],
  nice: ["Bien joué !", "Well done!", "¡Bien hecho!"],
  thanks: ["Merci !", "Thanks!", "¡Gracias!"],
  rope: ["On s’encorde ?", "Rope up?", "¿Nos encordamos?"],
  wait: ["Attends-moi", "Wait for me", "Espérame"],
  follow: ["Suis-moi", "Follow me", "Sígueme"],
  slow: ["Ralentis", "Slow down", "Ve más despacio"],
  pause: ["Faisons une pause", "Take a break", "Hagamos una pausa"],
  lead: ["Je prends la tête ?", "Can I lead?", "¿Voy delante?"],
  back: ["Faisons demi-tour", "Turn back", "Demos media vuelta"],
  danger: ["Attention, danger !", "Danger!", "¡Cuidado, peligro!"],
  water: ["J’ai besoin d’eau", "I need water", "Necesito agua"],
  food: ["Je n’ai plus de nourriture", "Out of food", "Me he quedado sin comida"],
  tired: ["Je suis épuisé", "I’m exhausted", "Estoy agotado"],
  help: ["J’ai besoin d’aide", "I need help", "Necesito ayuda"],
});

export function translate(key, locale) {
  if (typeof key !== "string" || !Object.hasOwn(gestures, key)) return null;
  const code = locale?.toLowerCase().split("-")[0];
  return gestures[key][code === "en" ? 1 : code === "es" ? 2 : 0];
}
