import { matchesSource } from "./language.js";

// Live updates must not unmount the pane being read. Even a temporary collapse
// can clamp the scroll position or cancel an ongoing touch gesture.
export function setText(node, value) {
  if (node.textContent !== value && !matchesSource(node.firstChild ?? node, value)) node.textContent = value;
}

// Only move a row that actually changed rank. Older browsers detach the row
// during insertBefore, so restore its focused control without following it.
export function moveRow(list, row, before) {
  if (row === before) return;
  if (list.moveBefore) return list.moveBefore(row, before);
  const focus = document.activeElement;
  list.insertBefore(row, before);
  if (focus && row.contains(focus)) focus.focus({ preventScroll: true });
}

// For declarative panels with delegated events. Dynamic entries use a stable
// data-row-key, never their current position. Only the reader changes open.
export function refreshPanel(panel, markup) {
  const template = document.createElement("template");
  template.innerHTML = markup;
  reconcileChildren(panel, template.content);
}

function samePart(a, b) {
  if (a?.nodeName !== b.nodeName) return false;
  const left = a.dataset, right = b.dataset;
  if (!left) return true;
  if (right.rowKey != null || left.rowKey != null) return left.rowKey === right.rowKey;
  return left.av === right.av && left.id === right.id && left.from === right.from && left.zone === right.zone;
}

function reconcileChildren(parent, next) {
  let current = parent.firstChild;
  let rows;
  for (const child of [...next.childNodes]) {
    if (!samePart(current, child)) {
      const key = child.dataset?.rowKey;
      if (key != null && !rows) {
        rows = new Map();
        for (let node = current; node; node = node.nextSibling)
          if (node.dataset?.rowKey != null) rows.set(node.dataset.rowKey, node);
      }
      const row = key != null && rows.get(key);
      if (row && row.parentNode === parent && row.nodeName === child.nodeName) {
        moveRow(parent, row, current);
        current = row;
      } else if (samePart(current?.nextSibling, child)) {
        const previous = current;
        current = current.nextSibling;
        previous.remove();
      } else {
        parent.insertBefore(child, current);
        continue;
      }
    }
    rows?.delete(child.dataset?.rowKey);
    if (!current.isEqualNode(child)) updateNode(current, child);
    current = current.nextSibling;
  }
  while (current) {
    const extra = current;
    current = extra.nextSibling;
    extra.remove();
  }
}

function updateNode(current, next) {
  if (current.nodeType !== Node.ELEMENT_NODE) {
    if (!matchesSource(current, next.data)) current.data = next.data;
    return;
  }
  for (const name of current.getAttributeNames()) {
    if (name !== "open" && !next.hasAttribute(name)) current.removeAttribute(name);
  }
  for (const { name, value } of next.attributes) {
    if (current.getAttribute(name) !== value && !matchesSource(current, value, name)) current.setAttribute(name, value);
  }
  reconcileChildren(current, next);
}
