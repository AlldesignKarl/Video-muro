// Tablet · Castelldefels RP — arranque, menú, rutas y notificaciones en tiempo real.
import { state, api, post, saveNotifications } from './api.js';
import { html, icon, toast, timeAgo, emptyState, esc } from './ui.js';
import { dniCard, bindDniFlip } from './dni.js';
import { SERVICE_ICON, changeDuty } from './views/common.js';
import * as CM from './views/common.js';
import * as C from './views/citizen.js';
import * as P from './views/police.js';
import * as E from './views/emergency.js';
import * as A from './views/admin.js';
import * as V from './views/assets.js';
import * as J from './views/joint.js';
import * as K from './views/corps.js';
import * as S from './views/section.js';
import * as PJ from './views/characters.js';
import * as HV from './views/hospital.js';
import * as DN from './views/complaints.js';
import * as HM from './views/home.js';
import * as SO from './views/social.js';
import * as ER from './views/erlc.js';
import * as MAP from './views/erlcmap.js';
import * as GAME from './views/game.js';
import * as SU from './views/support.js';
import * as PU from './views/push.js';
import * as BOT from './views/bot.js';

const root = document.getElementById('root');
// Avisos en tiempo real: la tablet pregunta al servidor cada pocos segundos.
const poller = { gen: 0, timer: null, last: null, tick: null };
const events = {
  close() { poller.gen++; poller.tick = null; clearTimeout(poller.timer); },
};
let current = { ctx: null };

/* =========================================================
   Barra de estado (hora, fecha, batería)
   ========================================================= */
function tickClock() {
  const now = new Date();
  document.getElementById('sb-time').textContent = now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  document.getElementById('sb-date').textContent = now.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
  const lc = document.getElementById('lock-clock');
  if (lc) {
    lc.textContent = now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
    document.getElementById('lock-date').textContent = now.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
  }
}
setInterval(tickClock, 5000);
tickClock();
function setBattery(level) {
  const pct = Math.round(level * 100);
  document.getElementById('sb-bat-pct').textContent = `${pct}%`;
  const lvl = document.getElementById('sb-bat-lvl');
  lvl.style.width = `${pct}%`;
  lvl.style.background = pct <= 20 ? '#ef4444' : '#fff';
}
if (navigator.getBattery) {
  navigator.getBattery().then((b) => { setBattery(b.level); b.addEventListener('levelchange', () => setBattery(b.level)); }).catch(() => setBattery(1));
} else setBattery(1);

/* =========================================================
   Sonido de avisos
   ========================================================= */
let actx = null;
document.addEventListener('pointerdown', () => {
  if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* sin audio */ } }
  if (actx?.state === 'suspended') actx.resume();
});
function beep(kind) {
  if (!state.sound || !actx || kind === 'none') return;
  const seqs = {
    police: [[960, .13], [720, .13], [960, .13], [720, .13], [960, .13], [720, .18]],
    alert: [[740, .14], [988, .26]],
    info: [[880, .09], [1175, .12]],
  };
  let t = actx.currentTime + .02;
  for (const [f, d] of seqs[kind] || seqs.info) {
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = kind === 'police' ? 'square' : 'sine';
    o.frequency.value = f;
    g.gain.setValueAtTime(.0001, t);
    g.gain.exponentialRampToValueAtTime(kind === 'police' ? .06 : .16, t + .015);
    g.gain.exponentialRampToValueAtTime(.0001, t + d);
    o.connect(g).connect(actx.destination);
    o.start(t); o.stop(t + d + .02);
    t += d + .02;
  }
}

/* =========================================================
   Notificaciones
   ========================================================= */
function notify({ title, message, kind = 'info', color, iconName, urgent = false, sound = 'info', link = null }) {
  state.notifications.unshift({ id: Date.now() + Math.random(), title, message, kind, color, iconName, link, ts: Date.now(), read: false });
  saveNotifications();
  updateBell();
  toast(message, kind, { title, color, iconName, urgent, onClick: link ? () => go(link) : null });
  beep(sound);
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    try { new Notification(title, { body: message, icon: '/img/icon-192.png', tag: String(Date.now()) }); } catch { /* sin permiso */ }
  }
}

function updateBell() {
  const b = document.getElementById('bell-count');
  if (!b) return;
  const n = state.notifications.filter((x) => !x.read).length;
  b.textContent = n > 9 ? '9+' : n;
  b.hidden = !n;
}

function toggleNotifPanel() {
  const existing = document.getElementById('notif-panel');
  if (existing) { existing.remove(); return; }
  const panel = document.createElement('div');
  panel.id = 'notif-panel';
  panel.className = 'notif-panel';
  const list = state.notifications;
  const canAsk = 'Notification' in window && Notification.permission === 'default';
  panel.innerHTML = html`
    <div class="np-head">
      <b>Notificaciones</b>
      <div class="flex">
        <button class="icon-btn" data-np="sound" title="${state.sound ? 'Silenciar' : 'Activar sonido'}">${icon(state.sound ? 'volume' : 'mute')}</button>
        <button class="btn btn-sm btn-ghost" data-np="clear">Limpiar</button>
      </div>
    </div>
    ${canAsk ? html`<div style="padding:10px 14px 0"><button class="btn btn-sm btn-block" data-np="perm">${icon('bell')} Avisarme aunque la tablet esté en segundo plano</button></div>` : ''}
    <div class="np-list">
      ${list.length ? list.map((n) => html`
        <div class="notif-item ${n.read ? '' : 'unread'}" style="--c:${n.color || '#7c9bff'};${n.link ? 'cursor:pointer' : ''}" data-link="${n.link || ''}">
          <div class="t-ico">${icon(n.iconName || 'bell')}</div>
          <div><b>${n.title || 'Aviso'}</b><p>${n.message}</p><small>${timeAgo(n.ts)}</small></div>
        </div>`) : emptyState('bell', 'Sin notificaciones', '')}
    </div>`;
  root.querySelector('.app').appendChild(panel);
  state.notifications.forEach((n) => { n.read = true; });
  saveNotifications();
  updateBell();
  panel.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-np]');
    if (b?.dataset.np === 'sound') {
      state.sound = !state.sound;
      localStorage.setItem('crp_sound', state.sound ? 'on' : 'off');
      panel.remove(); toggleNotifPanel();
    } else if (b?.dataset.np === 'clear') {
      state.notifications = []; saveNotifications(); panel.remove(); updateBell();
    } else if (b?.dataset.np === 'perm') {
      await Notification.requestPermission(); panel.remove(); toggleNotifPanel();
    } else {
      const item = e.target.closest('[data-link]');
      if (item?.dataset.link) { panel.remove(); go(item.dataset.link); }
    }
  });
  setTimeout(() => document.addEventListener('mousedown', function off(ev) {
    if (!panel.contains(ev.target) && !ev.target.closest('#bell')) { panel.remove(); document.removeEventListener('mousedown', off); }
    if (!panel.isConnected) document.removeEventListener('mousedown', off);
  }), 0);
}

/* =========================================================
   Tiempo real
   ========================================================= */
