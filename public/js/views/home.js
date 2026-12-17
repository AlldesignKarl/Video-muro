// Pantalla de inicio: saludo, el servidor de ER:LC en directo, las apps de la tablet y lo más importante del día.
import { state, api } from '../api.js';
import { html, icon, money, timeAgo, duration } from '../ui.js';
import { serverCard, bindCopy } from './erlc.js';
import { factionIcon } from './common.js';
import { appIcon as drawnIcon } from '../appicons.js';
import { mapService } from './game.js';

const greeting = () => {
  const h = new Date().getHours();
  return h < 6 ? 'Buenas noches' : h < 13 ? 'Buenos días' : h < 21 ? 'Buenas tardes' : 'Buenas noches';
};

/** Las apps que ve cada uno (las de servicio, solo quien trabaja en él). */
export function appsFor(me, p) {
  const f = state.config.factions[me.job.faction];
  const apps = [
    ['dni', 'DNI', 'id', '#7c9bff', '#4f46e5'],
    ['banco', 'Banco', 'bank', '#22c55e', '#15803d', me.salary?.available && me.salary.amount > 0 ? '1' : ''],
    ['mensajes', 'Mensajes', 'message', '#34d399', '#059669', me.unreadMessages || ''],
    ['anuncios', 'Anuncios', 'megaphone', '#f472b6', '#be185d'],
    ...(me.erlc || p.admin ? [['servidor', 'ER:LC', 'gamepad', '#818cf8', '#3730a3'], (mapService() ? ['erlc/mapa', 'MDT', 'map', '#4ade80', '#15803d'] : ['gps', 'GPS', 'map', '#4ade80', '#15803d'])] : []),
    ['juego', 'Modo juego', 'sparkles', '#a5b4fc', '#4338ca'],
    ['empleo', 'Empleo', 'briefcase', '#c084fc', '#7e22ce'],
    ['multas', 'Multas', 'receipt', '#fbbf24', '#b45309', me.unpaid ? '!' : ''],
    ['carnet', 'Carnet', 'id', '#7dd3fc', '#0e7490', me.license?.has ? '' : '!'],
    ['vehiculos', 'Vehículos', 'car', '#38bdf8', '#0369a1'],
    ['armas', 'Armas', 'gun', '#60a5fa', '#1d4ed8'],
    ['hospital', 'Hospital', 'hospital', '#34d399', '#047857'],
    ['denuncias', 'Denuncias', 'gavel', '#93c5fd', '#1e40af'],
    ['112', '112', 'siren', '#f87171', '#b91c1c'],
    ['grua', 'Grúa', 'logo:mapfre', '#c4b5fd', '#6d28d9'],
    ['soporte', 'Soporte', 'chat', '#fcd34d', '#b45309'],
    ['avisos', 'Avisos', 'bell', '#fda4af', '#be123c'],
  ];
  const service = [];
  if (p.police) service.push(['policia', 'Policía', f?.logo ? `logo:${f.logo}` : 'shield', '#3b82f6', '#1e3a8a']);
  if (p.emergency) service.push(['emergencias', 'Emergencias', me.job.faction === 'sanitarios' ? 'logo:sem' : 'logo:bombers', '#f87171', '#991b1b']);
  if (p.tow) service.push(['taller', 'Taller', 'logo:mapfre', '#a78bfa', '#5b21b6']);
  if (p.hospital) service.push(['hv', 'Panel HV', 'stetho', '#34d399', '#065f46']);
  if (p.joint) service.push(['conjunta', 'Radio', 'radio', '#2dd4bf', '#0f766e']);
  if (p.admin) service.push(['admin', 'Admin', 'crown', '#fcd34d', '#a16207']);
  if (p.creator) service.push(['erlc/conectar', 'Conectar', 'plug', '#818cf8', '#3730a3', me.erlc ? '' : '!']);
  if (p.creator) service.push(['bot', 'Bot', 'discord', '#5865f2', '#3c45a5', '']);
  return { apps, service };
}

