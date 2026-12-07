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

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch { /* vacío */ }
  if (res.status === 401 && path !== '/me') {
    window.dispatchEvent(new CustomEvent('crp:unauthorized'));
  }
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

export const post = (path, body = {}) => api(path, { method: 'POST', body });
export const del = (path) => api(path, { method: 'DELETE', body: {} });