function connectEvents() {
  events.close();
  const gen = poller.gen;
  poller.last = null;
  const handlers = {};
  const on = (type, fn) => { handlers[type] = fn || null; };
  const dispatch = (type, d) => {
    if (!(type in handlers)) return;
    handlers[type]?.(d);
    try { current.ctx?.onEvent?.(type, d); } catch (err) { console.error(err); }
  };
  let busy = false;
  const tick = async () => {
    if (gen !== poller.gen || busy) return;
    busy = true;
    clearTimeout(poller.timer);
    // La petición espera en el servidor hasta que llega un aviso (máx. 20 s). Los servicios esperan
    // siempre; el resto, solo con la tablet a la vista (si no, mira cada minuto).
    const waiting = !document.hidden || state.perms.joint || state.perms.hospital || state.perms.admin;
    let delay = waiting ? 250 : 60000;
    try {
      const q = poller.last === null ? '' : `?after=${poller.last}${waiting ? '&wait=1' : ''}`;
      const data = await api(`/events${q}`);
      if (gen !== poller.gen) return;
      poller.last = data.last;
      for (const e of data.events) dispatch(e.type, e.data || {});
    } catch (err) {
      delay = 5000; // sin conexión: se reintenta
      // Le han anulado el DNI: vuelve a la pantalla de sacárselo.
      if (/sacarte el DNI/.test(err?.message || '')) refreshMe();
    } finally {
      busy = false;
    }
    if (gen === poller.gen) poller.timer = setTimeout(tick, delay);
  };
  poller.tick = tick;
  on('alert:new', (a) => {
    const s = state.config.services[a.service] || {};
    notify({
      title: `Aviso 112 · ${s.name || a.service}`, message: `${a.location} — ${a.message}`,
      color: s.color, iconName: SERVICE_ICON[a.service] || 'siren', urgent: true, sound: 'alert',
      link: a.service === 'policia' ? 'policia/avisos' : a.service === 'grua' ? 'taller' : 'emergencias',
    });
  });
  on('duty:update');
  // Hospital de Viladecans: al personal le avisa de cada cita nueva; al paciente, de su cita o informe.
  on('weapons:request', (d) => notify({ title: 'Licencias de armas · Nueva solicitud', message: `${d.who} pide la licencia de la ${d.weapon}`, color: '#f2b84b', iconName: 'gun', sound: 'info', link: `admin/licencias/${d.id}` }));
  on('weapons:decided', () => {});
  // Botón de pánico: suena fuerte para policía, sanitarios y hospital (menos a quien lo pulsó).
  on('panic:new', (d) => {
    if (d.userId === state.me.id) return;
    notify({ title: '¡BOTÓN DE PÁNICO!', message: `${d.label} necesita ayuda urgente${d.street ? ` · ${d.street}${d.postal ? ` (CP ${d.postal})` : ''}` : ''}`, color: '#ef4444', iconName: 'alert', urgent: true, sound: 'alert', link: `${GAME.mapService() ? 'erlc/mapa' : 'inicio'}?panic=${d.id}` });
  });
  on('panic:resolved', (d) => { if (d.userId !== state.me.id) toast(`Aviso de pánico de ${d.label} resuelto por ${d.resolvedLabel}.`, 'success', { title: 'Pánico resuelto', iconName: 'check' }); });
  on('erlc:assigned', (d) => notify({ title: `Te asignan la llamada 112 · ${d.number}`, message: `${d.description || 'Sin descripción'}${d.where ? ` · ${d.where}` : ''} (${d.by})`, color: '#ef4444', iconName: 'bell', urgent: true, sound: 'alert', link: `erlc/mapa?call=${d.number}` }));
  // Staff: suplantaciones en el juego, tickets de soporte.
  on('erlc:impostor', (d) => notify({ title: 'Posible suplantación en ER:LC', message: `@${d.name} está en ${d.team}. ${d.reason}`, color: '#f59e0b', iconName: 'alert', urgent: true, sound: 'police', link: 'admin/vigilancia' }));
  on('erlc:impostor-update');
  on('radio:msg', (d) => {
    const m = d.message;
    if (!m?.urgent || m.author?.id === state.me.id) return;
    notify({ title: `📻 Radio · ${m.code.key} ${m.code.label}`, message: `${m.author.name} (${m.author.short})${m.location ? ` · ${m.location}` : ''}${m.body ? ` — ${m.body}` : ''}`, color: '#ef4444', iconName: 'siren', urgent: true, sound: 'alert', link: 'conjunta?tab=chat' });
  });
  on('erlc:modcall', (d) => notify({ title: 'Llamada al staff en ER:LC', message: `@${d.caller} pide un moderador en el juego.`, color: '#818cf8', iconName: 'bell', sound: 'info', link: 'admin/erlc' }));
  on('ticket:new', (d) => notify({ title: `Ticket de soporte #${d.id}`, message: `${d.who} · ${d.category}: ${d.subject}`, color: '#f2b84b', iconName: 'chat', sound: 'info', link: `admin/tickets/${d.id}` }));
  on('bot:event', (d) => { if (location.hash !== '#/bot' && d.status === 'ok' && d.kind !== 'test') notify({ title: 'Bot de Discord', message: d.title, color: '#5865f2', iconName: 'discord', sound: 'info', link: 'bot' }); });
  on('ticket:msg', (d) => { if (location.hash !== `#/admin/tickets/${d.id}`) notify({ title: `Ticket #${d.id} · ${d.subject}`, message: d.closed ? `${d.who} ha cerrado el ticket.` : `${d.who} ha contestado.`, color: '#f2b84b', iconName: 'chat', sound: 'info', link: `admin/tickets/${d.id}` }); });
  on('ticket:update');
  on('ticket:reply', (d) => { if (location.hash !== `#/soporte/${d.id}`) notify({ title: `Soporte · ${d.subject}`, message: d.closed ? `${d.by} ha cerrado tu ticket.` : `${d.by}: ${d.text}`, color: '#f2b84b', iconName: 'chat', sound: 'info', link: `soporte/${d.id}` }); });
  on('sanction:new', (d) => notify({ title: d.revoked ? 'Sanción retirada' : `Has recibido un ${d.typeName.toLowerCase()} del staff`, message: d.revoked ? `${d.by} ha retirado tu ${d.typeName.toLowerCase()}: «${d.reason}»` : `«${d.reason}» · ${d.by}`, kind: d.revoked ? 'success' : 'danger', color: '#ef4444', iconName: 'gavel', urgent: !d.revoked, sound: d.revoked ? 'info' : 'alert', link: 'soporte' }));
  on('hospital:new', (d) => notify({ title: 'Hospital · Nueva cita', message: `${d.patient} pide cita de ${d.specialty}`, color: '#10b981', iconName: 'calendar', sound: 'info', link: 'hv' }));
  on('hospital:update');
  // Denuncias: a la policía le avisa de cada denuncia nueva; al denunciante, de cada cambio.
  on('complaint:new', (d) => notify({ title: `Nueva denuncia · ${d.number}`, message: `${d.by} denuncia a ${d.against} (${d.category})`, color: '#2f6bff', iconName: 'gavel', sound: 'info', link: 'policia/denuncias' }));
  on('complaint:update');
  // Mensajes privados: aviso salvo si ya tienes abierta esa conversación.
  on('msg:new', (d) => {
    const open = location.hash === `#/mensajes/${d.from?.id}`;
    if (!open) state.me.unreadMessages = (state.me.unreadMessages || 0) + 1;
    updateChrome();
    if (!open) notify({ title: `Mensaje de ${d.from?.name || 'alguien'}`, message: d.body, color: '#34d399', iconName: 'message', sound: 'info', link: `mensajes/${d.from?.id}` });
  });
  on('msg:read');
  on('complaint:you', (d) => notify({ title: 'Tu denuncia', message: d.message, kind: d.kind || 'info', color: '#2f6bff', iconName: 'gavel', sound: 'info', link: 'denuncias' }));
  on('hospital:you', (d) => notify({ title: 'Hospital de Viladecans', message: d.message, kind: d.kind || 'info', color: '#10b981', iconName: 'hospital', sound: 'info', link: 'hospital' }));
  // Radio conjunta: suena para el servicio al que se pide ayuda; a quien la pidió le avisa cuando alguien va.
  on('joint:new', (r) => {
    if (r.from?.id === state.me.id) return;
    const mine = state.config.factions[state.me.job.faction]?.service;
    if (r.target !== mine) return;
    const s = state.config.services[r.target] || {};
    notify({
      title: `Radio conjunta · ${r.from.short} pide ${r.kind}`, message: `${r.location}${r.message ? ` — ${r.message}` : ''}`,
      color: s.color || '#14b8a6', iconName: 'radio', urgent: !!r.urgent, sound: r.urgent ? 'alert' : 'info', link: 'conjunta',
    });
  });
  on('joint:update', (r) => {
    if (r.from?.id !== state.me.id || !r.by || !r.going || r.by.id === state.me.id) return;
    notify({ title: 'Radio conjunta', message: `${r.by.rankName} ${r.by.name} (${r.by.short}) va en camino: ${r.kind} · ${r.location}`, color: '#14b8a6', iconName: 'radio', sound: 'info', link: 'conjunta' });
  });
  on('alert:update');
  // Canal del cuerpo: aviso discreto cuando otro agente publica o cambia un plan.
  on('corps:update', (d) => {
    if (!d.what || d.byId === state.me.id) return;
    const f = state.config.factions[state.me.job.faction] || {};
    notify({ title: 'Canal Policía', message: `${d.what} · ${d.by}`, color: f.color || '#2f6bff', iconName: f.logo ? `logo:${f.logo}` : 'shield', sound: 'info', link: 'policia/canal' });
  });
  // Secciones (UPR, UIP, GEO...): avisos del jefe, menciones, solicitudes y cambios en tu sección.
  on('section:msg', (d) => {
    const m = d.message;
    if (!m || m.author.id === state.me.id) return;
    if (location.hash === `#/policia/seccion/${d.section}`) return; // ya lo está viendo
    const link = `policia/seccion/${d.section}`;
    if (d.readonly) notify({ title: `${d.sectionName} · #${d.channel}`, message: `${m.author.name}: ${m.body}`, color: '#f59e0b', iconName: 'megaphone', sound: 'info', link });
    else if (S.mentionsMe(m.body, null)) notify({ title: `${d.sectionName} · te mencionan en #${d.channel}`, message: `${m.author.name}: ${m.body}`, color: '#7c9bff', iconName: 'chat', sound: 'info', link });
  });
  on('section:you', (d) => {
    const link = d.removed || d.rejected ? 'policia/canal' : `policia/seccion/${d.section}`;
    const message = d.joined ? `Ya formas parte de ${d.sectionName}${d.callsign ? `. Tu indicativo: ${d.callsign}` : ''}.`
      : d.promoted ? `Ahora eres jefe de ${d.sectionName}.` : d.role === 'miembro' ? `Ya no eres jefe de ${d.sectionName}.`
        : d.removed ? `${d.by} te ha sacado de ${d.sectionName}.` : d.rejected ? `No te han aceptado en ${d.sectionName} por ahora.` : '';
    if (message) notify({ title: `Sección ${d.short}`, message, kind: d.removed || d.rejected ? 'warning' : 'success', iconName: 'layers', sound: 'info', link });
  });
  on('section:request', (d) => notify({ title: `Sección ${d.sectionName}`, message: `${d.by} pide entrar${d.note ? `: «${d.note}»` : ''}`, color: '#f59e0b', iconName: 'users', sound: 'info', link: `policia/seccion/${d.section}` }));
  on('section:update');
  on('vehicle:new', (v) => notify({
    title: 'Vehículo buscado', message: `${[v.plate, v.model, v.color].filter(Boolean).join(' · ')} — ${v.reason}`,
    color: '#2f6bff', iconName: 'car', urgent: true, sound: 'police', link: 'policia/vehiculos',
  }));
  on('vehicle:update');
  on('wanted:new', (d) => notify({
    title: 'BUSCA Y CAPTURA', message: `${d.person.name} (${d.person.dni}) — ${d.reason}`,
    color: '#ef4444', iconName: 'target', urgent: true, sound: 'police', link: `policia/persona/${d.person.id}`,
  }));
  on('wanted:clear', (d) => toast(`${d.person.name} ya no está en busca y captura.`, 'success', { title: 'Busca y captura' }));
  on('record:new');
  on('me:update', async (d) => {
    if (d.message) notify({ title: d.title || 'Tablet', message: d.message, kind: d.kind || 'info', sound: d.kind === 'danger' ? 'alert' : 'info', link: d.link || null, iconName: d.link === 'armas' ? 'gun' : undefined, urgent: !!d.title });
    await refreshMe(!!d.refresh);
  });
  on('kicked', () => kicked());
  tick();
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) poller.tick?.();
});

