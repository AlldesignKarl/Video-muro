// Servidor privado de ER:LC dentro de la tablet: estado en vivo, jugadores, registros y comandos.
import { state, api, post } from '../api.js';
import { html, raw, icon, toast, emptyState, loading, modal, timeAgo, dateTime, debounce, confirmDialog } from '../ui.js';

const TEAM_ICON = { Civilian: 'user', Police: 'shield', Sheriff: 'star', Fire: 'flame', DOT: 'wrench', Jail: 'lock' };

/** Aviso cuando la tablet aún no está conectada. Solo el creador ve cómo conectarla. */
export function notConnected({ compact = false } = {}) {
  const me = state.perms.creator;
  return html`<div class="erlc-off ${compact ? 'compact' : ''} ${me ? 'clickable' : ''}" ${me ? raw('data-go="erlc/conectar"') : ''}>
    <div class="eo-ico">${icon('gamepad')}</div>
    <div class="grow">
      <b>${me ? 'Conecta tu servidor de ER:LC' : 'Servidor de ER:LC sin conectar'}</b>
      <span>${me ? 'Pega la clave de tu servidor privado y la tablet mostrará quién está jugando, en directo.' : 'El servidor del juego todavía no está conectado con la tablet.'}</span>
      ${me ? html`<button type="button" class="btn btn-primary btn-sm mt" data-go="erlc/conectar">${icon('plug', 'i-sm')} Conectar mi servidor</button>` : ''}
    </div>
  </div>`;
}

const errorBox = (d) => html`<div class="erlc-off err"><div class="eo-ico">${icon('alert')}</div><div class="grow"><b>${d.code === 'offline' ? 'Servidor apagado' : 'Sin conexión con ER:LC'}</b><span>${d.error || 'No responde.'}</span></div></div>`;

/** Tarjeta del servidor (inicio y otras pantallas). */
export function serverCard(d, { compact = false } = {}) {
  if (!d?.configured) return notConnected({ compact });
  if (!d.ok) return errorBox(d);
  const s = d.server;
  const pct = s.max ? Math.round((s.current / s.max) * 100) : 0;
  return html`<div class="erlc-card ${compact ? 'compact' : ''}" data-go="servidor">
    <div class="ec-top">
      <div class="ec-live"><span class="live-dot"></span>EN DIRECTO${s.stale ? ' · sin actualizar' : ''}</div>
      <span class="ec-upd">${timeAgo(s.updatedAt)}</span>
    </div>
    <div class="ec-name">${icon('gamepad')} ${s.name}</div>
    <div class="ec-count"><b>${s.current}</b><span>/ ${s.max || '—'} jugando</span>${s.queue ? html`<em>${s.queue} en cola</em>` : ''}</div>
    <div class="ec-bar"><i style="width:${pct}%"></i></div>
    <div class="ec-teams">${s.teams.slice(0, 5).map((t) => html`<span style="--c:${t.color}">${icon(t.icon, 'i-sm')} ${t.n} ${t.name}</span>`)}</div>
    <div class="ec-foot">
      ${s.joinKey ? html`<button type="button" class="ec-code" data-copy="${s.joinKey}" title="Copiar código">${icon('copy', 'i-sm')} Código: <b>${s.joinKey}</b></button>` : ''}
      ${d.me?.inGame
        ? html`<span class="ec-me in" style="--c:${d.me.teamColor}"><span class="live-dot"></span>Estás jugando · ${d.me.teamName}${d.me.callsign ? ` · ${d.me.callsign}` : ''}</span>`
        : html`<span class="ec-me">${d.me?.roblox ? `@${d.me.roblox} no está en el servidor` : 'Pon tu usuario de Roblox en el DNI'}</span>`}
    </div>
  </div>`;
}

/** Copiar el código del servidor (delegado). */
export function bindCopy(root) {
  root.querySelectorAll('[data-copy]').forEach((b) => { b.onclick = async (e) => {
    e.stopPropagation();
    try { await navigator.clipboard.writeText(b.dataset.copy); toast('Código del servidor copiado. ¡Nos vemos en ER:LC!', 'success', { iconName: 'gamepad' }); } catch { toast(`Código: ${b.dataset.copy}`, 'info'); }
  }; });
}

/** Comando que ER:LC no ha dejado mandar a la tablet (pide una IP fija): se enseña listo para
 *  copiarlo y pegarlo en el chat del juego. Se intenta copiar ya al abrirlo. */
export function manualCommand(command, what = 'El comando') {
  const copy = async (quiet) => {
    try { await navigator.clipboard.writeText(command); if (!quiet) toast('Comando copiado: pégalo en el chat de ER:LC.', 'success', { iconName: 'terminal' }); return true; }
    catch { if (!quiet) toast('No se ha podido copiar: selecciónalo y cópialo a mano.', 'info'); return false; }
  };
  copy(true).then((ok) => { const n = document.querySelector('.mc-note'); if (ok && n) n.hidden = false; });
  modal({
    title: 'Pégalo en el juego', iconName: 'terminal', color: '#818cf8', submitText: 'Copiar comando', cancelText: 'Cerrar',
    body: html`<p class="hint" style="margin-top:0">${what} está listo. ER:LC solo deja que la tablet mande comandos sola con una IP fija, así que pégalo tú en el chat del juego (con tu cuenta de staff):</p>
      <div class="mc-box"><code class="mc-code">${command}</code></div>
      <p class="mc-note" hidden>${icon('check', 'i-sm')} Ya está copiado: abre ER:LC, pulsa la tecla del chat y pégalo.</p>`,
    onSubmit: async () => { await copy(false); },
  });
}
/** Después de una orden al juego: si la tablet no la ha podido mandar sola, abre «Pégalo en el juego». */
export function afterCommand(r, what, sentMsg) {
  if (r?.manual) { manualCommand(r.manual, what); return false; }
  if (sentMsg) toast(sentMsg, 'success', { iconName: 'gamepad' });
  return true;
}

/* =========================================================
   Pantalla «Servidor ER:LC» (todos)
   ========================================================= */