const appIcon = ([path, label, ic, c1, c2, badge]) => {
  const logo = String(ic).startsWith('logo:');
  const drawn = logo ? null : drawnIcon(path);
  return html`<button class="app-ico" data-go="${path}" style="--a:${c1};--b:${c2}">
  <span class="ai-tile ${logo ? 'logo' : drawn ? 'drawn' : ''}">${drawn || icon(ic)}${badge ? html`<em>${badge}</em>` : ''}</span>
  <span class="ai-label">${label}</span>
</button>`;
};

export async function homeView(el, _p, ctx) {
  const me = state.me, p = state.perms;
  const { apps, service } = appsFor(me, p);
  const lic = me.license;
  const s = me.salary;
  const now = new Date();
  el.innerHTML = html`
    <section class="home-hero ${me.erlc || p.admin ? '' : 'solo'}">
      <div class="hh-main">
        <div class="hh-date">${now.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
        <h1>${greeting()}, <span>${me.name.split(' ')[0]}</span></h1>
        <div class="hh-job"><span class="pill pill-c" style="--c:${me.job.color}">${icon(factionIcon(me.job.faction), 'i-sm')} ${me.job.rankName} · ${me.job.factionName}</span>${me.staff ? html`<span class="pill pill-c" style="--c:${me.staff.color}">${icon('star', 'i-sm')} ${me.staff.name}</span>` : ''}</div>
        <div class="hh-chips">
          <button class="hh-chip" data-go="banco" style="--c:#22c55e">${icon('wallet')}<div><span>Saldo</span><b>${money(me.money)}</b></div></button>
          <button class="hh-chip" data-go="dni" style="--c:${lic?.suspended ? '#ef4444' : lic?.points <= 4 ? '#f59e0b' : '#38bdf8'}">${icon('car')}<div><span>Carnet</span><b>${lic?.suspended ? 'Retirado' : `${lic?.points ?? 12} puntos`}</b></div></button>
          <button class="hh-chip" data-go="multas" style="--c:${me.unpaid ? '#f59e0b' : '#22c55e'}">${icon('receipt')}<div><span>Multas</span><b>${me.unpaid ? money(me.unpaid) : 'Al día'}</b></div></button>
          <button class="hh-chip" data-go="mensajes" style="--c:#34d399">${icon('message')}<div><span>Mensajes</span><b>${me.unreadMessages ? `${me.unreadMessages} sin leer` : 'Al día'}</b></div></button>
        </div>
        ${me.wanted ? html`<div class="hh-alert">${icon('target')} Tienes una orden de busca y captura${me.wantedReason ? `: ${me.wantedReason}` : ''}</div>` : ''}
      </div>
      ${me.erlc || p.admin ? html`<div class="hh-side" id="home-erlc">${me.erlc ? html`<div class="erlc-card skeleton"></div>` : serverCard({ configured: false }, { compact: true })}</div>` : ''}
    </section>

    <section class="home-sec">
      <div class="hs-title">${icon('grid', 'i-sm')} Aplicaciones</div>
      <div class="app-grid">${apps.map(appIcon)}</div>
      ${service.length ? html`<div class="hs-title mt">${icon('briefcase', 'i-sm')} Mi servicio</div><div class="app-grid">${service.map(appIcon)}</div>` : ''}
    </section>

    <section class="home-widgets">
      <div class="card hw" data-go="banco" style="--c:#22c55e">
        <div class="hw-head">${icon('coins')} Nómina</div>
        <div class="hw-big">${s.amount > 0 ? money(s.amount) : 'Sin sueldo'}</div>
        <div class="hw-sub">${s.amount <= 0 ? 'Tu rol no cobra nómina' : s.available ? 'Lista para cobrar en el banco' : `Disponible en ${duration(s.nextClaim - Date.now())}`}</div>
        ${s.amount > 0 && s.available ? html`<span class="pill pill-ok hw-pill">${icon('check', 'i-sm')} Cobrar ahora</span>` : ''}
      </div>
      <div class="card hw" style="--c:#34d399">
        <div class="hw-head">${icon('message')} Últimos mensajes <a data-go="mensajes" class="hw-more">Ver todos</a></div>
        <div id="hw-msgs" class="hw-list"><div class="skeleton-line"></div><div class="skeleton-line"></div></div>
      </div>
      <div class="card hw" style="--c:#f472b6">
        <div class="hw-head">${icon('megaphone')} Anuncios recientes <a data-go="anuncios" class="hw-more">Ver tablón</a></div>
        <div id="hw-ads" class="hw-list"><div class="skeleton-line"></div><div class="skeleton-line"></div></div>
      </div>
      <div class="card hw" style="--c:#fbbf24">
        <div class="hw-head">${icon('bell')} Avisos</div>
        <div class="hw-list">${state.notifications.length ? state.notifications.slice(0, 4).map((n) => html`<div class="hw-row ${n.link ? 'clickable' : ''}" ${n.link ? html`data-go="${n.link}"` : ''}><span class="hw-dot" style="--c:${n.color || '#7c9bff'}"></span><div class="grow"><b>${n.title}</b><span>${n.message}</span></div><em>${timeAgo(n.ts)}</em></div>`) : html`<div class="hw-none">Sin avisos nuevos.</div>`}</div>
      </div>
    </section>`;

  // Lo que tarda un poco se rellena después, sin hacer esperar a la pantalla.
  api('/messages').then((d) => {
    const box = el.querySelector('#hw-msgs'); if (!box) return;
    box.innerHTML = String(d.conversations.length ? d.conversations.slice(0, 3).map((c) => html`<div class="hw-row clickable" data-go="mensajes/${c.person.id}">
      <img class="avatar" src="${c.person.avatar}" alt="" referrerpolicy="no-referrer"><div class="grow"><b>${c.person.name}</b><span>${c.last.mine ? 'Tú: ' : ''}${c.last.body}</span></div>${c.unread ? html`<em class="hw-badge">${c.unread}</em>` : html`<em>${timeAgo(c.last.at)}</em>`}</div>`)
      : html`<div class="hw-none">Tu número: <b class="mono">${d.me.phone}</b>. ¡Escribe a alguien!</div>`);
  }).catch(() => {});
  api('/ads').then((d) => {
    const box = el.querySelector('#hw-ads'); if (!box) return;
    const C = state.config.ads.categories;
    box.innerHTML = String(d.ads.length ? d.ads.slice(0, 3).map((a) => html`<div class="hw-row clickable" data-go="anuncios"><span class="hw-ico" style="--c:${C[a.category]?.color}">${icon(C[a.category]?.icon || 'megaphone', 'i-sm')}</span><div class="grow"><b>${a.title}</b><span>${a.author?.name || ''}</span></div>${a.price != null ? html`<em class="hw-price">${a.price ? money(a.price) : 'Gratis'}</em>` : ''}</div>`)
      : html`<div class="hw-none">Aún no hay anuncios. ¡Pon el primero!</div>`);
  }).catch(() => {});
  const loadServer = async () => {
    if (!me.erlc) return;
    const box = el.querySelector('#home-erlc'); if (!box) return;
    try {
      const d = await api('/erlc/status');
      if (!d.configured && !p.admin) { box.remove(); el.querySelector('.home-hero')?.classList.add('solo'); return; }
      box.innerHTML = String(serverCard(d, { compact: true })); bindCopy(box);
    } catch { box.innerHTML = ''; }
  };
  loadServer();
  const timer = setInterval(loadServer, 30000);
  ctx.cleanup = () => clearInterval(timer);
  ctx.onEvent = (type) => { if (type === 'msg:new' || type === 'me') { clearInterval(timer); homeView(el, _p, ctx); } };
}
