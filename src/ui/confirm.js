// A question in a box in the middle, over everything (the lobby's wrong-aircraft warning, leaving a match early): a
// title with a red warning triangle, a line under it, its buttons, and a red square with a red X in its top right
// corner to close it (as do Esc and a click outside the box).
const WARN = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6 L22.6 21 H1.4 Z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M12 9 V14.4" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="17.6" r="1.4" fill="currentColor"/></svg>`;
const X = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6 L18 18 M18 6 L6 18" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>`;
export { WARN };

// buttons: [{ label, icon (svg, optional), main (the filled one), act }]; onClose: when it goes, however; gives back a
// function that closes it
export function confirmBox({ title, text, extra, buttons = [], onClose, warn = true }) {   // (warn false: no triangle, a plain question)   // (extra: our own markup under the line)
  const el = document.createElement('div'); el.className = 'confirm';
  el.innerHTML = `<div class="cbox"><button class="cx" aria-label="Close">${X}</button><h3><i>${WARN}</i><span></span></h3><p></p><div class="cbtns"></div></div>`;
  el.querySelector('h3 span').textContent = title;
  if (!warn) el.querySelector('h3 i').remove();
  const p = el.querySelector('p'); if (text) p.textContent = text; else p.remove();
  if (extra) el.querySelector('.cbtns').insertAdjacentHTML('beforebegin', `<div class="cextra">${extra}</div>`);
  const close = () => { if (!el.isConnected) return; el.remove(); removeEventListener('keydown', key, true); onClose?.(); };
  const key = (e) => { if (e.code === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } };
  for (const b of buttons) {
    const e = document.createElement('button'); e.className = 'cbtn' + (b.main ? ' main' : '');
    e.innerHTML = `${b.icon ? `<i>${b.icon}</i>` : ''}<span></span>`; e.lastChild.textContent = b.label;
    e.addEventListener('click', () => { close(); b.act?.(); });
    el.querySelector('.cbtns').append(e);
  }
  el.querySelector('.cx').addEventListener('click', close);
  el.addEventListener('pointerdown', (e) => { if (e.target === el) close(); });
  addEventListener('keydown', key, true);
  document.body.append(el);
  return close;
}
