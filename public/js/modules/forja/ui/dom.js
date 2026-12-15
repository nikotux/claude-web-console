export function node(tag, className = '', text = null) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== null && text !== undefined) element.textContent = String(text);
  return element;
}

export function iconNode(icon, name, size = 16) {
  const holder = node('span', 'fj-icon');
  holder.innerHTML = icon(name, { size });
  return holder;
}

export function percent(current, maximum) {
  const value = Number(current) || 0;
  const limit = Number(maximum) || 0;
  return limit > 0 ? Math.max(0, Math.min(100, (value / limit) * 100)) : 0;
}