export async function serverView(el, _p, ctx) {
  const full = state.perms.police || state.perms.emergency || state.perms.tow || state.perms.hospital || state.perms.admin;
  let filter = '', team = '';
  el.innerHTML = loading();
  let status = null, detail = null;
  const load = async () => {
    status = await api('/erlc/status');
    if (full && status.ok) detail = await api('/erlc/players').catch(() => null);
    draw();
  };
  const draw = () => {
    const s = status.server;
    const players = detail?.ok ? detail.players : (s?.players || []);
    const shown = players.filter((p) => (!team || p.team === team) && (!filter || `${p.name} ${p.rpName || p.person?.name || ''} ${p.callsign || ''}`.toLowerCase().includes(filter)));
    el.innerHTML = html`
      <div class="page-head"><div><h1>Servidor ER:LC</h1><p>El servidor privado de ${state.config.serverName}, en directo</p></div>
        <div class="btn-row"><button class="btn btn-primary" data-go="erlc/mapa">${icon('map')} Mapa en directo</button>${state.perms.admin ? html`<button class="btn" data-go="admin/erlc">${icon('terminal')} Consola de administración</button>` : ''}</div></div>
      ${!status.configured ? notConnected() : !status.ok ? errorBox(status) : html`
      <div class="erlc-hero">
        ${serverCard(status)}
        <div class="card erlc-teams">
          <div class="card-head"><h2>${icon('users')} Equipos en el juego</h2><span class="muted">${s.staffOnline} del staff conectados</span></div>
          ${s.teams.length ? s.teams.map((t) => html`<div class="et-row" style="--c:${t.color}">
            <span class="et-ico">${icon(t.icon)}</span><b>${t.name}</b>
            <div class="et-bar"><i style="width:${Math.round((t.n / Math.max(1, s.current)) * 100)}%"></i></div><em>${t.n}</em>
          </div>`) : html`<p class="muted">No hay nadie jugando ahora mismo.</p>`}
        </div>
      </div>
      <div class="flex wrap mb mt" style="gap:10px;align-items:center">
        <div class="input-icon grow" style="min-width:220px">${icon('search')}<input class="input" id="pl-q" placeholder="Buscar jugador, nombre de rol o indicativo..." value="${filter}"></div>
      </div>
      <div class="chips mb" id="pl-teams">
        <button class="chip ${!team ? 'on' : ''}" data-t="">Todos <em>${players.length}</em></button>
        ${s.teams.map((t) => html`<button class="chip ${team === t.key ? 'on' : ''}" data-t="${t.key}" style="--c:${t.color}">${icon(t.icon, 'i-sm')} ${t.name} <em>${t.n}</em></button>`)}
      </div>
      ${shown.length ? html`<div class="pl-grid">${shown.map((p) => playerCard(p))}</div>` : emptyState('gamepad', players.length ? 'Nadie con ese filtro' : 'El servidor está vacío', players.length ? 'Prueba con otro.' : 'Cuando entre gente aparecerá aquí.')}`}`;
    bindCopy(el);
    el.querySelector('#pl-q')?.addEventListener('input', debounce((e) => { filter = e.target.value.trim().toLowerCase(); draw(); el.querySelector('#pl-q').focus(); const i = el.querySelector('#pl-q'); i.setSelectionRange(i.value.length, i.value.length); }, 200));
    el.querySelectorAll('#pl-teams [data-t]').forEach((b) => { b.onclick = () => { team = b.dataset.t; draw(); }; });
  };
  await load();
  const timer = setInterval(() => { if (!document.querySelector('.modal-backdrop') && document.activeElement?.id !== 'pl-q') load().catch(() => {}); }, 20000);
  ctx.cleanup = () => clearInterval(timer);
}

function playerCard(p) {
  const person = p.person || (p.rpName ? { name: p.rpName, avatar: p.avatar } : null);
  const color = p.teamColor || '#94a3b8';
  const link = p.person?.id && (state.perms.police || state.perms.admin) ? `policia/persona/${p.person.id}` : '';
  return html`<div class="pl-card ${link ? 'clickable' : ''}" style="--c:${color}" ${link ? raw(`data-go="${link}"`) : ''}>
    <div class="pl-ava">${person?.avatar ? html`<img src="${person.avatar}" alt="" referrerpolicy="no-referrer">` : icon(TEAM_ICON[p.team] || 'user')}</div>
    <div class="grow pl-main">
      <b>${p.name}</b>
      <span>${person ? person.name : 'Sin DNI en la tablet'}</span>
      <div class="pl-tags">
        <span class="pl-team">${icon(TEAM_ICON[p.team] || 'user', 'i-sm')} ${p.teamName}</span>
        ${p.callsign ? html`<span class="pl-tag">${p.callsign}</span>` : ''}
        ${p.staff || p.permission ? html`<span class="pl-tag staff">${icon('crown', 'i-sm')} ${p.staff || p.permission}</span>` : ''}
        ${p.person?.wanted ? html`<span class="pl-tag danger">${icon('target', 'i-sm')} Busca y captura</span>` : ''}
        ${p.wantedStars ? html`<span class="pl-tag warn">${'★'.repeat(Math.min(5, p.wantedStars))}</span>` : ''}
      </div>
      ${p.vehicles?.length ? html`<div class="pl-veh">${icon('car', 'i-sm')} ${p.vehicles.map((v) => v.name).join(' · ')}</div>` : ''}
    </div>
  </div>`;
}

/* =========================================================
   Ficha policial: ¿está jugando ahora?
   ========================================================= */
export async function personErlcBox(box, person) {
  if (!state.me.erlc) { box.innerHTML = ''; return; }
  box.innerHTML = html`<div class="erlc-person">${icon('gamepad')} <span class="muted">Comprobando si está en el servidor...</span></div>`;
  try {
    const d = await api(`/erlc/person/${encodeURIComponent(person.id)}`);
    if (!d.configured) { box.innerHTML = ''; return; }
    if (!d.ok) { box.innerHTML = html`<div class="erlc-person off">${icon('gamepad')} <span>ER:LC: ${d.error}</span></div>`; return; }
    const p = d.player;
    box.innerHTML = html`<div class="erlc-person ${d.inGame ? 'in' : 'off'}" style="--c:${p?.teamColor || '#64748b'}">
      <span class="ep-ico">${icon('gamepad')}</span>
      <div class="grow">
        <b>${d.inGame ? html`<span class="live-dot"></span> Jugando ahora en el servidor` : 'No está en el servidor ahora'}</b>
        <span>${d.inGame ? `${p.name} · ${p.teamName}${p.callsign ? ` · ${p.callsign}` : ''}${d.vehicles.length ? ` · Coche: ${d.vehicles.map((v) => v.name).join(', ')}` : ''}` : d.roblox ? `@${d.roblox}` : 'Sin usuario de Roblox en el DNI'}</span>
      </div>
      ${d.roblox ? html`<button class="btn btn-sm" id="erlc-pm">${icon('send', 'i-sm')} Mensaje en el juego</button>` : ''}
    </div>`;
    box.querySelector('#erlc-pm')?.addEventListener('click', () => pmModal(person));
  } catch (e) { box.innerHTML = html`<div class="erlc-person off">${icon('gamepad')} <span>${e.message}</span></div>`; }
}

