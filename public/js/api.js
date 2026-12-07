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
