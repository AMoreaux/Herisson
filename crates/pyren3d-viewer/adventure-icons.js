const disciplines = { Trail: "run", Trek: "trekking", Escalade: "pick", Alpinisme: "mountain" };

export function adventureIcon(icon) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><use href="assets/navigation.svg#${icon}"/></svg>`;
}

export const disciplineIcon = name => adventureIcon(disciplines[name] || "mountain");