async function refreshMe(full = false) {
  try {
    const data = await api('/me');
    if (!data.authenticated) return kicked();
    const permsBefore = JSON.stringify(state.perms);
    state.me = data.user;
    state.perms = data.perms;
    if (!state.me.registered) return renderRegister();
    if (full || permsBefore !== JSON.stringify(state.perms)) {
      renderShell();
      route();
    } else {
      updateChrome();
      current.ctx?.onEvent?.('me', state.me);
    }
  } catch { /* se reintentará */ }
}

function kicked() {
  events?.close();
  root.innerHTML = html`
    <div class="kick-screen view-enter"><div class="locked-screen">
      <div class="ls-ico">${icon('door')}</div>
      <h2>Sesión cerrada</h2>
      <p>La administración te ha expulsado de la tablet o tu sesión ha caducado.</p>
      <button class="btn btn-primary mt">Volver al inicio</button>
    </div></div>`;
  root.querySelector('button').onclick = () => { location.href = '/'; };
}
window.addEventListener('crp:unauthorized', kicked);

/* =========================================================
   Inicio de sesión
   ========================================================= */
const LOGIN_ERRORS = {
  config: 'El inicio de sesión con Discord aún no está configurado en el servidor.',
  cancelled: 'Has cancelado el inicio de sesión.',
  state: 'La solicitud ha caducado. Vuelve a intentarlo.',
  discord: 'Discord no ha respondido. Vuelve a intentarlo.',
  banned: 'La administración ha bloqueado tu acceso a la tablet.',
  device: 'Este botón ya no vale: vuelve a descargarlo desde Modo juego (o inicia sesión aquí).',
  busy: 'El servidor estaba ocupado. Vuelve a intentarlo.',
  limit: 'La tablet ha llegado al límite gratuito de guardado de este mes. El propietario puede conectar una base de datos gratuita para quitarlo.',
  owner: 'El enlace de propietario no es válido.',
};
const LOGIN_INFO = {
  owner_login: 'Enlace de propietario aceptado: inicia sesión y tu cuenta tendrá el Panel de Administración.',
};

