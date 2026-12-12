// Servidor privado de ER:LC dentro de la tablet: estado en vivo, jugadores, registros y comandos.
import { state, api, post } from '../api.js';
import { html, raw, icon, toast, emptyState, loading, modal, timeAgo, dateTime, debounce } from '../ui.js';

const TEAM_ICON = { Civilian: 'user', Police: 'shield', Sheriff: 'star', Fire: 'flame', DOT: 'wrench', Jail: 'lock' };

/** Aviso cuando la tablet aún no tiene la clave del servidor. */
export function notConnected({ compact = false } = {}) {
  const admin = state.perms.admin;
  return html`<div class="erlc-off ${compact ? 'compact' : ''}">
    <div class="eo-ico">${icon('gamepad')}</div>
    <div class="grow">
      <b>Servidor de ER:LC sin conectar</b>
      <span>${admin
        ? raw('Para conectarlo, el dueño pone la clave del servidor privado en la variable <code>ERLC_SERVER_KEY</code> (ER:LC → tu servidor → Ajustes → «API key»).')
        : 'La administración todavía no ha conectado la tablet con el servidor del juego.'}</span>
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
        ${state.perms.admin ? html`<button class="btn" data-go="admin/erlc">${icon('terminal')} Consola de administración</button>` : ''}</div>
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
    onSubmit: async (d) => { await post('/erlc/pm', { personId: person.id, message: d.message }); toast('Mensaje enviado al juego.', 'success', { iconName: 'gamepad' }); },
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
    ${!status.configured ? notConnected() : html`<div class="erlc-hero">${status.ok ? serverCard(status) : errorBox(status)}
      <div class="card">
        <div class="card-head"><h2>${icon('terminal')} Consola del servidor</h2><span class="muted">${owner ? 'Control total' : 'Moderador: :h, :m y :pm'}</span></div>
        <form id="ae-cmd" class="form" autocomplete="off">
          <div class="chips" id="ae-quick">
            <button type="button" class="chip" data-c=":h ">${icon('megaphone', 'i-sm')} Aviso (:h)</button>
            <button type="button" class="chip" data-c=":m ">${icon('chat', 'i-sm')} Mensaje grande (:m)</button>
            <button type="button" class="chip" data-c=":pm ">${icon('send', 'i-sm')} Privado (:pm usuario)</button>
            ${owner ? html`<button type="button" class="chip" data-c=":kick ">${icon('door', 'i-sm')} Echar (:kick)</button><button type="button" class="chip" data-c=":weather ">${icon('sun', 'i-sm')} Tiempo (:weather)</button>` : ''}
          </div>
          <div class="ae-line"><span>${icon('terminal')}</span><input class="input mono" name="command" maxlength="300" placeholder=":h ¡Bienvenidos a Castelldefels RP!" required><button class="btn btn-primary">${icon('send')} Ejecutar</button></div>
          <p class="hint" style="margin:0">Se ejecuta en el juego como «servidor virtual». ER:LC admite un comando cada 5 segundos.${health.lastError ? ` · Último error: ${health.lastError.message}` : ''}</p>
        </form>
      </div></div>
      <div class="mt">${raw(String(html`<div class="chips" id="ae-logs">${LOGS.map(([k, label, ic]) => html`<button class="chip ${k === kind ? 'on' : ''}" data-k="${k}">${icon(ic, 'i-sm')} ${label}</button>`)}</div>`))}</div>
      <div class="card mt" id="ae-list">${loading()}</div>`}`;
  if (!status.configured) return;
  bindCopy(body);
  const form = body.querySelector('#ae-cmd');
  body.querySelectorAll('#ae-quick [data-c]').forEach((b) => { b.onclick = () => { form.command.value = b.dataset.c; form.command.focus(); }; });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button.btn-primary'); btn.disabled = true;
    try { await post('/erlc/command', { command: form.command.value }); toast(`Ejecutado: ${form.command.value}`, 'success', { iconName: 'terminal' }); form.command.value = ''; if (kind === 'command') loadLogs(); } catch (ex) { toast(ex.message, 'danger'); } finally { btn.disabled = false; }
  };
  const list = body.querySelector('#ae-list');
  const loadLogs = async () => {
    list.innerHTML = loading();
    const d = await api(`/erlc/logs/${kind}`);
    if (!d.ok) { list.innerHTML = String(errorBox(d)); return; }
    const rows = d.rows || [];
    if (!rows.length) { list.innerHTML = String(emptyState(LOGS.find((x) => x[0] === kind)[2], 'Sin registros', 'Todavía no hay nada aquí.')); return; }
    list.innerHTML = String(html`<div class="table-wrap"><table class="table"><thead><tr>${kind === 'bans' ? html`<th>Jugador</th><th>ID de Roblox</th>` : html`<th>Cuándo</th><th>Qué pasó</th>`}</tr></thead><tbody>
      ${rows.map((r) => kind === 'bans' ? html`<tr><td><b>${r.name}</b></td><td class="mono muted">${r.robloxId}</td></tr>` : html`<tr>
        <td class="muted" style="white-space:nowrap">${r.at ? dateTime(r.at) : '—'}</td>
        <td>${kind === 'join' ? html`<span class="pill ${r.join ? 'pill-ok' : ''}">${r.join ? 'Entra' : 'Sale'}</span> <b>${r.player}</b>`
          : kind === 'kill' ? html`<b>${r.killer}</b> <span class="muted">ha matado a</span> <b>${r.killed}</b>`
          : kind === 'command' ? html`<b>${r.player}</b> <code class="ae-code">${r.command}</code>`
          : html`<b>${r.caller}</b> <span class="muted">llama al staff</span>${r.moderator ? html` · <span class="pill pill-ok">Atendida por ${r.moderator}</span>` : html` · <span class="pill pill-warn">Sin atender</span>`}`}</td>
      </tr>`)}</tbody></table></div>`);
  };
  body.querySelectorAll('#ae-logs [data-k]').forEach((b) => { b.onclick = () => { kind = b.dataset.k; body.querySelectorAll('#ae-logs [data-k]').forEach((x) => x.classList.toggle('on', x === b)); loadLogs(); }; });
  await loadLogs();
  ctx.onEvent = null;
}