export function pmModal(person, preset = '') {
  const quick = ['Detente, la policía quiere hablar contigo.', 'Tienes multas pendientes: págalas en la tablet.', 'Estás citado/a en comisaría.', 'Tienes una orden de busca y captura.'];
  modal({
    title: `Mensaje en el juego · ${person.name}`, iconName: 'gamepad', color: '#2f6bff', submitText: 'Enviar al juego',
    body: html`<p class="hint" style="margin-top:0">Le llega como mensaje privado (:pm) dentro de ER:LC.</p>
      <div class="chips mb" id="pm-quick">${quick.map((t) => html`<button type="button" class="chip" data-t="${t}">${t}</button>`)}</div>
      <label class="field"><span>Mensaje</span><textarea class="input" name="message" rows="3" maxlength="180" required>${preset}</textarea></label>`,
    onOpen: (form) => form.querySelectorAll('#pm-quick [data-t]').forEach((b) => { b.onclick = () => { form.message.value = b.dataset.t; }; }),
    onSubmit: async (d) => { afterCommand(await post('/erlc/pm', { personId: person.id, message: d.message }), 'El mensaje privado', 'Mensaje enviado al juego.'); },
  });
}

/* =========================================================
   Administración: consola y registros del servidor
   ========================================================= */
const LOGS = [
  ['join', 'Entradas y salidas', 'door'], ['kill', 'Muertes', 'target'], ['command', 'Comandos', 'terminal'], ['modcalls', 'Llamadas al staff', 'bell'], ['bans', 'Baneados', 'ban'],
];

export async function adminErlcView(el, _p, ctx, adminTabs) {
  let kind = 'join';
  el.innerHTML = html`${adminTabs('admin/erlc')}<div id="ae-body">${loading()}</div>`;
  const body = el.querySelector('#ae-body');
  const status = await api('/erlc/status');
  const health = await api('/erlc/health');
  const owner = state.perms.owner;
  body.innerHTML = html`
    ${state.perms.creator && status.configured ? html`<div class="flex mb" style="justify-content:flex-end"><button class="btn btn-sm" data-go="erlc/conectar">${icon('plug', 'i-sm')} Conexión con ER:LC</button></div>` : ''}
    ${!status.configured ? notConnected() : html`<div class="erlc-hero">${status.ok ? serverCard(status) : errorBox(status)}
      <div class="card">
        <div class="card-head"><h2>${icon('terminal')} Consola del servidor</h2><span class="muted">${owner ? 'Control total' : 'Moderador: :h, :m y :pm'}</span></div>
        <form id="ae-cmd" class="form" autocomplete="off">
          <div class="chips" id="ae-quick">
            <button type="button" class="chip on" data-c=":h">${icon('megaphone', 'i-sm')} Aviso (:h)</button>
            <button type="button" class="chip" data-c=":m">${icon('chat', 'i-sm')} Mensaje grande (:m)</button>
            <button type="button" class="chip" data-c=":pm" data-user="1">${icon('send', 'i-sm')} Privado (:pm)</button>
            ${owner ? html`<button type="button" class="chip" data-c=":kick" data-user="1">${icon('door', 'i-sm')} Echar (:kick)</button><button type="button" class="chip" data-c=":weather">${icon('sun', 'i-sm')} Tiempo (:weather)</button><button type="button" class="chip" data-c="">${icon('terminal', 'i-sm')} Comando libre</button>` : ''}
          </div>
          <div class="ae-line">
            <span>${icon('terminal')}</span>
            <input class="input" name="user" id="ae-user" maxlength="40" placeholder="Usuario de Roblox" hidden>
            <input class="input" name="command" id="ae-text" maxlength="280" placeholder="Escribe aquí el aviso para todo el servidor...">
            <button class="btn btn-primary">${icon('send')} Ejecutar</button>
          </div>
          <div class="ae-result" id="ae-result" hidden></div>
          <p class="hint" style="margin:0">Se ejecuta en el juego como «servidor virtual». ER:LC admite un comando cada 5 segundos. Si ER:LC no deja a la tablet mandarlo sola, te lo da listo para pegar en el chat del juego.${health.lastError ? ` · Último error: ${health.lastError.message}` : ''}</p>
        </form>
      </div></div>
      <div class="card mt" id="ae-stats">${loading()}</div>
      <div class="mt ae-logbar">${raw(String(html`<div class="chips" id="ae-logs">${LOGS.map(([k, label, ic]) => html`<button class="chip ${k === kind ? 'on' : ''}" data-k="${k}">${icon(ic, 'i-sm')} ${label}</button>`)}</div>`))}
        <div class="input-icon ae-search">${icon('search')}<input class="input" id="ae-q" type="search" maxlength="40" placeholder="Buscar jugador o comando..." autocomplete="off"></div></div>
      <div class="card mt" id="ae-list">${loading()}</div>`}`;
  if (!status.configured) return;
  bindCopy(body);
  const form = body.querySelector('#ae-cmd');
  // Se elige el tipo (aviso, mensaje, privado...) y se escribe solo el texto: la tablet monta el comando.
  const PH = { ':h': 'Escribe aquí el aviso para todo el servidor...', ':m': 'Escribe el mensaje grande para todo el servidor...', ':pm': 'Mensaje privado...', ':kick': 'Motivo (opcional)', ':weather': 'clear, rain, snow, storm o fog', '': 'Comando completo, ej: :h Hola a todos' };
  let mode = ':h';
  const userIn = form.querySelector('#ae-user'), textIn = form.querySelector('#ae-text'), result = form.querySelector('#ae-result');
  body.querySelectorAll('#ae-quick [data-c]').forEach((b) => {
    b.onclick = () => {
      mode = b.dataset.c;
      body.querySelectorAll('#ae-quick [data-c]').forEach((x) => x.classList.toggle('on', x === b));
      userIn.hidden = !b.dataset.user;
      textIn.placeholder = PH[mode] ?? '';
      (b.dataset.user ? userIn : textIn).focus();
    };
  });
  const build = () => {
    const text = textIn.value.trim(), user = userIn.value.trim().replace(/^@/, '');
    if (text.startsWith(':')) return text; // ya es un comando completo
    if (!mode) return text ? `:${text}` : '';
    if (mode === ':pm' || mode === ':kick') {
      if (!user) { userIn.focus(); throw new Error('Escribe el usuario de Roblox.'); }
      if (mode === ':pm' && !text) throw new Error('Escribe el mensaje privado.');
      return `${mode} ${user}${text ? ` ${text}` : ''}`;
    }
    if (!text) throw new Error(mode === ':weather' ? 'Escribe el tiempo: clear, rain, snow, storm o fog.' : 'Escribe el mensaje.');
    return `${mode} ${text}`;
  };
  const show = (ok, msg) => { result.hidden = false; result.className = `ae-result ${ok ? 'ok' : 'err'}`; result.innerHTML = String(html`${icon(ok ? 'check' : 'alert', 'i-sm')} ${msg}`); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    let command;
    try { command = build(); } catch (ex) { show(false, ex.message); textIn.focus(); return; }
    const btn = form.querySelector('button.btn-primary'); btn.disabled = true;
    show(true, 'Enviando al juego...');
    try {
      const r = await post('/erlc/command', { command });
      if (r.manual) { show(true, `Listo para pegar en el juego: «${command}».`); manualCommand(r.manual, 'El comando'); }
      else { show(true, `Hecho: «${command}» enviado al servidor.`); toast(`Ejecutado: ${command}`, 'success', { iconName: 'terminal' }); }
      textIn.value = ''; if (mode === ':kick') userIn.value = '';
      if (kind === 'command') loadLogs();
    } catch (ex) { show(false, ex.message || 'No se pudo enviar.'); }
    finally { btn.disabled = false; }
  };
  const list = body.querySelector('#ae-list');
  const qIn = body.querySelector('#ae-q');
  let allRows = [];
  const loadLogs = async () => {
    list.innerHTML = loading();
    const d = await api(`/erlc/logs/${kind}`);
    if (!d.ok) { list.innerHTML = String(errorBox(d)); return; }
    allRows = d.rows || [];
    drawLogs();
  };
  // Buscador: filtra lo ya cargado por nombre de jugador, comando o ID (sin volver a preguntar a ER:LC).
  const drawLogs = () => {
    const q = qIn.value.trim().toLowerCase();
    const rows = q ? allRows.filter((r) => [r.player, r.killer, r.killed, r.caller, r.moderator, r.command, r.name, r.robloxId].some((v) => v != null && String(v).toLowerCase().includes(q))) : allRows;
    if (!rows.length) { list.innerHTML = String(q ? emptyState('search', 'Sin resultados', `Nada coincide con «${qIn.value.trim()}».`) : emptyState(LOGS.find((x) => x[0] === kind)[2], 'Sin registros', 'Todavía no hay nada aquí.')); return; }
    list.innerHTML = String(html`${q ? html`<div class="muted ae-count">${rows.length} de ${allRows.length} registros</div>` : ''}<div class="table-wrap"><table class="table"><thead><tr>${kind === 'bans' ? html`<th>Jugador</th><th>ID de Roblox</th>` : html`<th>Cuándo</th><th>Qué pasó</th>`}</tr></thead><tbody>
      ${rows.map((r) => kind === 'bans' ? html`<tr><td><b>${r.name}</b></td><td class="mono muted">${r.robloxId}</td></tr>` : html`<tr>
        <td class="muted" style="white-space:nowrap">${r.at ? dateTime(r.at) : '—'}</td>
        <td>${kind === 'join' ? html`<span class="pill ${r.join ? 'pill-ok' : ''}">${r.join ? 'Entra' : 'Sale'}</span> <b>${r.player}</b>`
          : kind === 'kill' ? html`<b>${r.killer}</b> <span class="muted">ha matado a</span> <b>${r.killed}</b>`
          : kind === 'command' ? html`<b>${r.player}</b> <code class="ae-code">${r.command}</code>`
          : html`<b>${r.caller}</b> <span class="muted">llama al staff</span>${r.moderator ? html` · <span class="pill pill-ok">Atendida por ${r.moderator}</span>` : html` · <span class="pill pill-warn">Sin atender</span>`}`}</td>
      </tr>`)}</tbody></table></div>`);
  };
  body.querySelectorAll('#ae-logs [data-k]').forEach((b) => { b.onclick = () => { kind = b.dataset.k; body.querySelectorAll('#ae-logs [data-k]').forEach((x) => x.classList.toggle('on', x === b)); loadLogs(); }; });
  qIn.addEventListener('input', debounce(drawLogs, 150));
  statsCard(body.querySelector('#ae-stats'), status.ok ? status.server.current : null);
  await loadLogs();
  ctx.onEvent = null;
}