function renderLogin() {
  const params = new URLSearchParams(location.search);
  const error = LOGIN_ERRORS[params.get('error')];
  const info = LOGIN_INFO[params.get('error')];
  if (params.has('error')) history.replaceState(null, '', '/');
  const { auth, config } = state;
  root.innerHTML = html`
    <div class="lock view-enter">
      <div>
        <div class="lock-clock" id="lock-clock"></div>
        <div class="lock-date" id="lock-date"></div>
        <div class="lock-brand"><img src="${SERVER_LOGO}" alt=""><div><b>${config.serverName}</b><span>Servidor de rol · Emergency Response: Liberty County</span></div></div>
      </div>
      <div class="login-card">
        <h1>Bienvenido/a</h1>
        <p>Inicia sesión con tu cuenta de Discord para acceder a la tablet: tu DNI, el banco, tu empleo y los servicios de la ciudad.</p>
        ${error ? html`<div class="form-error mb">${error}</div>` : ''}
        ${info ? html`<div class="form-info mb">${info}</div>` : ''}
        ${!auth.discordConfigured && !auth.guestLogin ? html`<div class="form-error mb">Falta configurar DISCORD_CLIENT_ID y DISCORD_CLIENT_SECRET en el servidor.</div>` : ''}
        <a class="btn-discord${auth.discordConfigured ? '' : ' is-off'}" href="/auth/discord">${icon('discord')} ${auth.discordConfigured ? 'Iniciar sesión con Discord' : 'Discord · muy pronto'}</a>
        ${auth.guestLogin ? html`
          <form class="login-guest" id="guest-form">
            <div class="login-sep"><span>${auth.discordConfigured ? 'o entra sin Discord' : 'Mientras tanto, entra con tu nombre'}</span></div>
            <div class="flex"><input class="input" name="name" placeholder="Tu nombre o usuario de Roblox" required minlength="2" maxlength="24" autocomplete="nickname"><button class="btn btn-primary">Entrar</button></div>
            <small>Acceso provisional: se guarda en este dispositivo. ${auth.discordConfigured ? '' : 'Cuando se active Discord, entra con Discord y tendrás tu foto de perfil en el DNI.'}</small>
            <div class="form-error mt" hidden></div>
          </form>` : ''}
        <div class="login-feats">
          <div>${icon('id')} DNI con tu foto</div>
          <div>${icon('bank')} Banco y nóminas</div>
          <div>${icon('siren')} Avisos al 112</div>
          <div>${icon('shield')} Zonas de servicio</div>
        </div>
        ${auth.devLogin ? html`
          <form class="login-dev" action="/auth/dev" method="get">
            <small>Modo pruebas activo (DEV_LOGIN): entrar sin Discord</small>
            <div class="flex"><input class="input" name="name" placeholder="nombre de prueba" required maxlength="20"><button class="btn">Entrar</button></div>
          </form>` : ''}
      </div>
    </div>`;
  tickClock();
  const gf = document.getElementById('guest-form');
  if (gf) {
    gf.onsubmit = async (e) => {
      e.preventDefault();
      const btn = gf.querySelector('button');
      const err = gf.querySelector('.form-error');
      btn.disabled = true;
      err.hidden = true;
      try {
        const res = await fetch('/auth/guest', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: gf.elements.name.value }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'No se ha podido entrar. Inténtalo otra vez.');
        location.replace('/');
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
        btn.disabled = false;
      }
    };
  }
}

/* =========================================================
   Expedición del DNI
   ========================================================= */
