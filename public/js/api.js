// Cliente de la API y estado global.

export const state = {
  me: null,        // datos del usuario
  perms: {},
  config: null,
  auth: null,
  notifications: JSON.parse(localStorage.getItem('crp_notifs') || '[]'),
  sound: localStorage.getItem('crp_sound') !== 'off',
};

export function saveNotifications() {
  state.notifications = state.notifications.slice(0, 40);
  localStorage.setItem('crp_notifs', JSON.stringify(state.notifications));
}

export async function api(path, { method = 'GET', body } = {}, attempt = 0) {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch { /* vacío */ }
  // Tablet bloqueada: se tapa todo con el aviso y la petición se queda esperando para siempre,
  // así ninguna pantalla ni comprobación periódica sigue funcionando por debajo.
  if (res.status === 423 && data.locked) { showLock(data); return new Promise(() => {}); }
  // El servidor pide reintentar si estaba guardando otro cambio a la vez.
  if ((res.status === 409 || res.status === 503) && data.retry && attempt < 3) {
    await new Promise((r) => setTimeout(r, 300 + Math.random() * 500 * (attempt + 1)));
    return api(path, { method, body }, attempt + 1);
  }
  if (res.status === 401 && path !== '/me') {
    window.dispatchEvent(new CustomEvent('crp:unauthorized'));
  }
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

export const post = (path, body = {}) => api(path, { method: 'POST', body });
export const del = (path) => api(path, { method: 'DELETE', body: {} });

function showLock({ title, message }) {
  if (document.getElementById('crp-lock')) return;
  const esc = (t) => String(t || '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  document.title = title || 'Tablet bloqueada';
  document.body.innerHTML = `<div class="lockdown" id="crp-lock" role="alertdialog" aria-modal="true" aria-labelledby="crp-lock-t">
    <div class="lockdown-card">
      <img class="lockdown-logo" src="/img/castelldefels-rp.webp" alt="Castelldefels RP">
      <div class="lockdown-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg></div>
      <h1 id="crp-lock-t">${esc(title)}</h1>
      <p>${esc(message)}</p>
    </div>
  </div>`;
}