/* =========================================================
   Estadísticas: gente en el servidor (24 h y horas punta)
   ========================================================= */
const pad2 = (n) => String(n).padStart(2, '0');
const hm = (t) => { const d = new Date(t); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const DAY_MS = 24 * 3600 * 1000, SLOT = 1800000;

async function statsCard(box, now) {
  let d;
  try { d = await api('/erlc/stats'); } catch (e) { box.innerHTML = String(html`<div class="muted">${e.message}</div>`); return; }
  const pts = d.points || [];
  const t0 = Date.now();
  const startToday = new Date(); startToday.setHours(0, 0, 0, 0);
  const today = pts.filter((p) => p.t >= startToday.getTime());
  const peakToday = today.reduce((m, p) => (p.players > m.players ? p : m), { players: 0 });
  const peakWeek = pts.reduce((m, p) => (p.players > m.players ? p : m), { players: 0 });
  const staffToday = today.reduce((m, p) => Math.max(m, p.staff), 0);
  // Horas punta: media de jugadores por hora del día (en tu hora), solo con los tramos que tienen datos.
  const hours = Array.from({ length: 24 }, (_, h) => ({ h, sum: 0, n: 0 }));
  for (const p of pts) { const h = new Date(p.t).getHours(); hours[h].sum += p.players; hours[h].n++; }
  hours.forEach((x) => { x.avg = x.n ? x.sum / x.n : null; });
  const best = hours.filter((x) => x.avg != null).sort((a, b) => b.avg - a.avg)[0];
  const tile = (label, value, sub) => html`<div class="st-tile"><span>${label}</span><b>${value}</b>${sub ? html`<em>${sub}</em>` : ''}</div>`;
  const empty = !pts.length;
  box.innerHTML = String(html`
    <div class="card-head"><h2>${icon('activity')} Estadísticas del servidor</h2><span class="muted">Se apunta mientras alguien usa la tablet</span></div>
    <div class="st-tiles">
      ${tile('Ahora', now ?? '—', 'jugando')}
      ${tile('Pico de hoy', empty ? '—' : peakToday.players, peakToday.t ? `a las ${hm(peakToday.t)}` : '')}
      ${tile('Pico 7 días', empty ? '—' : peakWeek.players, peakWeek.t ? new Date(peakWeek.t).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric' }) : '')}
      ${tile('Hora punta', best ? `${pad2(best.h)}:00` : '—', best ? `media de ${Math.round(best.avg)} jugadores` : '')}
      ${tile('Staff máx. hoy', empty ? '—' : staffToday, 'a la vez')}
    </div>
    ${empty ? html`<div class="st-empty">${icon('activity')}<span>Todavía no hay datos. Se van apuntando solos cada 5 minutos mientras alguien tiene la tablet abierta con el servidor encendido.</span></div>` : html`
    <div class="st-charts">
      <div class="st-chart"><div class="st-title">Jugadores · últimas 24 horas</div><div class="st-plot" id="st-day"></div></div>
      <div class="st-chart"><div class="st-title">Horas con más gente · media de 7 días</div><div class="st-plot" id="st-hours"></div></div>
    </div>`}`);
  if (empty) return;

  /* --- 24 h: línea con área; los huecos sin datos cortan la línea --- */
  const W = 600, H = 170, L = 30, R = 8, T = 10, B = 22;
  const from = Math.floor((t0 - DAY_MS) / SLOT) * SLOT;
  const slots = Array.from({ length: 49 }, (_, i) => from + i * SLOT);
  const byT = new Map(pts.map((p) => [p.t, p]));
  const day = slots.map((t) => ({ t, p: byT.get(t) || null }));
  const maxY = Math.max(5, ...day.map((x) => x.p?.players || 0));
  const niceMax = Math.ceil(maxY / 10) * 10;
  const X = (i) => L + (i / (slots.length - 1)) * (W - L - R);
  const Y = (v) => T + (1 - v / niceMax) * (H - T - B);
  const segs = []; let cur = [];
  day.forEach((x, i) => { if (x.p) cur.push([X(i), Y(x.p.players)]); else if (cur.length) { segs.push(cur); cur = []; } });
  if (cur.length) segs.push(cur);
  const line = segs.map((s) => `M${s.map((q) => q.map((v) => v.toFixed(1)).join(',')).join('L')}`).join('');
  const area = segs.map((s) => `M${s[0][0].toFixed(1)},${Y(0)}L${s.map((q) => q.map((v) => v.toFixed(1)).join(',')).join('L')}L${s[s.length - 1][0].toFixed(1)},${Y(0)}Z`).join('');
  const grid = [0, niceMax / 2, niceMax].map((v) => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" class="st-grid"/><text x="${L - 6}" y="${Y(v) + 4}" class="st-ax" text-anchor="end">${v}</text>`).join('');
  const xt = day.map((x, i) => (new Date(x.t).getMinutes() === 0 && new Date(x.t).getHours() % 6 === 0 ? `<text x="${X(i)}" y="${H - 6}" class="st-ax" text-anchor="middle">${pad2(new Date(x.t).getHours())}:00</text>` : '')).join('');
  const dots = segs.filter((s) => s.length === 1).map((s) => `<circle cx="${s[0][0]}" cy="${s[0][1]}" r="3" class="st-dot"/>`).join('');
  const dayEl = box.querySelector('#st-day');
  dayEl.innerHTML = `<svg viewBox="0 0 ${W} ${H}" class="st-svg" role="img" aria-label="Jugadores en el servidor en las últimas 24 horas">${grid}${xt}<path d="${area}" class="st-area"/><path d="${line}" class="st-line"/>${dots}<line class="st-cross" y1="${T}" y2="${H - B}" x1="0" x2="0" hidden/><circle class="st-hover" r="4" hidden/></svg><div class="st-tip" hidden></div>`;
  const svg = dayEl.querySelector('svg'), tip = dayEl.querySelector('.st-tip'), cross = svg.querySelector('.st-cross'), hov = svg.querySelector('.st-hover');
  const hide = () => { tip.hidden = true; cross.setAttribute('hidden', ''); hov.setAttribute('hidden', ''); };
  svg.addEventListener('pointermove', (e) => {
    const r = svg.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(slots.length - 1, Math.round(((x - L) / (W - L - R)) * (slots.length - 1))));
    const it = day[i];
    cross.setAttribute('x1', X(i)); cross.setAttribute('x2', X(i)); cross.removeAttribute('hidden');
    if (it.p) { hov.setAttribute('cx', X(i)); hov.setAttribute('cy', Y(it.p.players)); hov.removeAttribute('hidden'); } else hov.setAttribute('hidden', '');
    tip.innerHTML = it.p ? `<b>${hm(it.t)}</b> · ${it.p.players} jugando${it.p.staff ? ` · ${it.p.staff} staff` : ''}` : `<b>${hm(it.t)}</b> · sin datos`;
    tip.hidden = false;
    tip.style.left = `${Math.min(80, Math.max(12, (X(i) / W) * 100))}%`;
  });
  svg.addEventListener('pointerleave', hide);

  /* --- Horas punta: 24 barras (en tu hora), la más alta con su número --- */
  const HW = 600, HH = 170, HL = 30, HB = 22, HT = 14;
  const maxA = Math.max(1, ...hours.map((x) => x.avg || 0));
  const nice2 = Math.ceil(maxA / 10) * 10;
  const bw = (HW - HL - 8) / 24;
  const HY = (v) => HT + (1 - v / nice2) * (HH - HT - HB);
  const g2 = [0, nice2 / 2, nice2].map((v) => `<line x1="${HL}" x2="${HW - 8}" y1="${HY(v)}" y2="${HY(v)}" class="st-grid"/><text x="${HL - 6}" y="${HY(v) + 4}" class="st-ax" text-anchor="end">${Math.round(v)}</text>`).join('');
  const bars = hours.map((x) => {
    const bx = HL + x.h * bw + 1, w = bw - 2;
    if (x.avg == null) return `<rect x="${bx}" y="${HY(0) - 2}" width="${w}" height="2" class="st-bar-none" data-h="${x.h}"/>`;
    const y = HY(x.avg), h = Math.max(2, HY(0) - y);
    return `<path d="M${bx},${HY(0)}V${y + Math.min(4, h)}q0,-4 4,-4h${w - 8}q4,0 4,4V${HY(0)}Z" class="st-bar ${x === best ? 'top' : ''}" data-h="${x.h}"/>${x === best ? `<text x="${bx + w / 2}" y="${y - 4}" class="st-val" text-anchor="middle">${Math.round(x.avg)}</text>` : ''}`;
  }).join('');
  const hx = [0, 6, 12, 18, 23].map((h) => `<text x="${HL + h * bw + bw / 2}" y="${HH - 6}" class="st-ax" text-anchor="middle">${pad2(h)}h</text>`).join('');
  const hEl = box.querySelector('#st-hours');
  hEl.innerHTML = `<svg viewBox="0 0 ${HW} ${HH}" class="st-svg" role="img" aria-label="Media de jugadores por hora del día">${g2}${bars}${hx}${hours.map((x) => `<rect x="${HL + x.h * bw}" y="${HT}" width="${bw}" height="${HH - HT - HB}" fill="transparent" data-hit="${x.h}"/>`).join('')}</svg><div class="st-tip" hidden></div>`;
  const tip2 = hEl.querySelector('.st-tip');
  hEl.querySelectorAll('[data-hit]').forEach((r) => {
    r.addEventListener('pointerenter', () => {
      const x = hours[Number(r.dataset.hit)];
      tip2.innerHTML = `<b>${pad2(x.h)}:00 – ${pad2(x.h)}:59</b> · ${x.avg == null ? 'sin datos' : `media de ${Math.round(x.avg)} jugadores`}`;
      tip2.hidden = false; tip2.style.left = `${Math.min(80, Math.max(12, ((HL + x.h * bw + bw / 2) / HW) * 100))}%`;
      hEl.querySelectorAll('.st-bar,.st-bar-none').forEach((b) => b.classList.toggle('dim', b.dataset.h !== r.dataset.hit));
    });
  });
  hEl.querySelector('svg').addEventListener('pointerleave', () => { tip2.hidden = true; hEl.querySelectorAll('.dim').forEach((b) => b.classList.remove('dim')); });
}

/* =========================================================
   Conectar ER:LC (solo el creador de la tablet)
   ========================================================= */
const STEPS = [
  ['gamepad', 'Abre ER:LC en Roblox', 'Entra en <b>el servidor privado</b> (con la cuenta del dueño del servidor o alguien con acceso a sus ajustes).'],
  ['wrench', 'Ve a los ajustes del servidor', 'Abre el menú del servidor privado → <b>Settings</b> (Ajustes) y busca el apartado <b>API</b>.'],
  ['star', 'Activa la API', 'Si no la tienes, hace falta el pack <b>«ER:LC API»</b> del servidor (se compra una vez dentro del juego).'],
  ['key', 'Copia la «Server Key»', 'Pulsa para generar o ver la clave y cópiala <b>entera</b>. Si la has compartido sin querer, genera una nueva.'],
  ['plug', 'Pégala aquí abajo', 'Pulsa <b>Conectar</b>: la tablet la prueba con ER:LC al momento y, si es buena, ya está.'],
];

export async function connectView(el, _p, ctx) {
  el.innerHTML = loading();
  let c = await api('/erlc/connection');
  // IP fija gratis: los comandos salen por Upstash QStash desde sus IPs, que se añaden en ER:LC.
  const relayCard = () => {
    const r = c.relay || {};
    const ips = r.ips?.length ? r.ips : (r.seen || []);
    const refused = !!r.refusedUntil || (r.last && !r.last.ok && r.last.kind === 'ip');
    const st = !r.on ? ['Sin poner', ''] : refused ? ['ER:LC rechaza las IPs', 'warn'] : r.last?.ok ? ['Funcionando', 'on'] : ['Puesto, falta probar', 'on'];
    return html`<div class="card mt rl-card ${st[1]}">
      <div class="card-head"><h2>${icon('globe')} IP fija gratis para los comandos</h2><span class="rl-state ${st[1]}">${st[0]}</span></div>
      <p class="hint" style="margin-top:0">ER:LC solo acepta comandos (:h, :pm, :kick...) desde IPs de confianza y Vercel no tiene IP fija. Con <b>Upstash QStash</b> (gratis, sin tarjeta, 1.000 comandos al día) los comandos salen desde sus IPs fijas y la tablet los manda sola. Tu IP no se usa ni se ve en ningún sitio.</p>
      <ol class="cx-steps rl-steps">
        <li><span class="cx-n">1</span><div><b>${icon('user', 'i-sm')} Entra en Upstash</b><span>Abre <a href="https://console.upstash.com/qstash" target="_blank" rel="noopener">console.upstash.com/qstash</a> y entra con Google o GitHub (es un clic, no hay que rellenar nada).</span></div></li>
        <li><span class="cx-n">2</span><div><b>${icon('key', 'i-sm')} Copia el token</b><span>En la página de QStash, en el recuadro <b>«.env»</b>, deja <b>sin marcar</b> «Read-Only Token», pulsa el botón de <b>copiar</b> (los dos cuadrados, arriba a la derecha) y pégalo aquí abajo tal cual. La tablet coge solo el token y la región; las «signing keys» no se guardan.</span>
          ${r.on ? html`<div class="rl-on">${icon('check', 'i-sm')} Token puesto <b class="mono">${r.hint || '••••'}</b>${r.source === 'env' ? ' (desde Vercel)' : ''}
              <button class="btn btn-sm btn-ghost" id="rl-edit">${icon('edit', 'i-sm')} Cambiar</button>${r.source === 'panel' ? html`<button class="btn btn-sm btn-ghost" id="rl-off">${icon('trash', 'i-sm')} Quitar</button>` : ''}</div>` : ''}
          <form id="rl-form" class="rl-form" autocomplete="off" data-lpignore="true" ${r.on ? 'hidden' : ''}>
            <textarea class="input mono cx-hidden rl-ta" id="rl-token" rows="2" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other" placeholder="Pega aquí lo que copia el botón del recuadro «.env» (o solo el QSTASH_TOKEN)" required></textarea>
            <button class="btn btn-primary" id="rl-go">${icon('check', 'i-sm')} Guardar</button>
          </form></div></li>
        <li><span class="cx-n">3</span><div><b>${icon('shield', 'i-sm')} Añade estas IPs en ER:LC</b><span>En <a href="https://api.erlc.gg/server-owners" target="_blank" rel="noopener">api.erlc.gg/server-owners</a> → tu servidor → ajustes → <b>IPs de confianza</b>, añade cada una (comentario: «QStash tablet»).</span>
          ${ips.length ? html`<div class="rl-ips">${ips.map((ip) => html`<button type="button" class="rl-ip mono" data-ipcopy="${ip}" title="Copiar">${ip} ${icon('copy', 'i-sm')}</button>`)}</div>
            <button type="button" class="btn btn-sm btn-ghost" data-ipcopy="${ips.join('\n')}">${icon('copy', 'i-sm')} Copiar todas (${ips.length})</button>`
            : html`<p class="hint">La lista sale aquí en cuanto pongas el token y pulses «Probar» (paso 4).</p>`}</div></li>
        <li><span class="cx-n">4</span><div><b>${icon('megaphone', 'i-sm')} Prueba</b><span>Pulsa el botón: sale un aviso (:h) dentro del juego. Hace falta alguien en el servidor.</span>
          <div class="btn-row mt-s"><button class="btn btn-sm" id="rl-test" ${!r.on || !c.connected ? 'disabled' : ''}>${icon('megaphone', 'i-sm')} Probar</button></div>
          ${r.last ? html`<div class="rl-last ${r.last.ok ? 'ok' : 'bad'}">${icon(r.last.ok ? 'check' : 'alert', 'i-sm')} ${r.last.ok ? 'Último comando: ER:LC lo ha aceptado' : r.last.message} <span class="dim">· ${timeAgo(r.last.at)}</span></div>` : ''}
          ${refused ? html`<p class="hint">Mientras tanto los comandos se dan para copiar y pegar. Cuando añadas las IPs, pulsa «Probar» otra vez.</p>` : ''}</div></li>
      </ol>
    </div>`;
  };
  const bindRelay = () => {
    el.querySelectorAll('[data-ipcopy]').forEach((b) => { b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.ipcopy); toast(b.dataset.ipcopy.includes('\n') ? 'IPs copiadas.' : `IP ${b.dataset.ipcopy} copiada.`, 'success'); } catch { toast(b.dataset.ipcopy, 'info'); } }; });
    const f = el.querySelector('#rl-form');
    if (!f) return;
    el.querySelector('#rl-edit')?.addEventListener('click', () => { f.hidden = false; el.querySelector('#rl-token').focus(); });
    f.onsubmit = async (e) => {
      e.preventDefault();
      const b = el.querySelector('#rl-go'); b.disabled = true;
      try {
        const r = await post('/erlc/connection/relay', { token: el.querySelector('#rl-token').value.trim() });
        c.relay = r.relay; c.commands = r.commands;
        toast('Token de QStash guardado. Ahora añade las IPs en ER:LC y pulsa «Probar».', 'success', { iconName: 'globe' });
        draw();
      } catch (err) { toast(err.message, 'error'); b.disabled = false; }
    };
    el.querySelector('#rl-off')?.addEventListener('click', async () => {
      if (!await confirmDialog({ title: '¿Quitar QStash?', message: 'Los comandos volverán a darse para copiar y pegar en el juego.', confirmText: 'Quitar', danger: true })) return;
      try { const r = await post('/erlc/connection/relay/delete', {}); c.relay = r.relay; c.commands = r.commands; toast('QStash quitado.', 'success'); draw(); } catch (err) { toast(err.message, 'error'); }
    });
    el.querySelector('#rl-test')?.addEventListener('click', (e) => sendPing(e.currentTarget));
  };
  // Aviso de prueba en el juego. Por QStash el resultado llega unos segundos después.
  const sendPing = async (btn) => {
    btn.disabled = true;
    try {
      const r = await post('/erlc/connection/ping', {});
      if (r.relayError) toast(`QStash: ${r.relayError}`, 'error');
      afterCommand(r, 'El aviso de prueba', r.relay ? 'Enviado por QStash: en unos segundos sale aquí si ER:LC lo ha aceptado.' : 'Aviso enviado: míralo dentro del juego.');
      if (r.commands && r.commands !== c.commands) { c.commands = r.commands; draw(); }
      if (r.relay) {
        const before = c.relay?.last?.at || 0;
        for (let i = 0; i < 6; i++) {
          await new Promise((res) => setTimeout(res, 2500));
          const n = await api('/erlc/connection').catch(() => null);
          if (n && (n.relay?.last?.at || 0) > before) { c = { ...c, relay: n.relay, commands: n.commands }; draw(); toast(n.relay.last.ok ? '¡ER:LC ha aceptado el comando por QStash!' : n.relay.last.message, n.relay.last.ok ? 'success' : 'error'); return; }
        }
      }
    } catch (err) { toast(err.message, 'error'); }
    btn.disabled = false;
  };
  const draw = () => {
    const live = c.connected && c.ok && c.server;
    el.innerHTML = html`
      <div class="cx-hero ${c.connected ? (c.ok === false ? 'warn' : 'on') : ''}">
        <div class="cx-plug">${icon(c.connected ? 'gamepad' : 'plug')}</div>
        <div class="grow">
          <div class="cx-kicker">${icon('lock', 'i-sm')} Solo lo ves tú</div>
          <h1>${c.connected ? (live ? 'Conectada a tu servidor' : 'Clave puesta') : 'Conecta la tablet con ER:LC'}</h1>
          <p>${live ? html`<b>${c.server.name}</b> · ${c.server.current}/${c.server.max || '—'} jugando${c.server.joinKey ? html` · código <b class="mono">${c.server.joinKey}</b>` : ''}`
            : c.connected ? (c.error || 'Comprobando...') : 'Sigue los pasos, pega la clave de tu servidor privado y listo. Nadie más de la tablet puede ver ni cambiar esto.'}</p>
        </div>
        <span class="cx-state">${c.connected ? (live ? html`<span class="live-dot"></span> En directo` : c.ok === false ? 'Sin respuesta' : 'Conectada') : 'Sin conectar'}</span>
      </div>

      <div class="cx-grid">
        <div class="card">
          <div class="card-head"><h2>${icon('list')} Cómo conseguir la clave</h2><span class="muted">2 minutos</span></div>
          <ol class="cx-steps">${STEPS.map(([ic, t, d], i) => html`<li><span class="cx-n">${i + 1}</span><div><b>${icon(ic, 'i-sm')} ${t}</b><span>${raw(d)}</span></div></li>`)}</ol>
        </div>

        <div class="card">
          <div class="card-head"><h2>${icon('server')} ${c.connected ? 'Tu servidor conectado' : 'Añadir tu servidor'}</h2>${c.connected ? html`<span class="muted">1 servidor</span>` : ''}</div>
          ${c.connected ? html`<div class="cx-item ${live ? 'on' : c.ok === false ? 'warn' : ''}">
            <div class="cx-item-top">
              <span class="cx-item-ico">${icon('gamepad')}</span>
              <div class="grow"><b>${live ? c.server.name : 'Servidor de ER:LC'}</b>
                <span>${live ? html`${c.server.current}/${c.server.max || '—'} jugando${c.server.joinKey ? html` · código <b class="mono">${c.server.joinKey}</b>` : ''}` : (c.error || 'Sin respuesta ahora mismo')}</span></div>
              <span class="cx-item-state">${live ? html`<span class="live-dot"></span> En directo` : c.ok === false ? 'Sin respuesta' : 'Guardada'}</span>
            </div>
            <div class="cx-item-meta">
              <span>${icon('key', 'i-sm')} Clave <b class="mono">${c.hint || '••••'}</b></span>
              <span>${icon('user', 'i-sm')} ${c.source === 'env' ? 'Puesta en Vercel (ERLC_SERVER_KEY)' : `${c.updatedBy ? `Puesta por ${c.updatedBy}` : 'Puesta desde la tablet'}${c.updatedAt ? ` · ${timeAgo(c.updatedAt)}` : ''}`}</span>
              <span>${icon('map', 'i-sm')} Mapa en directo ${c.mapOk === false ? 'sin posiciones' : 'activado'}</span>
              <span>${icon('terminal', 'i-sm')} Comandos ${c.proxy ? 'automáticos (proxy con IP fija)' : c.commands === 'relay' ? 'automáticos (QStash, IP fija)' : c.commands === 'manual' ? 'listos para copiar y pegar en el juego' : 'automáticos'}</span>
            </div>
            <div class="cx-item-actions">
              <button class="btn btn-sm" id="cx-test">${icon('refresh', 'i-sm')} Probar</button>
              <button class="btn btn-sm" id="cx-edit">${icon('edit', 'i-sm')} Editar clave</button>
              <button class="btn btn-sm" id="cx-ping">${icon('megaphone', 'i-sm')} Aviso en el juego</button>
              <button class="btn btn-sm" data-go="erlc/mapa">${icon('map', 'i-sm')} Ver mapa</button>
              ${c.source === 'panel' ? html`<button class="btn btn-sm btn-danger" id="cx-off">${icon('trash', 'i-sm')} Eliminar</button>` : ''}
            </div>
          </div>` : ''}
          <div id="cx-editor" ${c.connected ? 'hidden' : ''}>
          ${c.source === 'env' ? html`<p class="hint" style="margin-top:0">Ahora mismo la clave viene de Vercel (ERLC_SERVER_KEY). Si pegas una aquí, manda la de la tablet.</p>` : ''}
          <form id="cx-form" class="form ${c.connected ? 'mt' : ''}" autocomplete="off" data-lpignore="true">
            <label class="field"><span>${c.connected ? 'Nueva Server Key de ER:LC' : 'Server Key de ER:LC'}</span>
              <div class="cx-key"><input class="input mono cx-hidden" name="erlc_server_key" id="cx-key" type="text" inputmode="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other" placeholder="${c.connected ? 'Pega la clave nueva' : 'Pega aquí la clave'}" required><button type="button" class="icon-btn" id="cx-eye" title="Ver u ocultar">${icon('eye')}</button></div>
            </label>
            <div class="btn-row">
              <button class="btn btn-primary btn-lg grow" id="cx-go">${icon('plug')} ${c.connected ? 'Guardar y probar' : 'Conectar y probar'}</button>
              ${c.connected ? html`<button type="button" class="btn btn-lg" id="cx-cancel">Cancelar</button>` : ''}
            </div>
          </form>
          </div>
          <div id="cx-msg"></div>
          <div class="cx-safe">${icon('shield')}<div><b>Tu clave está a salvo</b><span>Se guarda en el servidor de la tablet y nunca llega al navegador de nadie, ni siquiera al tuyo. No la pegues en Discord ni se la pases a nadie: quien la tenga puede mandar comandos a tu servidor.</span></div></div>
        </div>
      </div>

      ${c.proxy ? '' : relayCard()}

      <div class="card mt">
        <div class="card-head"><h2>${icon('sparkles')} Qué hace la tablet con tu servidor</h2></div>
        <div class="cx-feats">
          ${[['users', 'Jugadores en directo', 'Quién está jugando, en qué equipo y con qué indicativo, con su nombre de rol.'],
             ['home', 'Tarjeta en Inicio', 'Todos ven cuánta gente hay, la cola y el código para entrar.'],
             ['shield', 'Ficha policial', 'La policía ve si alguien está jugando y con qué coche, y le puede escribir en el juego.'],
             ['terminal', 'Consola y registros', 'Comandos (:h, :m, :pm...) y registros con buscador: entradas, muertes, comandos, llamadas al staff y baneos.'],
             ['activity', 'Estadísticas', 'Gente en el servidor las últimas 24 horas, picos y las horas con más jugadores.'],
             ['bell', 'Llamadas al staff', 'Cuando alguien pide un moderador en el juego, a los moderadores les salta un aviso (también en el móvil).']]
            .map(([ic, t, d]) => html`<div class="cx-feat"><span>${icon(ic)}</span><b>${t}</b><p>${d}</p></div>`)}
        </div>
      </div>`;
    bindCopy(el);
    const form = el.querySelector('#cx-form'), msg = el.querySelector('#cx-msg');
    // Campo de texto normal tapado con CSS (no type="password"): así el gestor de contraseñas del
    // navegador no lo confunde con un inicio de sesión ni mete la contraseña de Discord u otra web.
    const keyInput = el.querySelector('#cx-key');
    el.querySelector('#cx-eye').onclick = () => { const hidden = keyInput.classList.toggle('cx-hidden'); el.querySelector('#cx-eye').innerHTML = String(icon(hidden ? 'eye' : 'eyeoff')); };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const btn = el.querySelector('#cx-go'); btn.disabled = true; btn.innerHTML = String(html`${icon('refresh')} Probando con ER:LC...`);
      msg.innerHTML = '';
      try {
        const r = await post('/erlc/connection', { key: keyInput.value.trim() });
        form.reset();
        state.me.erlc = true;
        toast(r.server ? `¡Conectada a ${r.server.name}!` : 'Clave guardada.', 'success', { iconName: 'gamepad' });
        c = await api('/erlc/connection');
        draw();
        if (r.warning) el.querySelector('#cx-msg').innerHTML = String(html`<div class="form-info mt">${r.warning}</div>`);
        ctx.onEvent?.('me');
      } catch (err) {
        msg.innerHTML = String(html`<div class="form-error mt">${err.message}</div>`);
        btn.disabled = false; btn.innerHTML = String(html`${icon('plug')} Probar otra vez`);
      }
    };
    el.querySelector('#cx-test')?.addEventListener('click', async () => {
      const b = el.querySelector('#cx-test'); b.disabled = true; b.innerHTML = String(html`${icon('refresh', 'i-sm')} Probando...`);
      try { c = await api('/erlc/connection?probe=1'); } catch (err) { toast(err.message, 'error'); b.disabled = false; return; }
      draw();
      toast(c.ok ? `ER:LC responde bien${c.mapOk === false ? ', pero sin posiciones para el mapa' : ' y el mapa recibe posiciones'}.` : (c.error || 'ER:LC no responde.'), c.ok ? 'success' : 'error');
    });
    el.querySelector('#cx-ping')?.addEventListener('click', (e) => sendPing(e.currentTarget));
    bindRelay();
    const editor = el.querySelector('#cx-editor');
    el.querySelector('#cx-edit')?.addEventListener('click', () => { editor.hidden = false; keyInput.focus(); });
    el.querySelector('#cx-cancel')?.addEventListener('click', () => { form.reset(); msg.innerHTML = ''; editor.hidden = true; });
    el.querySelector('#cx-off')?.addEventListener('click', async () => {
      if (!await confirmDialog({ title: '¿Eliminar el servidor?', message: 'Se borra la clave guardada y la tablet deja de mostrar el servidor y el mapa hasta que añadas otra.', confirmText: 'Eliminar', danger: true })) return;
      try { await post('/erlc/connection/delete', {}); c = await api('/erlc/connection'); state.me.erlc = !!c.connected; toast('Servidor eliminado de la tablet.', 'success'); draw(); } catch (err) { toast(err.message, 'error'); }
    });
  };
  draw();
}