function renderRegister() {
  events?.close();
  const me = state.me;
  const exp = new Date(); exp.setFullYear(exp.getFullYear() + 10);
  root.innerHTML = html`
    <div class="app">
      <header class="appbar">
        <img src="/img/icon-192.png" alt="" style="width:34px;height:34px;border-radius:50%">
        <div class="appbar-title"><b>Expedición del DNI</b></div>
        <div class="appbar-right">${me.chars?.others ? html`<button class="btn btn-sm" id="reg-back">${icon('swap')} Volver a otro PJ</button>` : ''}<button class="btn btn-sm btn-ghost" id="reg-logout">${icon('logout')} Salir</button></div>
      </header>
      <main class="main view-enter">
        <div class="register">
          <div class="card">
            <div class="reg-steps"><div class="on"></div><div class="on"></div><div></div></div>
            ${me.chars?.slot > 1 ? html`
            <h1 style="margin:0 0 6px;font-size:24px">Nuevo personaje · PJ ${me.chars.slot} 🎭</h1>
            <p class="muted" style="margin:0 0 20px;line-height:1.5">Este es un personaje nuevo de tu cuenta: tendrá su propio DNI, dinero, empleo y vehículos. Rellena sus datos: la foto del DNI será la del avatar de Roblox que pongas.</p>` : html`
            <h1 style="margin:0 0 6px;font-size:24px">Hola, ${me.displayName} 👋</h1>
            <p class="muted" style="margin:0 0 20px;line-height:1.5">Para usar la tablet de <b>${state.config.serverName}</b> necesitas tu DNI. Rellena los datos de tu personaje: la foto del DNI será la de tu avatar de Roblox.</p>`}
            <form class="form" id="reg-form" autocomplete="off">
              <div class="field"><span>Nombre</span><input class="input" name="firstName" maxlength="24" required placeholder="Ej: Carlos"></div>
              <div class="form-row">
                <div class="field"><span>Primer apellido</span><input class="input" name="lastName1" maxlength="24" required placeholder="Ej: García"></div>
                <div class="field"><span>Segundo apellido <em>(opcional)</em></span><input class="input" name="lastName2" maxlength="24" placeholder="Ej: López"></div>
              </div>
              <div class="form-row">
                <div class="field"><span>Sexo</span>
                  <div class="seg"><label><input type="radio" name="sex" value="M" checked><span>Hombre (M)</span></label><label><input type="radio" name="sex" value="F"><span>Mujer (F)</span></label></div>
                </div>
                <div class="field"><span>Fecha de nacimiento</span><input class="input" type="date" name="birthDate" required min="1926-01-01" max="${new Date(Date.now() - 16 * 365.25 * 864e5).toISOString().slice(0, 10)}"></div>
              </div>
              <div class="form-row">
                <div class="field"><span>Lugar de nacimiento</span><input class="input" name="birthPlace" maxlength="30" value="Castelldefels"></div>
                <div class="field"><span>Domicilio <em>(opcional)</em></span><input class="input" name="address" maxlength="40" placeholder="C. Major 1"></div>
              </div>
              <div class="field"><span>Usuario de Roblox</span><input class="input" name="roblox" maxlength="20" required placeholder="Tu usuario en ERLC" autocapitalize="off" spellcheck="false"><small class="hint" id="rbx-hint">Se usará tu avatar de Roblox como foto. La policía podrá buscarte por este usuario.</small></div>
              <div class="form-error" hidden></div>
              <button class="btn btn-primary btn-lg btn-block">${icon('id')} Expedir mi DNI</button>
            </form>
          </div>
          <div class="reg-preview">
            <div id="reg-card"></div>
            <div class="dni-hint">Vista previa · pulsa la tarjeta para ver el reverso</div>
          </div>
        </div>
      </main>
    </div>`;
  const form = document.getElementById('reg-form');
  let photo = null; // avatar de Roblox encontrado
  const preview = () => {
    const d = Object.fromEntries(new FormData(form).entries());
    const box = document.getElementById('reg-card');
    const flipped = box.querySelector('.dni-wrap')?.classList.contains('flipped');
    box.innerHTML = dniCard({ ...d, expiresAt: exp.getTime() }, photo || me.avatar);
    if (flipped) box.querySelector('.dni-wrap').classList.add('flipped');
    bindDniFlip(box);
  };
  form.addEventListener('input', preview);
  preview();

  // Busca el usuario de Roblox mientras se escribe y pone su avatar en la vista previa.
  const hint = document.getElementById('rbx-hint');
  const setHint = (text, color) => { hint.textContent = text; hint.style.color = color || ''; };
  let lookupTimer = null;
  let lookupSeq = 0;
  form.roblox.addEventListener('input', () => {
    clearTimeout(lookupTimer);
    const name = form.roblox.value.trim();
    const seq = ++lookupSeq;
    if (photo) { photo = null; preview(); }
    if (!name) return setHint('Se usará tu avatar de Roblox como foto. La policía podrá buscarte por este usuario.');
    if (!/^[A-Za-z0-9_]{3,20}$/.test(name)) return setHint('Solo letras, números y _ (de 3 a 20).', 'var(--danger, #ef4444)');
    setHint('Buscando en Roblox...');
    lookupTimer = setTimeout(async () => {
      try {
        const r = await api(`/roblox/lookup?username=${encodeURIComponent(name)}`);
        if (seq !== lookupSeq) return;
        if (r.found) {
          photo = r.avatar;
          setHint(`✓ ${r.displayName && r.displayName !== r.name ? `${r.displayName} (@${r.name})` : r.name}: su avatar será la foto del DNI.`, '#22c55e');
          preview();
        } else if (r.unavailable) {
          setHint('Roblox no responde ahora mismo. Puedes seguir: la foto se pondrá más tarde.');
        } else {
          setHint('No existe ningún usuario de Roblox con ese nombre.', 'var(--danger, #ef4444)');
        }
      } catch (ex) {
        if (seq === lookupSeq) setHint(ex.message);
      }
    }, 600);
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = form.querySelector('.form-error');
    const btn = form.querySelector('button');
    err.hidden = true; btn.disabled = true;
    try {
      const data = await post('/register', Object.fromEntries(new FormData(form).entries()));
      state.me = data.user; state.perms = data.perms;
      location.hash = '#/dni';
      connectEvents(); renderShell(); route();
      toast('Tu DNI se ha expedido correctamente. ¡Bienvenido/a a Castelldefels!', 'success', { title: 'DNI expedido' });
    } catch (ex) {
      err.textContent = ex.message; err.hidden = false;
    } finally { btn.disabled = false; }
  });
  document.getElementById('reg-logout').onclick = logout;
  // PJ nuevo sin DNI todavía: puede volver al último de sus otros personajes.
  const back = document.getElementById('reg-back');
  if (back) back.onclick = async () => {
    back.disabled = true;
    try {
      const d = await api('/characters');
      const other = d.chars.filter((c) => !c.active && !c.locked && c.registered).sort((a, b) => (b.lastLogin || 0) - (a.lastLogin || 0))[0];
      if (!other) throw new Error('No tienes otro personaje con DNI.');
      await PJ.switchTo(other.id);
    } catch (err) { back.disabled = false; toast(err.message, 'danger'); }
  };
}

async function logout() {
  await fetch('/auth/logout', { method: 'POST' }).catch(() => {});
  events?.close();
  location.href = '/';
}

/* =========================================================
   Rutas
   ========================================================= */
