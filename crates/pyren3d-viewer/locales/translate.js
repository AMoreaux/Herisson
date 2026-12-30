const slot = /\{(\d+)\}/g;
const normalize = text => text.trim().replace(/\s+/gu, " ");
// Match fixed separators instead of applying an unbounded regular expression
// to player-supplied names. Substitutions are plain text, never HTML.
function match(text, parts) {
  if (!text.startsWith(parts[0]) || !text.endsWith(parts.at(-1))) return;
  const values = [];
  let start = parts[0].length;
  for (let i = 1; i < parts.length; i++) {
    const end = i === parts.length - 1 ? text.length - parts[i].length : text.indexOf(parts[i], start);
    if (end <= start) return;
    values.push(text.slice(start, end));
    start = end + parts[i].length;
  }
  return values;
}

// The standalone offline catalogue only needs the common route labels.
export function createTranslator(messages, contextual) {
  // Only templates containing a separator may span multiple parts of a
  // status line. For example, "{0} gouttes" must not consume the whole line.
  const patterns = [[], []];
  for (const [source, translations] of Object.entries(messages)) {
    if (!source.includes("{0}")) continue;
    const parts = source.split(/\{\d+\}/);
    const anchor = parts.reduce((a, b) => a.length > b.length ? a : b);
    patterns[Number(source.includes(" · "))].push({ parts, anchor, translations });
  }
  for (const group of patterns) group.sort((a, b) => b.anchor.length - a.anchor.length);

  function lookup(text, index) {
    if (Object.hasOwn(messages, text)) return messages[text][index];
    for (const { parts, anchor, translations } of patterns[Number(text.includes(" · "))]) {
      if (!text.includes(anchor)) continue;
      const values = match(text, parts);
      if (values) return translations[index].replace(slot, (_, i) => values[i]);
    }
  }

  return function translated(source, language, element) {
    if (typeof source !== "string" || (language !== "en" && language !== "es")) return source;
    if (!/[a-zÀ-ÿ]/i.test(source)) return source;
    const index = language === "en" ? 0 : 1;
    const key = normalize(source);
    const scoped = contextual && element && contextual(key, index, element);
    if (scoped) return source.replace(key, () => scoped);
    // A separator can be at the edge of a text node next to a link or icon.
    let value = lookup(key, index) ?? (key.includes("·")
      ? key.split(/( *· *)/).map((part, i) => i % 2 ? part : lookup(part, index) ?? part).join("")
      : key);
    if (language === "en" && !Object.hasOwn(messages, key)) {
      value = value.replace(/(\d),(\d{1,2})(?= *(?:km|m|kg|g|L|°C|mm|%|h|s)(?![a-z]))/g, "$1.$2");
    }
    return value === key ? source : source.replace(source.trim(), () => value);
  };
}

const sources = new WeakMap();

// Live panels reconcile their French model with already translated nodes.
export function matchesSource(node, value, attr) {
  const previous = sources.get(node)?.get(attr);
  return !!previous && previous.source === value && previous.rendered === (attr ? node.getAttribute(attr) : node.data);
}

const labels = ["aria-label", "aria-description", "aria-valuetext", "title", "placeholder", "alt", "label"];
const skip = 'script, style, [contenteditable], [translate="no"], #mp-markers, #labels, #refuge-markers, #water-markers';

// Mutate only text and accessible labels. Never replace elements, change a
// form value or re-open a dialog. Keep the source on the node's lifetime so
// switching back, including mid-edit, restores the exact original wording.
export function localizePage(doc, translated) {
  const title = doc.title;
  let language;
  function paint(node, attr) {
    const value = attr ? node.getAttribute(attr) : node.data;
    const fields = sources.get(node);
    const previous = fields?.get(attr);
    if (previous?.rendered === value && previous?.language === language) return;
    const source = previous?.rendered === value ? previous.source : value;
    const rendered = source && translated(source, language, attr ? node : node.parentElement);
    if (source !== rendered) {
      if (!fields) sources.set(node, new Map());
      sources.get(node).set(attr, { source, rendered, language });
    } else fields?.delete(attr);
    if (rendered === value) return;
    if (attr) node.setAttribute(attr, rendered);
    else node.data = rendered;
  }
  function visit(node) {
    if (node.nodeType === Node.TEXT_NODE) return paint(node);
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches(skip)) return;
    // The game used explicit French on many panels. Inherit the page
    // language while preserving intentionally foreign credits and options.
    if (node.lang === "fr") node.removeAttribute("lang");
    for (const attr of labels) if (node.hasAttribute(attr)) paint(node, attr);
    // Without an explicit value, a translated option would change the
    // serialized form field and the identifiers read by the simulation.
    if (node.matches("option:not([value])")) node.setAttribute("value", node.value);
    if (node.localName !== "textarea") for (const child of node.childNodes) visit(child);
  }
  const changes = new MutationObserver(records => {
    for (const { type, target, addedNodes, attributeName } of records) {
      if (!target.isConnected) continue;
      const parent = type === "characterData" ? target.parentElement : target;
      if (parent.closest(skip) || parent.localName === "textarea") continue;
      if (type === "childList") {
        for (const child of addedNodes) if (child.parentNode === target) visit(child);
      } else paint(target, attributeName ?? undefined);
    }
  });
  return next => {
    changes.disconnect();
    language = next;
    doc.documentElement.lang = language;
    if (title) doc.title = translated(title, language);
    visit(doc.body);
    if (language !== "fr") changes.observe(doc.body, {
      childList: true, subtree: true, characterData: true, attributeFilter: labels,
    });
  };
}
