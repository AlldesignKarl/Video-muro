// Avisos al móvil: notificaciones del navegador aunque la tablet esté cerrada (112, pánico, mensajes...).
import { api, post } from '../api.js';
import { html, icon, toast, loading, timeAgo } from '../ui.js';

const b64 = (s) => {
  const p = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};
const sameKey = (sub, key) => {
  try {
    const a = new Uint8Array(sub.options.applicationServerKey || []), b = b64(key);
    return a.length === b.length && a.every((v, i) => v === b[i]);
  } catch { return true; }
};

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** Registra el service worker (lo usa también app.js al arrancar). */
export async function swRegistration() {
  if (!('serviceWorker' in navigator)) return null;
  try { return await navigator.serviceWorker.register('/sw.js'); } catch { return null; }
}

export async function pushView(el) {
  el.innerHTML = loading();
  const supported = pushSupported();
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const reg = supported ? await swRegistration() : null;
  let sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
  let info = await api(`/push${sub ? `?endpoint=${encodeURIComponent(sub.endpoint)}` : ''}`);
  let busy = false;

  const draw = () => {
    const perm = supported ? Notification.permission : 'unsupported';
    const on = !!sub && info.subscribed && perm === 'granted';
    el.innerHTML = html`
      <div class="pu-hero ${on ? 'on' : ''}">
        <div class="pu-bell">${icon('bell')}</div>
        <div class="grow">
          <h1>Avisos al móvil</h1>
          <p>${on ? 'Activados en este dispositivo. Te llegan aunque tengas la tablet cerrada.' : 'Recibe los avisos de la tablet en el móvil o el ordenador aunque la tengas cerrada: llamadas al 112, botón de pánico, mensajes...'}</p>
        </div>
        <span class="pu-state ${on ? 'on' : ''}">${on ? html`<span class="live-dot"></span> Activados` : 'Desactivados'}</span>
      </div>

      ${!supported ? html`<div class="card mt pu-help">
          <h2>${icon('info')} ${ios && !standalone ? 'En iPhone primero instala la tablet' : 'Este navegador no puede recibir avisos'}</h2>
          ${ios && !standalone ? html`<ol class="pu-steps"><li>Abre la tablet en <b>Safari</b>.</li><li>Pulsa <b>Compartir</b> ${icon('send', 'i-sm')} → <b>Añadir a pantalla de inicio</b>.</li><li>Abre la tablet desde el <b>icono nuevo</b> y vuelve aquí (Menú → Avisos al móvil).</li></ol><p class="muted">Hace falta iOS 16.4 o más nuevo.</p>`
            : html`<p class="muted">Usa Chrome, Edge, Firefox o Safari actualizados. En Android funciona directamente en Chrome.</p>`}
        </div>`
      : perm === 'denied' ? html`<div class="card mt pu-help warn">
          <h2>${icon('alert')} Has bloqueado las notificaciones</h2>
          <p class="muted">Pulsa el ${icon('lock', 'i-sm')} candado junto a la dirección de la web → <b>Notificaciones</b> → <b>Permitir</b>, y recarga la página. En el móvil también puede estar en Ajustes → Apps → Chrome → Notificaciones.</p>
        </div>`
      : html`<div class="btn-row mt">
          ${on ? html`<button class="btn btn-lg" id="pu-test">${icon('bell', 'i-sm')} Mandar un aviso de prueba</button>
            <button class="btn btn-lg btn-danger" id="pu-off">${icon('x', 'i-sm')} Desactivar en este dispositivo</button>`
            : html`<button class="btn btn-primary btn-lg grow" id="pu-on">${icon('bell')} Activar avisos en este dispositivo</button>`}
        </div>`}

      <div class="card mt">
        <div class="card-head"><h2>${icon('list')} Qué avisos quieres</h2><span class="muted">${on ? 'En este dispositivo' : 'Se guardan al activar'}</span></div>
        <div class="pu-cats">
          ${info.categories.map((c) => html`<label class="pu-cat">
            <div class="grow"><b>${c.name}</b><span>${c.desc}</span></div>
            <span class="tg"><input type="checkbox" data-cat="${c.key}" ${info.prefs[c.key] !== false ? 'checked' : ''} ${busy ? 'disabled' : ''}><i></i></span>
          </label>`)}
        </div>
      </div>

      ${info.devices.length ? html`<div class="card mt">
        <div class="card-head"><h2>${icon('phone')} Tus dispositivos con avisos</h2><span class="muted">${info.devices.length}</span></div>
        <div class="pu-devs">${info.devices.map((d) => html`<div class="pu-dev">${icon(/iPhone|Android/.test(d.device) ? 'phone' : 'server', 'i-sm')} <b>${d.device}</b><span class="muted">desde ${timeAgo(d.since)}</span></div>`)}</div>
        <p class="hint">Cada móvil u ordenador se activa por separado. Si cambias de personaje, los avisos siguen al que estés usando.</p>
      </div>` : ''}`;

    el.querySelector('#pu-on')?.addEventListener('click', activate);
    el.querySelector('#pu-off')?.addEventListener('click', deactivate);
    el.querySelector('#pu-test')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      try { await post('/push/test', { endpoint: sub.endpoint }); toast('Aviso de prueba enviado: mira las notificaciones.', 'success', { iconName: 'bell' }); }
      catch (err) { toast(err.message, 'error'); }
      e.target.disabled = false;
    });
    el.querySelectorAll('[data-cat]').forEach((cb) => cb.addEventListener('change', async () => {
      info.prefs[cb.dataset.cat] = cb.checked;
      if (!on) return;
      try { const r = await post('/push/prefs', { endpoint: sub.endpoint, prefs: info.prefs }); info.prefs = r.prefs; toast('Guardado.', 'success'); }
      catch (err) { toast(err.message, 'error'); cb.checked = !cb.checked; info.prefs[cb.dataset.cat] = cb.checked; }
    }));
  };

  async function activate() {
    const btn = el.querySelector('#pu-on');
    btn.disabled = true;
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { draw(); if (perm !== 'denied') toast('Hace falta permitir las notificaciones.', 'error'); return; }
      if (sub && !sameKey(sub, info.publicKey)) { await sub.unsubscribe().catch(() => {}); sub = null; }
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(info.publicKey) });
      await post('/push/subscribe', { subscription: sub.toJSON(), prefs: info.prefs });
      info = await api(`/push?endpoint=${encodeURIComponent(sub.endpoint)}`);
      draw();
      toast('¡Avisos activados en este dispositivo!', 'success', { iconName: 'bell' });
      post('/push/test', { endpoint: sub.endpoint }).catch(() => {});
    } catch (err) {
      toast(`No se han podido activar: ${err.message}`, 'error');
      btn.disabled = false;
    }
  }

  async function deactivate() {
    try {
      if (sub) { await post('/push/unsubscribe', { endpoint: sub.endpoint }); await sub.unsubscribe().catch(() => {}); }
      sub = null;
      info = await api('/push');
      draw();
      toast('Avisos desactivados en este dispositivo.', 'success');
    } catch (err) { toast(err.message, 'error'); }
  }

  draw();
}