const ROUTES = [
  { path: 'inicio', title: 'Inicio', view: HM.homeView },
  { path: 'mensajes', title: 'Mensajes', view: SO.messagesView, zone: '#34d399' },
  { path: 'mensajes/:id', title: 'Mensajes', view: SO.messagesView, zone: '#34d399' },
  { path: 'anuncios', title: 'Anuncios', view: SO.adsView, zone: '#f472b6' },
  { path: 'servidor', title: 'Servidor ER:LC', view: ER.serverView, zone: '#818cf8' },
  { path: 'erlc/mapa', title: 'MDT · Mapa en directo', view: MAP.mapView, zone: '#818cf8', allow: () => GAME.mapService(), other: 'gps' },
  { path: 'gps', title: 'GPS · Mi ubicación', view: MAP.mapView, zone: '#4ade80', allow: () => !GAME.mapService(), other: 'erlc/mapa' },
  { path: 'juego', title: 'Modo juego', view: GAME.gameView, zone: '#818cf8' },
  { path: 'dni', title: 'Mi DNI', view: C.dniView },
  { path: 'banco', title: 'Banco', view: C.bankView },
  { path: 'empleo', title: 'Mi empleo', view: C.jobView },
  { path: 'multas', title: 'Multas y antecedentes', view: C.recordView },
  { path: 'vehiculos', title: 'Mis vehículos', view: V.vehiclesView },
  { path: 'armas', title: 'Licencias de armas', view: V.weaponsView },
  { path: 'carnet', title: 'Carnet de conducir', view: SU.carnetView, zone: '#38bdf8' },
  { path: 'soporte', title: 'Soporte', view: SU.supportView, zone: '#f2b84b' },
  { path: 'avisos', title: 'Avisos al móvil', view: PU.pushView, zone: '#fb7185' },
  { path: 'soporte/:id', title: 'Soporte · Ticket', view: SU.supportView, zone: '#f2b84b' },
  { path: '112', title: 'Emergencias 112', view: C.emergencyView },
  { path: 'denuncias', title: 'Denuncias', view: DN.complaintsView, zone: '#2f6bff' },
  { path: 'grua', title: 'Llamar a la grúa', view: V.towView },
  { path: 'hospital', title: 'Hospital de Viladecans', view: HV.hospitalView, zone: '#10b981' },
  { path: 'policia', title: 'Zona Policial', view: P.dashboardView, perm: 'police', zone: '#2f6bff' },
  { path: 'policia/canal', title: 'Zona Policial · Canal del cuerpo', view: K.corpsView, perm: 'police', zone: '#2f6bff' },
  { path: 'policia/seccion/:key', title: 'Zona Policial · Sección', view: S.sectionView, perm: 'police', zone: '#2f6bff' },
  { path: 'policia/avisos', title: 'Zona Policial · Avisos', view: P.alertsView, perm: 'police', zone: '#2f6bff' },
  { path: 'policia/denuncias', title: 'Zona Policial · Denuncias', view: DN.policeComplaintsView, perm: 'police', zone: '#2f6bff' },
  { path: 'policia/buscar', title: 'Zona Policial · Buscar persona', view: P.searchView, perm: 'police', zone: '#2f6bff' },
  { path: 'policia/persona/:id', title: 'Zona Policial · Ficha', view: P.personView, perm: 'police', zone: '#2f6bff' },
  { path: 'policia/busca-captura', title: 'Zona Policial · Busca y captura', view: P.wantedView, perm: 'police', zone: '#2f6bff' },
  { path: 'policia/vehiculos', title: 'Zona Policial · Vehículos buscados', view: P.vehiclesView, perm: 'police', zone: '#2f6bff' },
  { path: 'policia/agentes', title: 'Zona Policial · Agentes', view: P.unitsView, perm: 'police', zone: '#2f6bff' },
  { path: 'policia/mapa', title: 'Zona Policial · Mapa en directo', view: MAP.zoneMap(() => html`${CM.policeBanner()}${CM.policeTabs('policia/mapa')}`), perm: 'police', zone: '#2f6bff' },
  { path: 'emergencias', title: 'Zona de Emergencias', view: E.alertsView, perm: 'emergency', zone: '#ef4444' },
  { path: 'emergencias/personal', title: 'Zona de Emergencias · Personal', view: E.staffView, perm: 'emergency', zone: '#ef4444' },
  { path: 'emergencias/mapa', title: 'Zona de Emergencias · Mapa en directo', view: MAP.zoneMap(() => html`${CM.emergencyBanner()}${CM.emergencyTabs('emergencias/mapa')}`), perm: 'emergency', zone: '#ef4444' },
  { path: 'taller', title: 'Zona Grúa', view: E.towAlertsView, perm: 'tow', zone: '#a855f7' },
  { path: 'taller/personal', title: 'Zona Grúa · Gruistas', view: E.towStaffView, perm: 'tow', zone: '#a855f7' },
  { path: 'taller/mapa', title: 'Zona Grúa · Mapa en directo', view: MAP.zoneMap(() => html`${CM.towBanner()}${CM.towTabs('taller/mapa')}`), perm: 'tow', zone: '#a855f7' },
  { path: 'hv', title: 'Hospital · Citas', view: HV.staffAppointmentsView, perm: 'hospital', zone: '#10b981' },
  { path: 'hv/informes', title: 'Hospital · Informes médicos', view: HV.staffReportsView, perm: 'hospital', zone: '#10b981' },
  { path: 'hv/pacientes', title: 'Hospital · Pacientes', view: HV.staffPatientsView, perm: 'hospital', zone: '#10b981' },
  { path: 'hv/paciente/:id', title: 'Hospital · Ficha del paciente', view: HV.staffPatientView, perm: 'hospital', zone: '#10b981' },
  { path: 'hv/personal', title: 'Hospital · Personal', view: HV.staffUnitsView, perm: 'hospital', zone: '#10b981' },
  { path: 'hv/mapa', title: 'Hospital · Mapa en directo', view: MAP.zoneMap(() => html`${HV.hvBanner()}${HV.hvTabs('hv/mapa')}`), perm: 'hospital', zone: '#10b981' },
  { path: 'conjunta', title: 'Radio conjunta', view: J.jointView, perm: 'joint', zone: '#14b8a6' },
  { path: 'personajes', title: 'Mis personajes', view: PJ.charactersView, zone: '#e879f9' },
  { path: 'admin', title: 'Panel de Administración', view: A.usersView, perm: 'admin', zone: '#f2b84b' },
  { path: 'admin/equipo', title: 'Administración · Moderadores', view: A.teamView, perm: 'admin', zone: '#f2b84b' },
  { path: 'admin/registro', title: 'Administración · Registro', view: A.logsView, perm: 'admin', zone: '#f2b84b' },
  { path: 'erlc/conectar', title: 'Conectar ER:LC', view: ER.connectView, perm: 'creator', zone: '#818cf8' },
  { path: 'bot', title: 'Bot de Discord', view: BOT.botView, perm: 'creator', zone: '#5865f2' },
  { path: 'admin/erlc', title: 'Administración · Servidor ER:LC', view: A.erlcView, perm: 'admin', zone: '#f2b84b' },
  { path: 'admin/licencias', title: 'Administración · Licencias de armas', view: A.weaponRequestsView, perm: 'admin', zone: '#f2b84b' },
  { path: 'admin/licencias/:id', title: 'Administración · Licencias de armas', view: A.weaponRequestsView, perm: 'admin', zone: '#f2b84b' },
  { path: 'admin/licencias/:id/:action', title: 'Administración · Licencias de armas', view: A.weaponRequestsView, perm: 'admin', zone: '#f2b84b' },
  { path: 'admin/vigilancia', title: 'Administración · Horas y suplantaciones', view: A.watchView, perm: 'admin', zone: '#f2b84b' },
  { path: 'admin/sanciones', title: 'Administración · Sanciones', view: A.sanctionsView, perm: 'admin', zone: '#f2b84b' },
  { path: 'admin/tickets', title: 'Administración · Tickets', view: A.ticketsView, perm: 'admin', zone: '#f2b84b' },
  { path: 'admin/tickets/:id', title: 'Administración · Ticket', view: A.ticketsView, perm: 'admin', zone: '#f2b84b' },
  { path: 'admin/discord', title: 'Administración · Discord', view: A.discordView, perm: 'creator', zone: '#f2b84b' },
];

function match(hash) {
  const parts = hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean);
  for (const r of ROUTES) {
    const rp = r.path.split('/');
    if (rp.length !== parts.length) continue;
    const params = {};
    if (rp.every((seg, i) => (seg.startsWith(':') ? ((params[seg.slice(1)] = decodeURIComponent(parts[i])), true) : seg === parts[i]))) return { r, params };
  }
  return null;
}

export function go(path) {
  if (location.hash === `#/${path}`) route();
  else location.hash = `#/${path}`;
}
window.addEventListener('hashchange', () => { if (state.me?.registered && document.getElementById('main')) route(); });

async function route() {
  const main = document.getElementById('main');
  if (!main) return;
  let m = match(location.hash);
  // Las zonas sin permiso no existen para esa persona: vuelve al inicio.
  if (!m || (m.r.perm && !state.perms[m.r.perm])) { history.replaceState(null, '', '#/inicio'); m = match('#/inicio'); }
  // El MDT (todas las unidades y llamadas) es de los servicios; los civiles tienen su GPS.
  if (m.r.allow && !m.r.allow()) { history.replaceState(null, '', `#/${m.r.other}`); m = match(`#/${m.r.other}`); }
  const { r, params } = m;
  current.ctx?.cleanup?.();
  closeDrawer();
  document.getElementById('notif-panel')?.remove();
  document.getElementById('appbar-title').textContent = r.title;
  document.querySelector('.appbar-title .zone-dot').style.setProperty('--zone', r.zone || '#4f7cff');
  root.querySelectorAll('.nav-item[data-go]').forEach((n) => {
    const p = n.dataset.go;
    n.classList.toggle('active', p === r.path || (p !== 'dni' && p !== 'inicio' && r.path.startsWith(p + '/')) );
  });
  main.scrollTop = 0;
  const ctx = { params, onEvent: null, cleanup: null, go, notify, me: () => state.me };
  current = { ctx, route: r };
  main.innerHTML = '';
  const el = document.createElement('div');
  el.className = 'view-enter';
  main.appendChild(el);
  try {
    await r.view(el, params, ctx);
  } catch (err) {
    console.error(err);
    el.innerHTML = html`${emptyState('alert', 'No se ha podido cargar', esc(err.message))}<div style="text-align:center"><button class="btn btn-primary" id="retry-view">${icon('refresh')} Reintentar</button></div>`;
    el.querySelector('#retry-view').onclick = () => route();
  }
}

/* =========================================================
   Estructura principal (barra superior + menú de 3 rayas)
   ========================================================= */
function navItem(path, label, iconName, color, { end = '' } = {}) {
  return html`<a class="nav-item" data-go="${path}" style="--c:${color}">
    <span class="nav-ico">${icon(iconName)}</span>${label}
    <span class="nav-end">${end}</span>
  </a>`;
}

function renderShell() {
  const me = state.me, p = state.perms;
  root.innerHTML = html`
    <div class="app">
      <header class="appbar">
        <button class="icon-btn burger" id="burger" aria-label="Menú">${icon('menu')}</button>
        <div class="appbar-title"><span class="zone-dot"></span><b id="appbar-title"></b></div>
        <div class="appbar-right">
          <button class="icon-btn" id="bell" aria-label="Notificaciones">${icon('bell')}<span class="badge-count" id="bell-count" hidden></span></button>
          <div class="me-chip" id="me-chip" data-go="dni">
            <img src="${me.avatar}" alt="" referrerpolicy="no-referrer">
            <div><b id="chip-name"></b><span id="chip-job"></span></div>
          </div>
        </div>
      </header>
      <main class="main" id="main"></main>
      <div class="drawer-backdrop" id="drawer-backdrop"></div>
      <aside class="drawer" id="drawer">
        <div class="drawer-head">
          <img src="${me.avatar}" alt="" referrerpolicy="no-referrer">
          <div><b>${me.name}</b><span>@${me.username}</span><div style="margin-top:6px" id="drawer-job"></div>
            ${/^\d+$/.test(me.id) ? html`<button type="button" class="drawer-id" id="copy-id" title="Copiar">${icon('copy', 'i-sm')} ID de Discord: ${me.id}</button>` : ''}</div>
        </div>
        <nav class="drawer-nav">
          ${navItem('inicio', 'Inicio', 'home', '#7c9bff')}
          ${navItem('mensajes', 'Mensajes', 'message', '#34d399', { end: html`<span id="nav-msgs"></span>` })}
          ${navItem('anuncios', 'Anuncios', 'megaphone', '#f472b6')}
          ${me.erlc || p.admin ? navItem('servidor', 'Servidor ER:LC', 'gamepad', '#818cf8', { end: html`<span id="nav-erlc"></span>` }) : ''}
          ${me.erlc || p.admin ? (GAME.mapService() ? navItem('erlc/mapa', 'MDT · Mapa en directo', 'map', '#818cf8') : navItem('gps', 'GPS · Mi ubicación', 'map', '#4ade80')) : ''}
          ${navItem('juego', 'Modo juego', 'sparkles', '#818cf8')}
          <div class="nav-sec">Ciudadano</div>
          ${navItem('dni', 'DNI', 'id', '#7c9bff')}
          ${navItem('banco', 'Banco', 'bank', '#22c55e')}
          ${navItem('empleo', 'Empleo', 'briefcase', '#a855f7')}
          ${navItem('multas', 'Multas y antecedentes', 'receipt', '#f59e0b', { end: html`<span id="nav-unpaid"></span>` })}
          ${navItem('carnet', 'Carnet de conducir', 'id', '#38bdf8', { end: me.license?.has ? '' : html`<span class="pill pill-warn">Sin carnet</span>` })}
          ${navItem('vehiculos', 'Mis vehículos', 'car', '#38bdf8')}
          ${navItem('armas', 'Licencias de armas', 'gun', '#0ea5e9')}
          ${navItem('hospital', 'Hospital de Viladecans', 'hospital', '#10b981')}
          ${navItem('denuncias', 'Poner una denuncia', 'gavel', '#2f6bff')}
          ${navItem('112', 'Emergencias 112', 'siren', '#ef4444')}
          ${navItem('grua', 'Llamar a la grúa', 'logo:mapfre', '#a855f7')}
          ${navItem('soporte', 'Soporte y sanciones', 'chat', '#f2b84b')}
          ${navItem('avisos', 'Avisos al móvil', 'bell', '#fb7185')}
          ${p.joint || p.hospital ? html`<div class="nav-sec">Mi servicio</div>` : ''}
          ${p.hospital ? navItem('hv', 'Panel del hospital', 'stetho', '#10b981') : ''}
          ${p.police ? navItem('policia', 'Zona Policial', me.job.zone === 'police' && state.config.factions[me.job.faction]?.logo ? `logo:${state.config.factions[me.job.faction].logo}` : 'logo:cnp', '#2f6bff') : ''}
          ${p.emergency ? navItem('emergencias', 'Zona de Emergencias', me.job.faction === 'sanitarios' ? 'logo:sem' : 'logo:bombers', '#ef4444') : ''}
          ${p.tow ? navItem('taller', 'Zona Grúa', 'logo:mapfre', '#a855f7') : ''}
          ${p.joint ? navItem('conjunta', 'Radio conjunta', 'radio', '#14b8a6') : ''}
          ${p.admin ? html`<div class="nav-sec">Administración</div>${navItem('admin', 'Panel de Administración', 'crown', '#f2b84b', { end: p.owner ? html`<span class="pill pill-gold">${p.mainOwner ? 'Dueño' : 'Control total'}</span>` : '' })}` : ''}
          ${p.creator ? navItem('erlc/conectar', 'Conectar ER:LC', 'plug', '#818cf8', { end: me.erlc ? html`<span class="pill pill-ok">Conectado</span>` : html`<span class="pill pill-warn">Sin conectar</span>` }) : ''}
          ${p.creator ? navItem('bot', 'Bot de Discord', 'discord', '#5865f2', { end: html`<span class="pill pill-gold">Solo tú</span>` }) : ''}
          ${me.chars?.slots > 1 || me.chars?.count > 1 ? html`<div class="nav-sec">Personajes</div>${navItem('personajes', 'Mis personajes', 'users', '#e879f9', { end: html`<span class="pill pill-pj">PJ ${me.chars.slot}/${me.chars.slots}</span>` })}` : ''}
        </nav>
        <div class="drawer-foot"><a class="nav-item" id="logout"><span class="nav-ico" style="--c:#ef4444">${icon('logout')}</span>Cerrar sesión</a></div>
      </aside>
    </div>`;
  updateChrome();
  updateBell();
  const app = root.querySelector('.app');
  app.addEventListener('click', async (e) => {
    const d = e.target.closest('.duty-switch [data-duty]');
    if (d) {
      e.preventDefault();
      const unit = await changeDuty(d);
      if (unit) { try { current.ctx?.onEvent?.('duty:update', unit); } catch (err) { console.error(err); } }
      return;
    }
    const g = e.target.closest('[data-go]');
    if (g) { e.preventDefault(); go(g.dataset.go); }
  });
  document.getElementById('burger').onclick = () => app.classList.add('drawer-open');
  document.getElementById('drawer-backdrop').onclick = closeDrawer;
  document.getElementById('bell').onclick = toggleNotifPanel;
  document.getElementById('logout').onclick = logout;
  document.getElementById('copy-id')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(state.me.id); toast('ID de Discord copiado.', 'success'); } catch { toast(`Tu ID de Discord: ${state.me.id}`, 'info'); }
  });
}

function closeDrawer() { root.querySelector('.app')?.classList.remove('drawer-open'); }

function updateChrome() {
  const me = state.me;
  const job = me.job;
  const n = document.getElementById('chip-name');
  if (!n) return;
  n.textContent = me.name;
  document.getElementById('chip-job').textContent = `${job.rankName} · ${job.short}`;
  document.getElementById('drawer-job').innerHTML = html`<span class="pill pill-c" style="--c:${job.color}">${job.rankName} · ${job.factionName}</span>`;
  const mb = document.getElementById('nav-msgs');
  if (mb) mb.innerHTML = me.unreadMessages ? html`<span class="pill pill-ok">${me.unreadMessages}</span>` : '';
  const u = document.getElementById('nav-unpaid');
  if (u) u.innerHTML = me.unpaid ? html`<span class="pill ${me.wanted ? 'pill-danger' : 'pill-warn'}">${me.unpaid.toLocaleString('es-ES')} €</span>` : '';
}

/* =========================================================
   Arranque
   ========================================================= */
/* ---------- Pantalla de entrada: logo del servidor y «Entrar» ---------- */
const SERVER_LOGO = '/img/castelldefels-rp.webp';

function renderSplash(data) {
  root.innerHTML = html`
    <div class="splash view-enter">
      <div class="splash-glow"></div>
      <img class="splash-logo" id="splash-logo" src="${SERVER_LOGO}" alt="${data.config.serverName}" draggable="false">
      <button class="btn-enter" id="enter">${icon('door')} Entrar</button>
      <small class="splash-sub">${data.authenticated ? html`Entrarás como <b>${data.user.name}</b>` : 'Entrarás con tu cuenta de Discord: si ya tienes cuenta, recuperas todo lo que tenías.'}</small>
    </div>`;
  const img = document.getElementById('splash-logo');
  img.addEventListener('error', () => { img.src = '/img/castelldefels-rp.png'; }, { once: true });
  document.getElementById('enter').onclick = () => {
    sessionStorage.setItem('crp_entered', '1');
    if (data.authenticated) return enter(data);
    if (data.auth.discordConfigured) { location.href = '/auth/discord'; return; }
    renderLogin();
  };
}

function nextHash() {
  const n = localStorage.getItem('crp_next'); localStorage.removeItem('crp_next');
  return n && /^#\/admin\/licencias\/\d+(\/(aceptar|rechazar))?$/.test(n) ? n : null;
}

function enter(data) {
  state.me = data.user;
  state.perms = data.perms;
  if (!state.me.registered) return renderRegister();
  connectEvents();
  renderShell();
  if (!location.hash) history.replaceState(null, '', nextHash() || '#/inicio');
  route();
}

/* Sin clic derecho ni atajos de «Inspeccionar» en la tablet (en los campos de texto sí, para pegar).
   Es solo un freno: las zonas las protege el servidor, que comprueba el puesto en cada petición. */
const typing = (el) => el instanceof Element && !!el.closest('input, textarea, select, [contenteditable="true"]');
document.addEventListener('contextmenu', (e) => { if (!typing(e.target)) e.preventDefault(); });
document.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === 'F12'
    || (mod && e.shiftKey && ['i', 'j', 'c', 'k'].includes(k))
    || (e.metaKey && e.altKey && ['i', 'j', 'c', 'u'].includes(k))
    || (mod && !e.shiftKey && !e.altKey && k === 'u')) {
    e.preventDefault(); e.stopPropagation();
  }
}, true);
document.addEventListener('dragstart', (e) => { if (e.target instanceof HTMLImageElement) e.preventDefault(); });

async function boot() {
  try {
    const data = await api('/me');
    state.config = data.config;
    state.auth = data.auth;
    document.title = `Tablet · ${data.config.serverName}`;
    // Al abrir la tablet sale primero el logo con «Entrar» (una vez por pestaña; si vuelve de Discord
    // con un error se enseña directamente la pantalla de inicio de sesión).
    const qs = new URLSearchParams(location.search);
    const hasError = qs.has('error');
    // Enlace directo (p. ej. el botón «Aceptar» de una solicitud en Discord): si hay que entrar
    // primero, se guarda y se vuelve a él después de iniciar sesión.
    if (!data.authenticated && /^#\/admin\/licencias\//.test(location.hash)) localStorage.setItem('crp_next', location.hash);
    // Abierta desde el botón flotante: a pantalla completa, sin marco de tablet y sin la pantalla de «Entrar».
    if (qs.has('full')) { document.documentElement.classList.add('tab-full'); sessionStorage.setItem('crp_entered', '1'); }
    if (!hasError && sessionStorage.getItem('crp_entered') !== '1') return renderSplash(data);
    if (!data.authenticated) return renderLogin();
    state.me = data.user;
    state.perms = data.perms;
    if (qs.has('full') || !GAME.isService()) document.title = `${GAME.deviceName()} · ${data.config.serverName}`;
    if (!GAME.isService()) { const sc = document.querySelector('.sb-center'); if (sc) sc.textContent = 'PDA'; }
    if (!state.me.registered) return renderRegister();
    connectEvents();
    renderShell();
    // Avisos al móvil: el service worker los recibe; al tocar uno con la tablet abierta, va a su pantalla.
    if ('serviceWorker' in navigator) {
      PU.swRegistration();
      navigator.serviceWorker.addEventListener('message', (e) => {
        if (e.data?.type === 'open' && e.data.url) { const u = new URL(e.data.url, location.origin); if (u.hash) location.hash = u.hash; }
      });
    }
    const nh = !location.hash && nextHash();
    if (nh) history.replaceState(null, '', nh);
    if (!location.hash) history.replaceState(null, '', qs.has('full') && GAME.isService() && (state.me.erlc || state.perms.admin) ? '#/erlc/mapa' : '#/inicio');
    route();
    if (!qs.has('full')) GAME.startServiceWatch();
  } catch (err) {
    root.innerHTML = html`<div class="locked-screen"><div class="ls-ico">${icon('alert')}</div><h2>Sin conexión con el servidor</h2><p>${err.message}</p><button class="btn btn-primary mt" id="retry">Reintentar</button></div>`;
    document.getElementById('retry').onclick = boot;
  }
}

export { notify, refreshMe };
boot();
