// Panel de Administración (solo propietario y administradores invitados).
import { state, api, post, del } from '../api.js';
import { html, icon, money, dateTime, timeAgo, toast, emptyState, loading, modal, confirmDialog, debounce } from '../ui.js';
import { zoneBanner, tabs, factionIcon } from './common.js';
import { adminErlcView } from './erlc.js';
import { thread } from './support.js';

const banner = () => zoneBanner({
  color: '#f2b84b', iconName: 'crown', title: 'Panel de Administración',
  subtitle: 'Zona especial · Solo la ve la administración del servidor',
  end: html`<span class="pill pill-gold">${state.perms.mainOwner ? 'Propietario' : state.perms.owner ? 'Control total' : 'Moderador'}</span><div style="margin-top:6px">${state.me.name}</div>`,
});
const adminTabs = (active) => tabs([
  { key: 'admin', label: 'Jugadores', icon: 'users' },
  { key: 'admin/equipo', label: 'Moderadores', icon: 'key' },
  { key: 'admin/registro', label: 'Registro de actividad', icon: 'list' },
  { key: 'admin/licencias', label: 'Licencias de armas', icon: 'gun' },
  { key: 'admin/tickets', label: 'Tickets', icon: 'chat' },
  { key: 'admin/sanciones', label: 'Sanciones', icon: 'gavel' },
  { key: 'admin/vigilancia', label: 'Horas y suplantaciones', icon: 'clock' },
  ...(state.me.erlc || state.perms.admin ? [{ key: 'admin/erlc', label: 'Servidor ER:LC', icon: 'gamepad' }] : []),
  ...(state.perms.owner ? [{ key: 'admin/discord', label: 'Discord', icon: 'discord' }] : []),
], active);

// Con varios personajes (PJ), los permisos son de la cuenta: «yo» es mi cuenta, juegue con el PJ que juegue.
const myAcc = () => state.me.accountId || state.me.id;
const accOf = (u) => u.accountId || u.id;
const isMe = (u) => accOf(u) === myAcc();
const roleOf = (u) => (u.mainOwner ? ['Dueño', 'crown'] : u.isOwner ? ['Control total', 'crown'] : u.isAdmin ? ['Moderador', 'star'] : null);
/** ¿Puedo quitarle el acceso al panel? El propietario a cualquiera; un moderador, a quien añadió él. */
const canRemoveMod = (u) => u.isAdmin && !u.isOwner && !u.mainOwner && !isMe(u) && (state.perms.owner || u.adminById === myAcc());

// Eliminar cuentas: solo el propietario; a otro propietario, solo el principal; nunca el fijado en la configuración.
const canDelete = (u) => state.perms.owner && !isMe(u) && !u.fixedOwner && (!(u.isOwner || u.mainOwner) || state.perms.mainOwner);

// Echar o bloquear desde Moderadores: solo el propietario (y al de control total, solo el principal).
const canExpel = (u) => state.perms.owner && !isMe(u) && !u.mainOwner && (!u.isOwner || state.perms.mainOwner);

const MOD_TEXT = (name) => `${name} entrará en el Panel de Administración: podrá ver a todos los jugadores, cambiar empleos, meter a gente en la policía, echar de la tablet y añadir a otros moderadores.`;

const FILTERS = {
  all: ['Todos', () => true],
  online: ['En línea', (u) => u.online],
  police: ['Policía', (u) => u.job.zone === 'police'],
  emergency: ['Emergencias', (u) => u.job.zone === 'emergency'],
  tow: ['Grúa', (u) => u.job.zone === 'tow'],
  hospital: ['Hospital', (u) => u.job.zone === 'hospital'],
  civil: ['Civiles', (u) => !u.job.zone],
  admins: ['Moderadores', (u) => u.isAdmin || u.isOwner],
  chars: ['Con varios PJ', (u) => u.charSlots > 1 || u.charSlot > 1],
  wanted: ['Busca y captura', (u) => u.wanted],
  banned: ['Bloqueados', (u) => u.banned],
  noDni: ['Sin DNI', (u) => !u.registered],
};

export async function usersView(el, _p, ctx) {
  let users = [];
  let storage = null;
  let q = sessionStorage.getItem('crp_admin_q') || '';
  let filter = sessionStorage.getItem('crp_admin_f') || 'all';

  const load = async () => {
    [users, storage] = await Promise.all([api('/admin/users'), api('/admin/storage').catch(() => storage)]);
    draw();
  };
  const draw = () => {
    const term = q.trim().toLowerCase();
    const shown = users.filter(FILTERS[filter][1]).filter((u) => !term || [u.name, u.username, u.displayName, u.dni, u.roblox, u.id].join(' ').toLowerCase().includes(term));
    const count = (fn) => users.filter(fn).length;
    el.innerHTML = html`
      ${banner()}
      ${adminTabs('admin')}
      <div class="grid grid-4 mb">
        <div class="card stat" style="--c:#f2b84b"><div class="stat-ico">${icon('users')}</div><div class="stat-val">${users.length}</div><div class="stat-lbl">Jugadores · ${count((u) => u.registered)} con DNI</div></div>
        <div class="card stat" style="--c:#22c55e"><div class="stat-ico">${icon('user')}</div><div class="stat-val">${count((u) => u.online)}</div><div class="stat-lbl">En línea ahora</div></div>
        <div class="card stat" style="--c:#2f6bff"><div class="stat-ico">${icon('logo:cnp')}</div><div class="stat-val">${count((u) => u.job.zone === 'police')}</div><div class="stat-lbl">Agentes de policía</div></div>
        <div class="card stat" style="--c:#ef4444"><div class="stat-ico">${icon('logo:bombers')}</div><div class="stat-val">${count((u) => u.job.zone === 'emergency')}</div><div class="stat-lbl">Bomberos y sanitarios</div></div>
      </div>
      ${storage?.mode === 'turso' && state.perms.owner ? html`<div class="form-info form-ok mb">${icon('check')} Guardado en Turso: cada cambio se guarda al momento y sin límite de guardados.</div>` : ''}
      ${storage?.usage && state.perms.owner && storage.usage.writes >= storage.usage.maxWrites * 0.8 ? html`<div class="form-info mb">${icon('info')} Guardado en modo ahorro: ${storage.usage.writes} de ${storage.usage.maxWrites} guardados gratuitos este mes · casi en el límite: conecta Turso (gratis) para quitarlo.</div>` : ''}
      <div class="flex wrap mb">
        <div class="input-icon grow" style="min-width:240px">${icon('search')}<input class="input" id="uq" placeholder="Buscar jugador por nombre, Discord, DNI, Roblox o ID..." value="${q}"></div>
        <select class="input" id="uf" style="width:auto">${Object.entries(FILTERS).map(([k, [label]]) => html`<option value="${k}" ${k === filter ? 'selected' : ''}>${label}</option>`)}</select>
      </div>
      ${shown.length ? html`<div class="table-wrap"><table class="table"><thead><tr>
        <th>Jugador</th><th>DNI</th><th>Empleo</th><th class="num">Saldo</th><th>Estado</th><th>Último acceso</th><th></th>
      </tr></thead><tbody>${shown.map((u) => html`<tr>
        <td><div class="cell-user"><img src="${u.avatar}" alt="" referrerpolicy="no-referrer"><div><b>${u.name} <span class="online-dot ${u.online ? 'on' : ''}" title="${u.online ? 'En línea' : 'Desconectado'}"></span></b><span>@${u.username}</span></div></div></td>
        <td class="mono">${u.dni || html`<span class="dim">Sin DNI</span>`}</td>
        <td><span class="pill pill-c" style="--c:${u.job.color}">${u.job.rankName} · ${u.job.short}</span></td>
        <td class="num money">${money(u.money)}</td>
        <td><div class="flex wrap" style="gap:5px">
          ${roleOf(u) ? html`<span class="pill pill-gold">${icon(roleOf(u)[1])} ${roleOf(u)[0]}</span>` : ''}
          ${u.staff ? html`<span class="pill pill-c" style="--c:${u.staff.color}">${icon('star')} ${u.staff.name}</span>` : ''}
          ${u.charSlot > 1 ? html`<span class="pill pill-pj" title="Personaje de @${u.accountName}">${icon('users')} PJ ${u.charSlot}${u.charLocked ? ' · bloqueado' : ''}</span>`
            : u.charSlots > 1 ? html`<span class="pill pill-pj">${icon('users')} ${u.charSlots} PJ</span>` : ''}
          ${u.banned ? html`<span class="pill pill-danger">${icon('ban')} Bloqueado</span>` : ''}
          ${u.wanted ? html`<span class="pill pill-danger">${icon('target')} Busca</span>` : ''}
        </div></td>
        <td class="muted" style="white-space:nowrap">${u.lastLogin ? timeAgo(u.lastLogin) : '—'}</td>
        <td class="num"><button class="btn btn-sm" data-manage="${u.id}">${icon('wrench')} Gestionar</button></td>
      </tr>`)}</tbody></table></div>` : emptyState('users', 'Sin jugadores', 'Ningún jugador coincide con el filtro.')}`;

    const qi = el.querySelector('#uq');
    qi.oninput = debounce(() => {
      q = qi.value; sessionStorage.setItem('crp_admin_q', q); draw();
      const n = el.querySelector('#uq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length);
    }, 200);
    el.querySelector('#uf').onchange = (e) => { filter = e.target.value; sessionStorage.setItem('crp_admin_f', filter); draw(); };
    el.querySelectorAll('[data-manage]').forEach((b) => { b.onclick = () => manage(users.find((u) => u.id === b.dataset.manage), load, ctx, users); });
  };

  el.innerHTML = loading();
  await load();
  const t = setInterval(load, 30000);
  ctx.cleanup = () => clearInterval(t);
}

function manage(u, reload, ctx, all = []) {
  const F = state.config.factions;
  const isOwner = state.perms.owner;
  const mainOwner = state.perms.mainOwner;
  const self = isMe(u);
  const isChar = u.charSlot > 1;
  // El dueño principal no se toca; a los de control total solo los gestiona el dueño principal.
  const protectedUser = self || u.mainOwner || (u.isOwner && !mainOwner) || (u.isAdmin && !isOwner);
  // Cargo del servidor: a uno mismo siempre; al dueño principal y a quien tiene control total, solo el dueño principal.
  const canStaff = self || mainOwner || (!u.mainOwner && !u.isOwner);
  const rankOptions = (fk, sel) => F[fk].ranks.map((r, i) => html`<option value="${i}" ${i === sel ? 'selected' : ''}>${i + 1}. ${r.name} — ${r.salary > 0 ? money(r.salary) : 'sin sueldo'}</option>`);

  const m = modal({
    title: 'Gestionar jugador', iconName: 'wrench', color: '#f2b84b', wide: true, footer: false,
    body: html`
      <div class="flex" style="gap:16px;margin-bottom:18px">
        <img class="avatar avatar-lg" src="${u.avatar}" alt="" referrerpolicy="no-referrer">
        <div class="grow">
          <b style="font-size:18px">${u.name}</b>
          <div class="muted" style="font-size:13px">@${u.username} · ID ${u.id}${u.dni ? ` · DNI ${u.dni}` : ''}</div>
          <div class="flex wrap" style="gap:6px;margin-top:6px">
            ${isChar ? html`<span class="pill pill-pj">${icon('users')} PJ ${u.charSlot} de @${u.accountName}${u.charLocked ? ' · bloqueado' : ''}</span>` : ''}
            <span class="pill pill-c" style="--c:${u.job.color}">${u.job.rankName} · ${u.job.factionName}</span>
            <span class="pill">${money(u.money)}</span>
            ${u.online ? html`<span class="pill pill-ok">En línea</span>` : ''}
          </div>
        </div>
        ${u.registered && state.perms.police ? html`<button class="btn btn-sm" data-go="policia/persona/${u.id}" id="see-file">${icon('shield')} Ficha policial</button>` : ''}
      </div>

      <div class="card" style="padding:16px">
        <div class="card-head" style="margin-bottom:10px"><h2>${icon('briefcase')} Empleo · canal de servicio</h2><span class="card-sub">Policía, bomberos, sanitarios...</span></div>
        <div class="faction-pick">
          ${Object.entries(F).map(([k, f]) => html`<label><input type="radio" name="faction" value="${k}" ${k === u.job.faction ? 'checked' : ''}><span style="--c:${f.color}">${icon(factionIcon(k), 'i-sm')} ${f.name}</span></label>`)}
        </div>
        <div class="flex wrap mt">
          <select class="input grow" name="rank" style="min-width:220px">${rankOptions(u.job.faction, u.job.rank)}</select>
          <button type="button" class="btn btn-primary" id="save-job">${icon('check')} Guardar empleo</button>
        </div>
      </div>

      <div class="card" style="padding:16px">
        <div class="card-head" style="margin-bottom:10px"><h2>${icon('users')} Personajes (PJ)</h2><span class="card-sub">Para quien compra más PJ en el servidor · cada uno con su propio DNI</span></div>
        <p class="hint" style="margin:0 0 10px">La cuenta de <b>@${u.accountName || u.username}</b> puede tener <b>${u.charSlots || 1}</b> ${(u.charSlots || 1) === 1 ? 'personaje' : 'personajes'} y ya ha creado <b>${u.charCount || 1}</b>. Con 2 o más, le aparece «Mis personajes» abajo del todo en el menú para crear otro DNI y cambiar de PJ cuando quiera.</p>
        <div class="flex wrap">
          <div class="pj-slots" id="pj-slots">${[1, 2, 3, 4, 5].map((n) => html`<button type="button" class="btn ${n === (u.charSlots || 1) ? 'on' : ''}" data-slots="${n}">${n} PJ</button>`)}</div>
          <button type="button" class="btn btn-primary" id="save-slots">${icon('check')} Guardar personajes</button>
        </div>
        ${(u.charCount || 1) > 1 ? html`<p class="hint" style="margin:10px 0 0">Si le quitas PJ, los que sobran no se borran: se quedan bloqueados hasta que se los vuelvas a dar.</p>` : ''}
      </div>

      ${isOwner && canStaff && !isChar ? html`<div class="card" style="padding:16px">
        <div class="card-head" style="margin-bottom:10px"><h2>${icon('star')} Cargo en el servidor</h2><span class="card-sub">Sueldo extra que cobra con cada nómina, aparte de su empleo</span></div>
        <div class="faction-pick staff-pick">
          <label><input type="radio" name="staff" value="" ${!u.staff ? 'checked' : ''}><span style="--c:#94a3b8">Sin cargo</span></label>
          ${Object.entries(state.config.staffRoles).map(([k, r]) => html`<label><input type="radio" name="staff" value="${k}" ${u.staff?.key === k ? 'checked' : ''}><span style="--c:${r.color}">${icon('star', 'i-sm')} ${r.name} · ${money(r.salary)}</span></label>`)}
        </div>
        <div class="flex wrap mt"><button type="button" class="btn btn-primary" id="save-staff">${icon('check')} Guardar cargo</button></div>
      </div>` : ''}

      <div class="card" style="padding:16px">
        <div class="card-head" style="margin-bottom:10px"><h2>${icon('euro')} Dinero</h2><span class="card-sub">Tiene ${money(u.money)} · número negativo para quitar</span></div>
        <div class="flex wrap" style="gap:6px;margin-bottom:10px">${[1000, 5000, 10000, 50000, 100000].map((n) => html`<button type="button" class="btn btn-sm" data-amount="${n}">+${money(n)}</button>`)}</div>
        <div class="flex wrap">
          <input class="input" name="amount" type="number" placeholder="Ej: 5000 o -500" style="width:170px">
          <input class="input grow" name="mreason" maxlength="80" placeholder="Motivo (ej: premio evento)" style="min-width:180px">
          <button type="button" class="btn btn-primary" id="save-money">${icon('coins')} Aplicar</button>
        </div>
        <p class="hint" style="margin:10px 0 0">Queda apuntado en el registro de actividad quién lo hizo y por qué.</p>
      </div>

      ${u.registered ? html`<div class="card" style="padding:16px">
        <div class="card-head" style="margin-bottom:10px"><h2>${icon('gavel')} Sanciones del staff</h2><span class="card-sub" id="sanc-sum">Cargando...</span></div>
        <div id="sanc-list"></div>
        ${!self && !u.mainOwner ? html`<div class="flex wrap mt"><button type="button" class="btn btn-danger" id="sanc-add">${icon('gavel')} Sancionar</button></div>` : ''}
      </div>` : ''}

      ${isOwner && !self && !isChar && (u.charCount || 1) <= 1 && (!u.mainOwner || mainOwner) ? html`<div class="card" style="padding:16px">
        <div class="card-head" style="margin-bottom:10px"><h2>${icon('refresh')} Recuperar cuenta</h2><span class="card-sub">Si entró con otra cuenta de Discord: pasa todo lo de esta cuenta a la nueva</span></div>
        <p class="hint" style="margin:0 0 10px">Se pasan el DNI, el dinero, el empleo, los vehículos, las licencias, las multas y los permisos. Esta cuenta (${u.name}, @${u.username}) se borra después.</p>
        <div class="flex wrap">
          <select class="input grow" name="mergeInto" style="min-width:220px"><option value="">Elige la cuenta nueva…</option>${all.filter((x) => x.id !== u.id && !(x.charSlot > 1)).map((x) => html`<option value="${x.id}">${x.name} · @${x.username}${x.registered ? '' : ' · sin DNI'}</option>`)}</select>
          <button type="button" class="btn btn-primary" id="merge">${icon('refresh')} Pasar a esa cuenta</button>
        </div>
      </div>` : ''}

      <div class="card" style="padding:16px">
        <div class="card-head" style="margin-bottom:10px"><h2>${icon('key')} Accesos y moderación</h2></div>
        ${isOwner && !self && !u.mainOwner ? html`<div class="owner-grant ${u.isOwner ? 'on' : ''}">
          <div class="og-ico">${icon('crown')}</div>
          <div class="grow"><b>Canal del propietario · control total</b><span>${u.isOwner ? `${u.name} tiene el control total: puede hacer lo mismo que tú en la tablet.` : 'Dale acceso al canal del propietario: podrá hacer de todo (gestionar jugadores, empleos, administradores...) y también ver y conectar Discord.'}</span></div>
          ${u.isOwner
            ? (mainOwner ? html`<button type="button" class="btn btn-warn" id="toggle-owner" data-v="0">${icon('x')} Quitar control total</button>` : html`<span class="pill pill-gold">Control total</span>`)
            : html`<button type="button" class="btn btn-gold" id="toggle-owner" data-v="1">${icon('crown')} Dar control total</button>`}
        </div>` : ''}
        <div class="btn-row">
          ${!self && !u.isOwner && !u.mainOwner ? (u.isAdmin
            ? (canRemoveMod(u) ? html`<button type="button" class="btn btn-warn" id="toggle-admin" data-v="0">${icon('crown')} Quitar de moderador</button>` : '')
            : (!u.banned ? html`<button type="button" class="btn btn-gold" id="toggle-admin" data-v="1">${icon('crown')} Hacer moderador (acceso al panel)</button>` : '')) : ''}
          ${!protectedUser ? html`
            <button type="button" class="btn" id="kick">${icon('door')} Echar de la tablet</button>
            ${u.banned
              ? html`<button type="button" class="btn btn-ok" id="ban" data-v="0">${icon('check')} Desbloquear</button>`
              : html`<button type="button" class="btn btn-danger" id="ban" data-v="1">${icon('ban')} Bloquear acceso</button>`}
            ${u.registered ? html`<button type="button" class="btn btn-danger" id="reset">${icon('id')} Anular DNI</button>` : ''}` : html`<span class="muted" style="font-size:13px">${self ? 'Es tu propia cuenta.' : u.mainOwner ? 'Es el propietario principal de la tablet.' : u.isOwner ? 'Solo el propietario principal puede moderar a quien tiene el control total.' : 'Solo el propietario puede moderar a otros administradores.'}</span>`}
        </div>
        <p class="hint" style="margin:10px 0 0">«Echar» cierra su sesión al momento. «Bloquear» además le impide volver a entrar hasta que lo desbloquees.</p>
        ${canDelete(u) ? html`<div class="danger-zone">
          <div class="grow"><b>${icon('trash', 'i-sm')} ${isChar ? `Eliminar este PJ` : 'Eliminar cuenta'}</b><span>${isChar ? `Se borra para siempre solo este personaje (PJ ${u.charSlot}): su DNI, dinero, vehículos y licencias. La cuenta y sus otros PJ siguen.` : `Para cuentas repetidas o antiguas. Se borra para siempre: DNI, dinero, vehículos, licencias y antecedentes${(u.charCount || 1) > 1 ? `, y también sus otros ${u.charCount - 1} PJ` : ''}. Si es tu cuenta vieja y quieres conservar sus cosas, usa «Recuperar cuenta».`}</span></div>
          <button type="button" class="btn btn-solid-danger" id="delete-user">${icon('trash')} ${isChar ? 'Eliminar PJ' : 'Eliminar cuenta'}</button>
        </div>` : ''}
      </div>`,
    onOpen: (form, close) => {
      const after = async (msg) => { toast(msg, 'success'); close(); await reload(); };
      const loadSanc = async () => {
        const box = form.querySelector('#sanc-list'); if (!box) return;
        try {
          const d = await api(`/admin/staff/sanctions/user/${encodeURIComponent(u.id)}`);
          form.querySelector('#sanc-sum').textContent = d.summary.active ? `${d.summary.warns} warn · ${d.summary.avisos} aviso${d.summary.graves ? ` · ${d.summary.graves} grave` : ''} activos` : 'Sin sanciones activas';
          box.innerHTML = String(d.sanctions.length ? sanctionList(d.sanctions.slice(0, 6), { who: false }) : html`<p class="hint" style="margin:0">Nunca ha sido sancionado.</p>`);
          bindRevoke(box, loadSanc);
        } catch (e) { box.textContent = e.message; }
      };
      loadSanc();
      form.querySelector('#sanc-add')?.addEventListener('click', () => sanctionModal(u, loadSanc));
      form.querySelectorAll('input[name=faction]').forEach((r) => {
        r.onchange = () => { form.rank.innerHTML = rankOptions(r.value, 0).map(String).join(''); };
      });
      let slots = u.charSlots || 1;
      form.querySelectorAll('[data-slots]').forEach((b) => {
        b.onclick = () => {
          slots = Number(b.dataset.slots);
          form.querySelectorAll('[data-slots]').forEach((x) => x.classList.toggle('on', x === b));
        };
      });
      form.querySelector('#save-slots').onclick = async () => {
        const before = u.charSlots || 1;
        if (slots === before) return toast(`Ya tiene ${slots} ${slots === 1 ? 'personaje' : 'personajes'}.`, 'info');
        if (slots < before && slots < (u.charCount || 1) && !await confirmDialog({
          title: 'Quitar personajes',
          message: `La cuenta tiene ${u.charCount} PJ creados. Con ${slots} ${slots === 1 ? 'PJ' : 'PJ'}, los que sobran se quedan bloqueados (no se borran) hasta que se los vuelvas a dar.`,
          confirmText: 'Quitar PJ', danger: true, iconName: 'users',
        })) return;
        try {
          await post(`/admin/users/${encodeURIComponent(u.id)}/slots`, { slots });
          await after(`@${u.accountName || u.username} ahora puede tener ${slots} ${slots === 1 ? 'personaje' : 'personajes'}`);
        } catch (e) { toast(e.message, 'danger'); }
      };
      form.querySelector('#see-file')?.addEventListener('click', () => { close(); ctx.go(`policia/persona/${u.id}`); });
      form.querySelector('#save-staff')?.addEventListener('click', async () => {
        try {
          const role = form.querySelector('input[name=staff]:checked')?.value || '';
          const r = await post(`/admin/users/${encodeURIComponent(u.id)}/staff`, { role });
          if (self) state.me.staff = r.staff;
          await after(r.staff ? `${u.name} ahora es ${r.staff.name}: +${money(r.staff.salary)} por nómina` : `${u.name} ya no tiene cargo en el servidor`);
        } catch (e) { toast(e.message, 'danger'); }
      });
      form.querySelector('#save-job').onclick = async () => {
        try {
          const faction = form.querySelector('input[name=faction]:checked').value;
          const r = await post(`/admin/users/${encodeURIComponent(u.id)}/job`, { faction, rank: Number(form.rank.value) });
          await after(`${u.name} ahora es ${r.job.rankName} · ${r.job.factionName}`);
        } catch (e) { toast(e.message, 'danger'); }
      };
      form.querySelectorAll('[data-amount]').forEach((b) => { b.onclick = () => { form.amount.value = b.dataset.amount; form.amount.focus(); }; });
      form.querySelector('#save-money')?.addEventListener('click', async () => {
        try {
          const amount = Number(form.amount.value);
          if (!amount) throw new Error('Pon un importe distinto de 0.');
          await post(`/admin/users/${encodeURIComponent(u.id)}/money`, { amount, reason: form.mreason.value || undefined });
          await after(`${amount > 0 ? 'Ingresados' : 'Retirados'} ${money(Math.abs(amount))} a ${u.name}`);
        } catch (e) { toast(e.message, 'danger'); }
      });
      form.querySelector('#toggle-admin')?.addEventListener('click', async (e) => {
        const v = e.currentTarget.dataset.v === '1';
        if (!await confirmDialog({ title: v ? 'Hacer moderador' : 'Quitar de moderador', message: v ? MOD_TEXT(u.name) : `${u.name} dejará de ver el Panel de Administración.`, confirmText: v ? 'Hacer moderador' : 'Quitar acceso', iconName: 'crown' })) return;
        try { await post(`/admin/users/${encodeURIComponent(u.id)}/admin`, { isAdmin: v }); await after(v ? `${u.name} ya es moderador` : `${u.name} ya no es moderador`); } catch (ex) { toast(ex.message, 'danger'); }
      });
      form.querySelector('#merge')?.addEventListener('click', async () => {
        const into = form.mergeInto.value;
        const dest = all.find((x) => x.id === into);
        if (!dest) return toast('Elige la cuenta nueva.', 'warning');
        if (!await confirmDialog({
          title: 'Recuperar cuenta',
          message: `Todo lo de ${u.name} (@${u.username}) pasará a ${dest.name} (@${dest.username}): DNI, dinero, empleo, vehículos, licencias, multas y permisos.${u.registered && dest.registered ? ' El DNI que tenga ahora la cuenta nueva se sustituye por el de la antigua.' : ''} La cuenta @${u.username} se borra.`,
          confirmText: 'Recuperar', iconName: 'refresh',
        })) return;
        try { await post(`/admin/users/${encodeURIComponent(u.id)}/merge`, { into }); await after(`Cuenta recuperada: todo está ahora en @${dest.username}`); } catch (ex) { toast(ex.message, 'danger'); }
      });
      form.querySelector('#toggle-owner')?.addEventListener('click', async (e) => {
        const v = e.currentTarget.dataset.v === '1';
        if (!await confirmDialog({
          title: v ? 'Dar control total' : 'Quitar control total',
          message: v ? `${u.name} entrará en el canal del propietario y podrá hacer casi de todo en la tablet: gestionar jugadores, cambiar empleos, invitar administradores, echar a gente y conectar Discord. Solo tú podrás quitárselo.` : `${u.name} dejará de tener el control total (seguirá como administrador).`,
          confirmText: v ? 'Dar control total' : 'Quitar control total', danger: !v, iconName: 'crown',
        })) return;
        try { await post(`/admin/users/${encodeURIComponent(u.id)}/owner`, { isOwner: v }); await after(v ? `${u.name} ya tiene el control total` : `${u.name} ya no tiene el control total`); } catch (ex) { toast(ex.message, 'danger'); }
      });
      form.querySelector('#kick')?.addEventListener('click', async () => {
        if (!await confirmDialog({ title: 'Echar de la tablet', message: `Se cerrará la sesión de ${u.name} en todos sus dispositivos.`, confirmText: 'Echar', danger: true, iconName: 'door' })) return;
        try { await post(`/admin/users/${encodeURIComponent(u.id)}/kick`); await after(`${u.name} ha sido expulsado de la tablet`); } catch (e) { toast(e.message, 'danger'); }
      });
      form.querySelector('#ban')?.addEventListener('click', async (e) => {
        const v = e.currentTarget.dataset.v === '1';
        if (v && !await confirmDialog({ title: 'Bloquear acceso', message: `${u.name} no podrá volver a entrar en la tablet hasta que lo desbloquees.`, confirmText: 'Bloquear', danger: true, iconName: 'ban' })) return;
        try { await post(`/admin/users/${encodeURIComponent(u.id)}/ban`, { banned: v }); await after(v ? `${u.name} bloqueado` : `${u.name} desbloqueado`); } catch (ex) { toast(ex.message, 'danger'); }
      });
      form.querySelector('#delete-user')?.addEventListener('click', async () => {
        if (!await confirmDialog({ title: isChar ? 'Eliminar PJ' : 'Eliminar cuenta', message: isChar ? `Se borrará el personaje ${u.name} (PJ ${u.charSlot} de @${u.accountName})${u.dni ? ` con el DNI ${u.dni}` : ''}, su dinero, vehículos y licencias. No se puede deshacer.` : `Se borrará la cuenta de ${u.name} (@${u.username})${u.dni ? ` con el DNI ${u.dni}` : ''}${(u.charCount || 1) > 1 ? ` y sus otros ${u.charCount - 1} PJ` : ''}, su dinero, vehículos, licencias y antecedentes. No se puede deshacer.`, confirmText: 'Eliminar para siempre', danger: true, iconName: 'trash' })) return;
        try { await post(`/admin/users/${encodeURIComponent(u.id)}/delete`); await after(isChar ? `PJ ${u.charSlot} de @${u.accountName} eliminado` : `Cuenta de ${u.name} eliminada`); } catch (e) { toast(e.message, 'danger'); }
      });
      form.querySelector('#reset')?.addEventListener('click', async () => {
        if (!await confirmDialog({ title: 'Anular DNI', message: `${u.name} tendrá que volver a sacarse el DNI. Su historial policial, dinero y empleo se mantienen.`, confirmText: 'Anular DNI', danger: true, iconName: 'id' })) return;
        try { await post(`/admin/users/${encodeURIComponent(u.id)}/reset-dni`); await after(`DNI de ${u.name} anulado`); } catch (e) { toast(e.message, 'danger'); }
      });
    },
  });
  return m;
}

/* =========================================================
   Registro de actividad
   ========================================================= */
const ACTIONS = {
  login: ['Inicio de sesión', '#64748b'], dni_expedido: ['DNI expedido', '#7c9bff'], dni_completado: ['DNI completado', '#7c9bff'], dni_anulado: ['DNI anulado', '#ef4444'],
  multa: ['Multa', '#f59e0b'], multa_pagada: ['Multa pagada', '#22c55e'], multa_anulada: ['Multa anulada', '#94a3b8'], multa_borrado: ['Multa borrada', '#94a3b8'],
  arresto: ['Arresto', '#ef4444'], arresto_borrado: ['Arresto borrado', '#94a3b8'], incautacion: ['Incautación', '#a855f7'], incautacion_borrado: ['Incautación borrada', '#94a3b8'],
  busca_y_captura: ['Busca y captura', '#ef4444'], fin_busca_y_captura: ['Fin busca y captura', '#22c55e'], orden_busca_captura: ['Orden de busca', '#ef4444'], retirar_busca_captura: ['Orden retirada', '#22c55e'],
  puntos_quitados: ['Puntos quitados', '#2f6bff'], carnet_retirado: ['Carnet retirado', '#ef4444'], carnet_recuperado: ['Carnet recuperado', '#22c55e'], alcoholemia: ['Alcoholemia', '#14b8a6'], denuncia: ['Denuncia', '#2f6bff'], denuncia_estado: ['Estado de denuncia', '#3b82f6'],
  vehiculo_buscado: ['Vehículo buscado', '#2f6bff'], vehiculo_localizado: ['Vehículo localizado', '#22c55e'],
  aviso_112: ['Aviso 112', '#ef4444'], aviso_en_curso: ['Aviso atendido', '#f59e0b'], aviso_cerrada: ['Aviso cerrado', '#22c55e'], aviso_pendiente: ['Aviso reabierto', '#f59e0b'],
  bizum: ['Bizum', '#22c55e'], cambio_empleo: ['Cambio de empleo', '#a855f7'], ajuste_dinero: ['Ajuste de dinero', '#f2b84b'],
  expulsado: ['Expulsado', '#ef4444'], bloqueado: ['Bloqueado', '#ef4444'], desbloqueado: ['Desbloqueado', '#22c55e'],
  acceso_admin: ['Nuevo moderador', '#f2b84b'], quitar_admin: ['Moderador retirado', '#f2b84b'], cuenta_recuperada: ['Cuenta recuperada', '#22c55e'], cuenta_borrada: ['Cuenta eliminada', '#ef4444'],
  pj_slots: ['Personajes (PJ)', '#e879f9'], pj_creado: ['PJ creado', '#e879f9'], pj_cambio: ['Cambio de PJ', '#c084fc'], pj_borrado: ['PJ eliminado', '#ef4444'],
  discord_conectado: ['Discord conectado', '#5865f2'], discord_desconectado: ['Discord desconectado', '#94a3b8'],
  cargo_staff: ['Cargo del servidor', '#38bdf8'], acceso_propietario: ['Control total', '#f2b84b'], quitar_propietario: ['Control total retirado', '#f2b84b'], propietario: ['Propietario', '#f2b84b'],
  vehiculo_matriculado: ['Matriculación', '#38bdf8'], vehiculo_baja: ['Baja de vehículo', '#94a3b8'],
  licencia_armas: ['Licencia de armas', '#0ea5e9'], licencia_retirada: ['Licencia retirada', '#ef4444'],
};

/* =========================================================
   Moderadores: quién entra en el panel y añadir a más gente
   ========================================================= */
export async function teamView(el, _p, ctx) {
  el.innerHTML = loading();
  let users = await api('/admin/users');
  let q = '';
  const draw = () => {
    const team = users.filter((u) => !(u.charSlot > 1) && (u.isAdmin || u.isOwner || u.mainOwner))
      .sort((a, b) => (b.mainOwner - a.mainOwner) || (b.isOwner - a.isOwner) || a.name.localeCompare(b.name));
    const term = q.trim().toLowerCase();
    const found = term.length < 2 ? [] : users
      .filter((u) => !(u.charSlot > 1) && !u.isAdmin && !u.isOwner && !u.mainOwner && !u.banned)
      .filter((u) => [u.name, u.username, u.displayName, u.dni, u.roblox, u.id].join(' ').toLowerCase().includes(term))
      .slice(0, 8);
    el.innerHTML = html`
      ${banner()}
      ${adminTabs('admin/equipo')}
      <div class="grid team-grid">
        <div class="card" style="--c:#f2b84b">
          <div class="card-head"><h2>${icon('plus')} Añadir moderador</h2><span class="card-sub">Entrará en este panel la próxima vez que abra la tablet</span></div>
          <div class="input-icon mb">${icon('search')}<input class="input" id="tq" placeholder="Busca por nombre, Discord, DNI o Roblox..." value="${q}" autocomplete="off"></div>
          <div class="list" id="found">${term.length < 2
            ? html`<p class="hint" style="margin:4px 0">Escribe al menos 2 letras del nombre del jugador. Tiene que haber entrado antes en la tablet.</p>`
            : found.length ? found.map((u) => html`<div class="person-row">
                <img class="avatar" src="${u.avatar}" alt="" referrerpolicy="no-referrer">
                <div class="grow"><b>${u.name}</b><span>@${u.username} · ${u.job.rankName} · ${u.job.factionName}</span></div>
                <button class="btn btn-sm btn-gold" data-add="${u.id}">${icon('plus')} Añadir</button>
              </div>`) : emptyState('search', 'Nadie con ese nombre', 'Puede que aún no haya entrado en la tablet, o que ya sea moderador.')}</div>
          <p class="hint" style="margin:12px 0 0">Los moderadores pueden gestionar jugadores, cambiar empleos, echar de la tablet y añadir a otros moderadores. Un moderador solo puede quitar a quien haya añadido él; el propietario puede quitar a cualquiera.</p>
        </div>
        <div class="card">
          <div class="card-head"><h2>${icon('key')} Equipo del panel</h2><span class="card-sub">${team.length} con acceso</span></div>
          <div class="list">${team.map((u) => html`<div class="person-row">
            <img class="avatar" src="${u.avatar}" alt="" referrerpolicy="no-referrer">
            <div class="grow"><b>${u.name}${isMe(u) ? ' (tú)' : ''}</b><span>@${u.username}${u.adminBy && !u.isOwner ? ` · lo añadió ${u.adminBy}` : ''}</span></div>
            <span class="pill pill-gold">${icon(roleOf(u)[1])} ${roleOf(u)[0]}</span>
            ${canRemoveMod(u) || canExpel(u) ? html`<div class="team-actions">
              ${canRemoveMod(u) ? html`<button class="btn btn-sm" data-remove="${u.id}" title="Deja de ver el panel, pero sigue jugando">${icon('x', 'i-sm')} Quitar</button>` : ''}
              ${canExpel(u) ? html`<button class="btn btn-sm" data-kick="${u.id}" title="Le cierra la sesión: puede volver a entrar">${icon('door', 'i-sm')} Echar</button>
                <button class="btn btn-sm btn-danger" data-ban="${u.id}" title="No puede volver a entrar y pierde el panel">${icon('ban', 'i-sm')} Bloquear</button>` : ''}
            </div>` : ''}
          </div>`)}</div>
          ${state.perms.owner ? html`<p class="hint" style="margin:12px 0 0"><b>Quitar</b>: deja de ver el panel pero sigue jugando. <b>Echar</b>: le cierra la tablet, puede volver a entrar. <b>Bloquear</b>: no puede volver a entrar y pierde el panel (se puede desbloquear en Jugadores).</p>` : ''}
        </div>
      </div>`;
    const input = el.querySelector('#tq');
    input.oninput = debounce(() => { q = input.value; draw(); const i = el.querySelector('#tq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 200);
    el.querySelectorAll('[data-add]').forEach((b) => {
      b.onclick = async () => {
        const u = users.find((x) => x.id === b.dataset.add);
        if (!await confirmDialog({ title: 'Hacer moderador', message: MOD_TEXT(u.name), confirmText: 'Hacer moderador', iconName: 'crown' })) return;
        b.disabled = true;
        try {
          await post(`/admin/users/${encodeURIComponent(u.id)}/admin`, { isAdmin: true });
          toast(`${u.name} ya es moderador.`, 'success');
          users = await api('/admin/users'); q = ''; draw();
        } catch (ex) { toast(ex.message, 'danger'); b.disabled = false; }
      };
    });
    el.querySelectorAll('[data-kick]').forEach((b) => {
      b.onclick = async () => {
        const u = users.find((x) => x.id === b.dataset.kick);
        if (!await confirmDialog({ title: 'Echar de la tablet', message: `Se le cerrará la tablet a ${u.name}. Podrá volver a entrar y sigue siendo moderador.`, confirmText: 'Echar', danger: true, iconName: 'door' })) return;
        try {
          await post(`/admin/users/${encodeURIComponent(u.id)}/kick`);
          toast(`${u.name} ha sido echado de la tablet.`, 'success');
        } catch (ex) { toast(ex.message, 'danger'); }
      };
    });
    el.querySelectorAll('[data-ban]').forEach((b) => {
      b.onclick = async () => {
        const u = users.find((x) => x.id === b.dataset.ban);
        if (!await confirmDialog({ title: 'Bloquear y expulsar', message: `${u.name} saldrá de la tablet, perderá el acceso al panel y no podrá volver a entrar hasta que lo desbloquees en Jugadores.`, confirmText: 'Bloquear', danger: true, iconName: 'ban' })) return;
        try {
          await post(`/admin/users/${encodeURIComponent(u.id)}/ban`, { banned: true });
          toast(`${u.name} está bloqueado y fuera del panel.`, 'success');
          users = await api('/admin/users'); draw();
        } catch (ex) { toast(ex.message, 'danger'); }
      };
    });
    el.querySelectorAll('[data-remove]').forEach((b) => {
      b.onclick = async () => {
        const u = users.find((x) => x.id === b.dataset.remove);
        if (!await confirmDialog({ title: 'Quitar de moderador', message: `${u.name} dejará de ver el Panel de Administración.`, confirmText: 'Quitar acceso', danger: true, iconName: 'crown' })) return;
        try {
          await post(`/admin/users/${encodeURIComponent(u.id)}/admin`, { isAdmin: false });
          toast(`${u.name} ya no es moderador.`, 'success');
          users = await api('/admin/users'); draw();
        } catch (ex) { toast(ex.message, 'danger'); }
      };
    });
  };
  draw();
}

export async function logsView(el, _p, ctx) {
  let logs = [];
  let q = '';
  const draw = () => {
    const term = q.toLowerCase();
    const shown = logs.filter((l) => !term || [l.actor_label, l.target_label, l.details, ACTIONS[l.action]?.[0] || l.action].join(' ').toLowerCase().includes(term));
    el.innerHTML = html`
      ${banner()}
      ${adminTabs('admin/registro')}
      <div class="flex mb"><div class="input-icon grow">${icon('search')}<input class="input" id="lq" placeholder="Filtrar por jugador, acción o detalle..." value="${q}"></div><button class="btn" id="lr">${icon('refresh')} Actualizar</button></div>
      ${shown.length ? html`<div class="table-wrap logs"><table class="table"><thead><tr><th>Fecha</th><th>Acción</th><th>Quién</th><th>A quién</th><th>Detalles</th></tr></thead><tbody>
        ${shown.map((l) => { const [label, c] = ACTIONS[l.action] || [l.action, '#94a3b8']; return html`<tr>
          <td class="muted" style="white-space:nowrap">${dateTime(l.created_at)}</td>
          <td><span class="pill pill-c log-action" style="--c:${c}">${label}</span></td>
          <td>${l.actor_label || 'Sistema'}</td>
          <td class="muted">${l.target_label || '—'}</td>
          <td class="desc">${l.details || ''}</td>
        </tr>`; })}
      </tbody></table></div>` : emptyState('list', 'Sin actividad', '')}`;
    const li = el.querySelector('#lq');
    li.oninput = debounce(() => { q = li.value; draw(); const n = el.querySelector('#lq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 200);
    el.querySelector('#lr').onclick = load;
  };
  const load = async () => { logs = await api('/admin/logs?limit=300'); draw(); };
  el.innerHTML = loading();
  await load();
  ctx.onEvent = () => {};
}

/* =========================================================
   Discord: los DNI nuevos se publican en un canal del servidor (solo el propietario)
   ========================================================= */
export async function discordView(el, _p, ctx) {
  el.innerHTML = loading();
  let st = await api('/admin/discord');
  const editing = { dni: false, pj: false, armas: false };
  const naming = { dni: false, pj: false, armas: false };
  // Cada tipo de aviso va a su canal: 'dni' (DNI nuevos), 'pj' (personajes dados por la moderación;
  // si no tiene canal propio, sale en el de los DNI) y 'armas' (solicitudes de licencia con botones).
  const KINDS = {
    dni: { title: 'Avisos de DNI', icon: 'discord', color: '#5865f2', ph: '#dni',
      text: 'Cada vez que alguien se saque el DNI en la tablet (también el de un PJ nuevo), saldrá su ficha: nombre, DNI, nacimiento, su Roblox con foto y su Discord.' },
    pj: { title: 'Avisos de personajes (PJ)', icon: 'users', color: '#e879f9', ph: '#personajes',
      text: 'Cuando la moderación da (o quita) personajes a alguien, saldrá quién, cuántos PJ tiene ahora y qué moderador lo hizo. Si no le pones canal, sale en el de los DNI.' },
    armas: { title: 'Licencias de armas', icon: 'gun', color: '#0ea5e9', ph: '#licencias-armas',
      text: 'Cada solicitud de licencia de armas sale con la ficha del ciudadano, el arma, por qué la quiere y botones Aceptar / Rechazar para el staff. Al decidirse, el mensaje cambia de color y se le avisa en la tablet.' },
  };
  const info = (kind) => (kind === 'dni'
    ? { connected: st.connected, webhook: st.webhook, env: st.source === 'env', own: true, name: st.name }
    : kind === 'pj' ? { connected: st.pj.connected, webhook: st.pj.webhook, env: false, own: st.pj.own, name: st.pj.name }
      : { connected: st.armas.connected, webhook: st.armas.webhook, env: false, own: st.armas.connected, name: st.armas.name });
  const formHtml = (kind, canCancel) => html`
    <form class="form" data-form="${kind}">
      <label class="field"><span>Nombre del canal (para saber a dónde va)</span>
        <input class="input" name="name" maxlength="60" autocomplete="off" placeholder="${KINDS[kind].ph}" value="${info(kind).name || ''}"></label>
      <label class="field"><span>Enlace del webhook del canal</span>
        <input class="input" name="webhook" type="password" autocomplete="off" spellcheck="false" placeholder="https://discord.com/api/webhooks/..." required></label>
      <div class="btn-row" style="margin:0">
        <button type="submit" class="btn btn-primary">${icon('discord')} Conectar</button>
        ${canCancel ? html`<button type="button" class="btn btn-ghost" data-cancel="${kind}">Cancelar</button>` : ''}
      </div>
    </form>`;
  const nameRow = (kind) => {
    const i = info(kind);
    if (naming[kind]) return html`<form class="dc-name" data-name="${kind}">
      <input class="input" name="name" maxlength="60" autocomplete="off" placeholder="${KINDS[kind].ph}" value="${i.name || ''}">
      <button type="submit" class="btn btn-sm btn-primary">${icon('check', 'i-sm')} Guardar</button>
      <button type="button" class="btn btn-sm btn-ghost" data-name-cancel="${kind}">Cancelar</button></form>`;
    return html`<div class="dc-name"><span class="dc-chan">${icon('discord', 'i-sm')} ${i.name || 'Canal sin nombre'}</span>
      <button class="btn btn-sm btn-ghost" data-rename="${kind}">${icon('edit', 'i-sm')} Cambiar nombre</button></div>`;
  };
  const card = (kind) => {
    const k = KINDS[kind], i = info(kind);
    const shared = kind === 'pj' && !i.own && i.connected;
    const pill = i.own && i.connected ? ['pill-ok', 'Conectado'] : shared ? ['pill-pj', 'Mismo canal que los DNI'] : ['', 'Sin conectar'];
    return html`<div class="card" style="--c:${k.color}">
      <div class="card-head"><h2>${icon(k.icon)} ${k.title}</h2><span class="pill ${pill[0]}">${pill[1]}</span></div>
      <p class="muted" style="margin-top:0">${k.text}</p>
      ${i.own && i.connected && !editing[kind] ? html`
        ${nameRow(kind)}
        <div class="form-info">${icon('check')} Publicando en el webhook <code style="word-break:break-all">${i.webhook}</code>${i.env ? ' (puesto en Vercel)' : ''}</div>
        <div class="btn-row mt">
          <button class="btn btn-primary" data-test="${kind}">${icon('send')} Enviar prueba</button>
          ${!i.env ? html`<button class="btn" data-change="${kind}">${icon('refresh')} Cambiar canal</button><button class="btn btn-danger" data-off="${kind}">${icon('x')} ${kind === 'pj' ? 'Usar el canal de los DNI' : 'Desconectar'}</button>` : ''}
        </div>`
        : shared && !editing[kind] ? html`
        <div class="btn-row">
          <button class="btn btn-primary" data-test="pj">${icon('send')} Enviar prueba</button>
          <button class="btn" data-change="pj">${icon('plus')} Usar otro canal para los PJ</button>
        </div>` : formHtml(kind, i.connected || editing[kind])}
    </div>`;
  };
  const draw = () => {
    el.innerHTML = html`
      ${banner()}
      ${adminTabs('admin/discord')}
      <div class="grid grid-2">
        <div class="grid">${card('armas')}${card('dni')}${card('pj')}<div id="roles-card"></div></div>
        <div class="card">
          <div class="card-head"><h2>${icon('info')} Cómo sacar el enlace del webhook</h2></div>
          <ol class="steps">
            <li>En Discord, pasa el ratón por el canal donde quieres los avisos (por ejemplo <b>#licencias-armas</b>, <b>#dni</b> o <b>#personajes</b>) y pulsa la ruedita <b>Editar canal</b>.</li>
            <li>Entra en <b>Integraciones</b> → <b>Webhooks</b> → <b>Nuevo webhook</b>.</li>
            <li>Ponle de nombre y foto los de tu bot (así parece que lo publica él) y pulsa <b>Copiar URL del webhook</b>.</li>
            <li>Aquí, escribe el <b>nombre del canal</b> (el que quieras, para saber a dónde va cada aviso), pega el enlace y pulsa <b>Conectar</b>. Saldrá un mensaje de prueba en el canal.</li>
          </ol>
          <p class="hint" style="margin:0">El enlace es como una contraseña del canal: no lo compartas. Aquí solo lo ves tú, y se muestra tapado. Los botones Aceptar / Rechazar de las licencias abren la tablet: el staff confirma con su cuenta.</p>
        </div>
      </div>`;
    bind();
    rolesCard(el.querySelector('#roles-card')).catch((e) => { el.querySelector('#roles-card').textContent = e.message; });
  };
  const bind = () => {
    el.querySelectorAll('[data-form]').forEach((form) => {
      const kind = form.dataset.form;
      form.onsubmit = async (e) => {
        e.preventDefault();
        const b = form.querySelector('[type=submit]'); b.disabled = true;
        try {
          st = await post('/admin/discord', { webhook: form.webhook.value, name: form.name.value, kind });
          editing[kind] = false;
          toast('Discord conectado: mira el canal, ha salido un mensaje.', 'success'); draw();
        } catch (ex) { toast(ex.message, 'danger'); b.disabled = false; }
      };
    });
    el.querySelectorAll('form[data-name]').forEach((form) => {
      const kind = form.dataset.name;
      form.onsubmit = async (e) => {
        e.preventDefault();
        try { st = await post('/admin/discord', { name: form.name.value, kind }); naming[kind] = false; toast('Nombre del canal guardado.', 'success'); draw(); } catch (ex) { toast(ex.message, 'danger'); }
      };
    });
    el.querySelectorAll('[data-rename]').forEach((b) => { b.onclick = () => { naming[b.dataset.rename] = true; draw(); el.querySelector(`form[data-name="${b.dataset.rename}"] input`)?.focus(); }; });
    el.querySelectorAll('[data-name-cancel]').forEach((b) => { b.onclick = () => { naming[b.dataset.nameCancel] = false; draw(); }; });
    el.querySelectorAll('[data-cancel]').forEach((b) => { b.onclick = () => { editing[b.dataset.cancel] = false; draw(); }; });
    el.querySelectorAll('[data-change]').forEach((b) => { b.onclick = () => { editing[b.dataset.change] = true; draw(); }; });
    el.querySelectorAll('[data-test]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        try { await post('/admin/discord/test', { kind: b.dataset.test }); toast('Prueba enviada: mira el canal de Discord.', 'success'); } catch (ex) { toast(ex.message, 'danger'); }
        b.disabled = false;
      };
    });
    el.querySelectorAll('[data-off]').forEach((b) => {
      b.onclick = async () => {
        const kind = b.dataset.off;
        const ask = kind === 'dni' ? { title: 'Desconectar Discord', message: 'Los DNI nuevos dejarán de publicarse en Discord.', confirmText: 'Desconectar', danger: true, iconName: 'discord' }
          : kind === 'pj' ? { title: 'Quitar canal de PJ', message: 'Los avisos de personajes volverán a salir en el canal de los DNI (si está conectado).', confirmText: 'Quitar canal', iconName: 'users' }
            : { title: 'Desconectar licencias de armas', message: 'Las solicitudes dejarán de salir en Discord (el staff las seguirá viendo en Administración → Licencias de armas).', confirmText: 'Desconectar', danger: true, iconName: 'gun' };
        if (!await confirmDialog(ask)) return;
        try { st = await del(`/admin/discord?kind=${kind}`); toast(kind === 'pj' ? 'Los avisos de PJ van ahora al canal de los DNI.' : 'Discord desconectado.', 'success'); draw(); } catch (ex) { toast(ex.message, 'danger'); }
      };
    });
  };
  draw();
  ctx.onEvent = () => {};
}

/** Servidor de ER:LC: consola de comandos y registros. */
export async function erlcView(el, p, ctx) {
  await adminErlcView(el, p, ctx, (active) => html`${banner()}${adminTabs(active)}`);
}

/* =========================================================
   Licencias de armas: solicitudes que decide el staff
   (también se llega aquí desde los botones del mensaje en Discord)
   ========================================================= */
export async function weaponRequestsView(el, params, ctx) {
  el.innerHTML = loading();
  let filter = 'pendiente';
  let data = await api('/admin/weapon-requests');
  const focusId = params.id ? Number(params.id) : null;
  let focused = null;
  if (focusId) {
    try { focused = await api(`/admin/weapon-requests/${focusId}`); } catch (ex) { toast(ex.message, 'danger'); }
    if (focused && focused.status !== 'pendiente') filter = 'todas';
  }
  const ST = { pendiente: ['pill-warn', 'Pendiente'], aceptada: ['pill-ok', 'Aceptada'], rechazada: ['pill-danger', 'Rechazada'], cancelada: ['', 'Retirada'] };
  const ageTxt = (r) => (r.age != null ? `${r.age} años` : '');

  const card = (r) => {
    const p = r.person || {};
    return html`<div class="wreq wreq-staff ${r.status} ${r.id === focusId ? 'focus' : ''}" data-id="${r.id}">
      <div class="wreq-top"><b>${icon('gun', 'i-sm')} ${r.weapon} <span class="muted">· ${r.weaponType} · Clase ${r.licenseClass} · ${money(r.price)}</span></b>
        <span class="pill ${ST[r.status][0]}">${ST[r.status][1]}</span></div>
      <div class="wreq-who">
        ${p.avatar ? html`<img src="${p.avatar}" alt="" referrerpolicy="no-referrer">` : ''}
        <div class="grow"><b>${p.name || p.username || 'Ciudadano'}</b>
          <small class="muted" style="display:block">${[p.dni ? `DNI ${p.dni}` : '', ageTxt(r), p.roblox ? `@${p.roblox}` : '', p.job?.name || ''].filter(Boolean).join(' · ')}</small></div>
        ${p.wanted ? html`<span class="pill pill-danger">${icon('alert', 'i-sm')} Busca y captura</span>` : ''}
      </div>
      <p class="wreq-reason"><b>¿Por qué la quiere?</b><br>${r.reason}</p>
      ${r.licenses?.length ? html`<small class="muted">Ya tiene licencia de: ${r.licenses.map((l) => l.weapon).join(', ')}</small>` : ''}
      <small class="muted" style="display:block">Solicitud nº ${r.id} · ${dateTime(r.createdAt)}</small>
      ${r.status === 'pendiente' ? html`<div class="btn-row" style="margin:12px 0 0">
          <button class="btn btn-primary" data-ok="${r.id}">${icon('check')} Aceptar</button>
          <button class="btn btn-danger" data-no="${r.id}">${icon('x')} Rechazar</button></div>`
        : r.status !== 'cancelada' ? html`<div class="${r.status === 'aceptada' ? 'form-info' : 'form-error'}" style="margin:10px 0 0">${icon(r.status === 'aceptada' ? 'check' : 'x')} <span>${ST[r.status][1]} por ${r.decidedLabel || 'el staff'} ${timeAgo(r.decidedAt)}${r.note ? ` · «${r.note}»` : ''}</span></div>` : ''}
    </div>`;
  };

  const decide = (id, accept) => {
    const r = data.requests.find((x) => x.id === id) || focused;
    if (!r) return;
    modal({
      title: accept ? 'Aceptar licencia' : 'Rechazar licencia', iconName: accept ? 'check' : 'x', color: accept ? '#22c55e' : '#ef4444',
      submitText: accept ? 'Aceptar y expedir' : 'Rechazar', submitClass: accept ? 'btn-primary' : 'btn-danger',
      body: html`<p style="margin-top:0"><b>${r.person?.name || 'El ciudadano'}</b> · licencia de la <b>${r.weapon}</b>.</p>
        <p class="muted">${accept ? 'Se le expide la licencia (ya pagó al pedirla) y le llega el aviso a la tablet.' : `Se le devuelven ${money(r.price)} y le llega el motivo a la tablet.`}</p>
        <label class="field"><span>${accept ? 'Nota para el ciudadano (opcional)' : 'Motivo del rechazo'}</span>
          <textarea class="input" name="note" rows="3" maxlength="500" ${accept ? '' : 'required'} placeholder="${accept ? 'Ej.: Recuerda llevarla siempre encima.' : 'Ej.: Motivo poco trabajado, vuelve a pedirla explicándolo mejor.'}"></textarea></label>`,
      onSubmit: async (f) => {
        await post(`/admin/weapon-requests/${id}/decide`, { accept, note: f.note });
        toast(accept ? 'Licencia aceptada: el ciudadano ya la tiene.' : 'Solicitud rechazada: se le ha avisado.', 'success', { iconName: 'gun' });
        await reload();
      },
    });
  };

  const reload = async () => {
    data = await api('/admin/weapon-requests');
    if (focusId) { try { focused = await api(`/admin/weapon-requests/${focusId}`); } catch { focused = null; } }
    draw();
  };

  const draw = () => {
    let list = filter === 'pendiente' ? data.requests.filter((r) => r.status === 'pendiente') : data.requests;
    if (focused && !list.some((r) => r.id === focused.id)) list = [focused, ...list];
    else if (focused) list = [focused, ...list.filter((r) => r.id !== focused.id)];
    el.innerHTML = html`
      ${banner()}
      ${adminTabs('admin/licencias')}
      <div class="card-head"><h2>${icon('gun')} Solicitudes de licencia de armas</h2>
        <div class="btn-row" style="margin:0">
          <button class="chip ${filter === 'pendiente' ? 'on' : ''}" data-f="pendiente">Pendientes <em>${data.pending}</em></button>
          <button class="chip ${filter === 'todas' ? 'on' : ''}" data-f="todas">Todas</button></div></div>
      <p class="muted" style="margin-top:0">Los ciudadanos piden la licencia explicando por qué la quieren. También salen en el canal de Discord de licencias con botones Aceptar / Rechazar, que traen aquí.</p>
      ${list.length ? html`<div class="wreq-list">${list.map(card)}</div>` : emptyState('check', 'No hay solicitudes pendientes', 'Cuando alguien pida una licencia de armas aparecerá aquí.')}`;
    el.querySelectorAll('[data-f]').forEach((b) => { b.onclick = () => { filter = b.dataset.f; draw(); }; });
    el.querySelectorAll('[data-ok]').forEach((b) => { b.onclick = () => decide(Number(b.dataset.ok), true); });
    el.querySelectorAll('[data-no]').forEach((b) => { b.onclick = () => decide(Number(b.dataset.no), false); });
  };
  draw();
  if (focused) el.querySelector(`.wreq[data-id="${focused.id}"]`)?.scrollIntoView({ block: 'center' });
  // Desde el botón de Discord: abre ya la ventana de aceptar o rechazar.
  if (focused?.status === 'pendiente' && (params.action === 'aceptar' || params.action === 'rechazar')) decide(focused.id, params.action === 'aceptar');
  else if (focused && params.action && focused.status !== 'pendiente') toast(focused.status === 'cancelada' ? 'El ciudadano retiró esta solicitud.' : `Esta solicitud ya está ${focused.status} (${focused.decidedLabel || 'staff'}).`, 'info');
  ctx.onEvent = (type) => { if (type.startsWith('weapons:') && !document.querySelector('.modal-backdrop')) reload(); };
}

/* =========================================================
   Sanciones del staff (avisos y warns en la ficha del jugador)
   ========================================================= */
const SANC_C = { aviso: '#d97706', warn: '#ef4444', grave: '#991b1b' };
function sanctionList(list, { who = true } = {}) {
  return html`<div class="sn-list">${list.map((s) => html`<div class="sn-row ${s.revoked ? 'revoked' : ''}" style="--c:${SANC_C[s.type] || '#ef4444'}">
    <span class="sn-type">${s.typeName}</span>
    <div class="grow">${who ? html`<b class="sn-who">${s.person?.avatar ? html`<img src="${s.person.avatar}" alt="" referrerpolicy="no-referrer">` : ''}${s.target || s.person?.name}</b>` : ''}
      <b>${s.reason}</b><span>${s.by} · ${dateTime(s.createdAt)}${s.revoked ? ` · retirada por ${s.revokedBy}` : ''}</span></div>
    ${s.revoked ? '' : html`<button type="button" class="btn btn-sm btn-ghost" data-revoke="${s.id}" title="Retirar">${icon('x', 'i-sm')} Retirar</button>`}</div>`)}</div>`;
}
function bindRevoke(box, reload) {
  box.querySelectorAll('[data-revoke]').forEach((b) => {
    b.onclick = async () => {
      if (!await confirmDialog({ title: 'Retirar sanción', message: 'La sanción quedará como retirada (se sigue viendo en el historial) y se le avisa al jugador.', confirmText: 'Retirar' })) return;
      try { await post(`/admin/staff/sanctions/${b.dataset.revoke}/revoke`, {}); toast('Sanción retirada.', 'success'); await reload(); } catch (e) { toast(e.message, 'danger'); }
    };
  });
}
function sanctionModal(u, done) {
  modal({
    title: `Sancionar a ${u.name}`, iconName: 'gavel', color: '#ef4444', submitText: 'Poner sanción', submitClass: 'btn-danger',
    body: html`<p class="muted" style="margin-top:0">Le llega un aviso a la tablet y lo verá en Soporte → Mis sanciones. Queda en su ficha para todo el staff.</p>
      <div class="faction-pick">${Object.entries({ aviso: 'Aviso', warn: 'Warn', grave: 'Sanción grave' }).map(([k, v], i) => html`<label><input type="radio" name="type" value="${k}" ${i === 0 ? 'checked' : ''}><span style="--c:${SANC_C[k]}">${icon('gavel', 'i-sm')} ${v}</span></label>`)}</div>
      <label class="field mt"><span>Motivo</span><textarea class="input" name="reason" rows="3" maxlength="500" required placeholder="Ej.: Matar sin rol (RDM) en la plaza a las 21:30"></textarea></label>
      ${u.roblox || u.dni ? html`<label class="check"><input type="checkbox" name="pm" value="1" checked> Mandarle también un mensaje privado dentro de ER:LC (si está jugando)</label>` : ''}`,
    onSubmit: async (f) => {
      const r = await post('/admin/staff/sanctions', { userId: u.id, type: f.type, reason: f.reason, pm: !!f.pm });
      toast(`${r.sanction.typeName} puesto a ${u.name}.${r.pm === true ? ' También se le ha avisado en el juego.' : typeof r.pm === 'string' ? ` (En el juego no: ${r.pm})` : ''}`, 'success', { iconName: 'gavel' });
      await done?.();
    },
  });
}

export async function sanctionsView(el, _p, ctx) {
  el.innerHTML = loading();
  let data = await api('/admin/staff/sanctions');
  let users = null;
  let q = '';
  const draw = () => {
    const found = users && q.length >= 2 ? users.filter((u) => u.registered && `${u.name} ${u.username} ${u.dni || ''} ${u.roblox || ''}`.toLowerCase().includes(q)).slice(0, 8) : [];
    el.innerHTML = html`
      ${banner()}
      ${adminTabs('admin/sanciones')}
      <div class="grid grid-2">
        <div class="card">
          <div class="card-head"><h2>${icon('gavel')} Poner una sanción</h2></div>
          <div class="input-icon">${icon('search')}<input class="input" id="sn-q" placeholder="Busca al jugador: nombre, @usuario, DNI o Roblox" value="${q}"></div>
          <div class="sn-found">${found.map((u) => html`<button class="tk-row" data-sanc="${u.id}"><img class="avatar" src="${u.avatar}" alt="" referrerpolicy="no-referrer"><div class="grow"><b>${u.name}</b><span>@${u.username}${u.dni ? ` · DNI ${u.dni}` : ''} · ${u.job.factionName}</span></div><span class="btn btn-sm btn-danger">${icon('gavel', 'i-sm')} Sancionar</span></button>`)}</div>
          <p class="hint mt">Tipos: <b>Aviso</b> (toque de atención), <b>Warn</b> (sanción formal) y <b>Sanción grave</b>. El jugador las ve en su PDA y puede apelarlas con un ticket. También puedes sancionar desde Jugadores → Gestionar.</p>
        </div>
        <div class="card">
          <div class="card-head"><h2>${icon('list')} Últimas sanciones</h2><span class="pill">${data.sanctions.filter((s) => !s.revoked).length} activas</span></div>
          ${data.sanctions.length ? sanctionList(data.sanctions) : emptyState('check', 'Sin sanciones', 'Aquí saldrán los avisos y warns que ponga el staff.')}
        </div>
      </div>`;
    const input = el.querySelector('#sn-q');
    input.oninput = debounce(async () => {
      q = input.value.trim().toLowerCase();
      if (!users && q.length >= 2) users = await api('/admin/users');
      draw(); const i = el.querySelector('#sn-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length);
    }, 200);
    el.querySelectorAll('[data-sanc]').forEach((b) => { b.onclick = () => sanctionModal(users.find((u) => u.id === b.dataset.sanc), reload); });
    bindRevoke(el, reload);
  };
  const reload = async () => { data = await api('/admin/staff/sanctions'); draw(); };
  draw();
  ctx.onEvent = () => {};
}

/* =========================================================
   Tickets de soporte
   ========================================================= */
export async function ticketsView(el, params, ctx) {
  el.innerHTML = loading();
  let data = await api('/admin/staff/tickets');
  const id = params.id ? Number(params.id) : null;
  let t = null;
  if (id) { try { t = await api(`/admin/staff/tickets/${id}`); } catch (e) { toast(e.message, 'danger'); } }
  let filter = 'abierto';
  const ST = { abierto: ['pill-warn', 'Abierto'], cerrado: ['', 'Cerrado'] };

  const drawOne = () => {
    el.innerHTML = html`
      ${banner()}
      ${adminTabs('admin/tickets')}
      <div class="card">
        <div class="card-head"><div><button class="btn btn-sm btn-ghost" data-go="admin/tickets">${icon('back', 'i-sm')} Todos los tickets</button>
          <h2 style="margin-top:8px">#${t.id} · ${t.subject}</h2>
          <span class="card-sub">${t.categoryName} · ${t.person?.name || '—'} (@${t.person?.username || '—'}${t.person?.roblox ? ` · Roblox @${t.person.roblox}` : ''}) · ${dateTime(t.createdAt)}${t.sanctions?.active ? ` · ${t.sanctions.active} sanción(es) activa(s)` : ''}</span></div>
          <span class="pill ${ST[t.status][0]}">${ST[t.status][1]}</span></div>
        ${thread(t.messages, { staffView: true })}
        <form class="tk-reply" id="tk-reply"><textarea class="input" name="body" rows="3" maxlength="1500" required placeholder="Contesta al jugador (le llega un aviso a la tablet)..."></textarea>
          <div class="btn-row" style="margin:8px 0 0"><button class="btn btn-primary">${icon('send', 'i-sm')} Contestar</button>
          ${t.status === 'abierto' ? html`<button type="button" class="btn" id="tk-close">${icon('check', 'i-sm')} Cerrar ticket</button>` : html`<button type="button" class="btn" id="tk-reopen">${icon('refresh', 'i-sm')} Reabrir</button>`}</div></form>
      </div>`;
    el.querySelector('#tk-reply').onsubmit = async (e) => {
      e.preventDefault();
      const body = e.target.body.value.trim(); if (!body) return;
      try { t = { ...t, ...(await post(`/admin/staff/tickets/${t.id}/messages`, { body })) }; toast('Respuesta enviada.', 'success'); drawOne(); } catch (ex) { toast(ex.message, 'danger'); }
    };
    el.querySelector('#tk-close')?.addEventListener('click', async () => { t = { ...t, ...(await post(`/admin/staff/tickets/${t.id}/close`, {})) }; toast('Ticket cerrado: se le ha avisado.', 'success'); drawOne(); });
    el.querySelector('#tk-reopen')?.addEventListener('click', async () => { t = { ...t, ...(await post(`/admin/staff/tickets/${t.id}/close`, { reopen: true })) }; drawOne(); });
    el.querySelector('.tk-thread')?.lastElementChild?.scrollIntoView({ block: 'nearest' });
  };
  const drawList = () => {
    const list = filter === 'abierto' ? data.tickets.filter((x) => x.status === 'abierto') : data.tickets;
    el.innerHTML = html`
      ${banner()}
      ${adminTabs('admin/tickets')}
      <div class="card-head"><h2>${icon('chat')} Tickets de soporte</h2>
        <div class="btn-row" style="margin:0"><button class="chip ${filter === 'abierto' ? 'on' : ''}" data-f="abierto">Abiertos <em>${data.open}</em></button><button class="chip ${filter === 'todos' ? 'on' : ''}" data-f="todos">Todos</button></div></div>
      <p class="muted" style="margin-top:0">Los jugadores abren tickets desde la app Soporte de su PDA (dudas, reportes, apelaciones, fallos).</p>
      ${list.length ? html`<div class="card tk-list">${list.map((x) => html`<button class="tk-row" data-go="admin/tickets/${x.id}">
          ${x.person?.avatar ? html`<img class="avatar" src="${x.person.avatar}" alt="" referrerpolicy="no-referrer">` : ''}
          <div class="grow"><b>#${x.id} · ${x.subject}</b><span>${x.person?.name || '—'} · ${x.categoryName} · ${timeAgo(x.updatedAt)} · ${x.lastText}</span></div>
          ${x.status === 'abierto' && !x.lastFromStaff ? html`<span class="pill pill-gold">Sin contestar</span>` : ''}<span class="pill ${ST[x.status][0]}">${ST[x.status][1]}</span></button>`)}</div>`
        : emptyState('check', 'No hay tickets abiertos', 'Cuando un jugador abra un ticket aparecerá aquí.')}`;
    el.querySelectorAll('[data-f]').forEach((b) => { b.onclick = () => { filter = b.dataset.f; drawList(); }; });
  };
  const draw = () => (t ? drawOne() : drawList());
  draw();
  ctx.onEvent = async (type, d) => {
    if (!type.startsWith('ticket:')) return;
    if (t && d.id === t.id && type === 'ticket:msg') { t = await api(`/admin/staff/tickets/${t.id}`); drawOne(); }
    else if (!t) { data = await api('/admin/staff/tickets'); drawList(); }
  };
}

/* =========================================================
   ER:LC: horas jugadas y avisos de suplantación
   ========================================================= */
const hrs = (s) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h} h ${m} min` : `${m} min`; };
export async function watchView(el, _p, ctx) {
  el.innerHTML = loading();
  let d = await api('/admin/staff/watch');
  let q = '';
  const draw = () => {
    const open = d.impostors.filter((i) => !i.handled);
    const pt = d.playtime.filter((r) => !q || `${r.name} ${r.person?.name || ''}`.toLowerCase().includes(q));
    el.innerHTML = html`
      ${banner()}
      ${adminTabs('admin/vigilancia')}
      ${!d.configured ? html`<div class="form-error mb">${icon('plug')} <span>El servidor de ER:LC no está conectado: sin él no se pueden contar horas ni detectar suplantaciones.</span></div>` : ''}
      <div class="grid grid-2">
        <div class="card">
          <div class="card-head"><h2>${icon('alert')} Suplantaciones</h2>${open.length ? html`<span class="pill pill-danger">${open.length} sin revisar</span>` : html`<span class="pill pill-ok">Todo en orden</span>`}</div>
          <p class="muted" style="margin-top:0">Gente que entra en un equipo de servicio del juego (Policía, Guardia Civil, Bomberos y SEM, Grúa) sin tener ese puesto en la tablet. Avisa a los moderadores al momento.</p>
          ${d.impostors.length ? html`<div class="imp-list">${d.impostors.map((i) => html`<div class="imp-row ${i.handled ? 'handled' : ''} ${i.active ? 'live' : ''}" style="--c:${i.teamColor}">
              <div class="grow"><b>@${i.name} <span class="pill pill-c" style="--c:${i.teamColor}">${i.teamName}</span>${i.active ? html` <span class="pill pill-danger">Ahora</span>` : ''}</b>
                <span>${i.reason}</span><small>${i.person ? `Tablet: ${i.person.name} · ` : ''}Visto ${timeAgo(i.lastAt)} (desde ${dateTime(i.firstAt)})${i.handled ? ` · Revisado por ${i.handledBy}` : ''}</small></div>
              ${i.handled ? '' : html`<div class="btn-col"><button class="btn btn-sm btn-danger" data-imp-warn="${i.id}">${icon('send', 'i-sm')} Avisarle en el juego</button><button class="btn btn-sm btn-ghost" data-imp-ok="${i.id}">${icon('check', 'i-sm')} Revisado</button></div>`}</div>`)}</div>`
            : emptyState('check', 'Nada raro', 'Si alguien se pone de policía sin serlo en la tablet, saldrá aquí.')}
        </div>
        <div class="card">
          <div class="card-head"><h2>${icon('clock')} Horas jugadas</h2><span class="card-sub">En el servidor de ER:LC</span></div>
          <div class="input-icon">${icon('search')}<input class="input" id="pt-q" placeholder="Buscar por Roblox o nombre de rol" value="${q}"></div>
          ${pt.length ? html`<div class="pt-list">${pt.slice(0, 120).map((r, n) => html`<div class="pt-row">
              <span class="pt-n">${n + 1}</span>
              <div class="grow"><b>${r.person?.name || `@${r.name}`}${r.online ? html` <span class="live-dot" title="Jugando"></span>` : ''}</b>
                <span>@${r.name}${r.person ? ` · ${r.person.job?.factionName || ''}` : ' · sin cuenta en la tablet'} · ${r.sessions} sesión(es) · ${r.online ? 'jugando ahora' : r.lastSeen ? `visto ${timeAgo(r.lastSeen)}` : 'sin datos'}</span></div>
              <div class="pt-h"><b>${hrs(r.seconds)}</b>${r.dutySeconds ? html`<small>${hrs(r.dutySeconds)} de servicio</small>` : ''}</div></div>`)}</div>`
            : emptyState('clock', 'Aún no hay horas', 'Se empiezan a contar desde ahora, mientras alguien tenga la tablet abierta en el servidor o el mapa.')}
          <p class="hint mt">Se cuentan con las entradas y salidas del servidor. «De servicio»: tiempo en un equipo de servicio del juego.</p>
        </div>
      </div>`;
    const input = el.querySelector('#pt-q');
    input.oninput = debounce(() => { q = input.value.trim().toLowerCase(); draw(); const i = el.querySelector('#pt-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 200);
    el.querySelectorAll('[data-imp-ok],[data-imp-warn]').forEach((b) => {
      b.onclick = async () => {
        const warn = !!b.dataset.impWarn; b.disabled = true;
        try { await post(`/admin/staff/watch/impostors/${b.dataset.impWarn || b.dataset.impOk}`, { action: warn ? 'warn' : 'ok' }); toast(warn ? 'Se le ha mandado un privado en el juego.' : 'Marcado como revisado.', 'success'); await reload(); } catch (e) { toast(e.message, 'danger'); b.disabled = false; }
      };
    });
  };
  const reload = async () => { d = await api('/admin/staff/watch'); draw(); };
  draw();
  const timer = setInterval(() => { if (!document.hidden && !document.activeElement?.matches('input')) reload().catch(() => {}); }, 30000);
  ctx.cleanup = () => clearInterval(timer);
  ctx.onEvent = (type) => { if (type.startsWith('erlc:impostor')) reload(); };
}

/* =========================================================
   Discord · roles automáticos (bot)
   ========================================================= */
async function rolesCard(box) {
  let st = await api('/admin/discord-roles');
  let roles = null;
  let editing = !st.hasToken || !st.guildId;
  const loadRoles = async () => { try { roles = (await api('/admin/discord-roles/guild-roles')).roles; } catch (e) { roles = []; toast(e.message, 'danger'); } };
  if (!editing) await loadRoles();
  const draw = () => {
    box.innerHTML = String(html`<div class="card" style="--c:#5865f2">
      <div class="card-head"><h2>${icon('star')} Roles automáticos</h2><span class="pill ${st.configured ? 'pill-ok' : ''}">${st.configured ? 'Activos' : 'Sin configurar'}</span></div>
      <p class="muted" style="margin-top:0">Un bot pone y quita roles en tu Discord según el empleo de cada uno en la tablet (Policía Nacional, Bomberos, Grúa...), si tiene DNI y si es moderador. Se actualiza solo al cambiar de empleo, de personaje o al sacarse el DNI.</p>
      ${editing ? html`<form class="form" id="rl-cfg">
          <label class="field"><span>Token del bot ${st.hasToken ? '(ya hay uno guardado: déjalo vacío para mantenerlo)' : ''}</span><input class="input" name="token" type="password" autocomplete="off" spellcheck="false" placeholder="${st.hasToken ? '••••••••••••' : 'Token del bot (Developer Portal → Bot → Reset Token)'}"></label>
          <label class="field"><span>ID del servidor de Discord</span><input class="input" name="guildId" inputmode="numeric" autocomplete="off" value="${st.guildId || ''}" placeholder="Clic derecho en el servidor → Copiar ID del servidor"></label>
          <div class="btn-row" style="margin:0"><button class="btn btn-primary">${icon('discord')} Conectar bot</button>${st.hasToken && st.guildId ? html`<button type="button" class="btn btn-ghost" id="rl-cancel">Cancelar</button>` : ''}</div>
          <ol class="steps mt">
            <li>Entra en <b>discord.com/developers/applications</b> → <b>New Application</b> (o usa la de tu bot) → <b>Bot</b> → <b>Reset Token</b> y cópialo.</li>
            <li>En <b>OAuth2 → URL Generator</b> marca <b>bot</b> y el permiso <b>Manage Roles</b>; abre el enlace y añade el bot a tu servidor.</li>
            <li>En Discord, en <b>Ajustes del servidor → Roles</b>, arrastra el rol del bot <b>por encima</b> de los roles que tiene que dar.</li>
            <li>Activa el <b>Modo desarrollador</b> (Ajustes → Avanzado), clic derecho en tu servidor → <b>Copiar ID del servidor</b>.</li>
          </ol>
          <p class="hint" style="margin:0">El token es como la contraseña del bot: se guarda en el servidor de la tablet y nunca se vuelve a mostrar.</p></form>`
        : html`<div class="form-info">${icon('check')} Bot conectado al servidor <code>${st.guildId}</code>${st.tokenFrom === 'env' ? ' (token puesto en Vercel)' : ''}. <a id="rl-edit"><b>Cambiar</b></a></div>
          <form id="rl-map" class="rl-map mt">${st.keys.map((k) => html`<label class="rl-row" style="--c:${k.color}"><span><b>${k.label}</b><small>${k.hint}</small></span>
              <select class="input" name="${k.key}"><option value="">— Ningún rol —</option>${(roles || []).map((r) => html`<option value="${r.id}" ${st.map[k.key] === r.id ? 'selected' : ''}>${r.name}</option>`)}</select></label>`)}
            <div class="btn-row"><button class="btn btn-primary">${icon('check')} Guardar roles</button><button type="button" class="btn" id="rl-sync" ${st.configured ? '' : 'disabled'}>${icon('refresh')} Sincronizar a todos</button><button type="button" class="btn btn-ghost" id="rl-reload">${icon('refresh', 'i-sm')} Recargar roles</button></div></form>`}
    </div>`);
    box.querySelector('#rl-cfg')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target; const b = f.querySelector('button'); b.disabled = true;
      try {
        const body = { guildId: f.guildId.value.trim() };
        if (f.token.value.trim()) body.token = f.token.value.trim();
        st = await post('/admin/discord-roles/config', body);
        if (st.check && !st.check.ok) { toast(st.check.error, 'danger'); b.disabled = false; return; }
        toast(st.check?.ok ? `Bot conectado a ${st.check.name}. Ahora elige qué rol va con cada cosa.` : 'Guardado.', 'success');
        editing = false; await loadRoles(); draw();
      } catch (ex) { toast(ex.message, 'danger'); b.disabled = false; }
    });
    box.querySelector('#rl-cancel')?.addEventListener('click', async () => { editing = false; await loadRoles(); draw(); });
    box.querySelector('#rl-edit')?.addEventListener('click', () => { editing = true; draw(); });
    box.querySelector('#rl-reload')?.addEventListener('click', async () => { await loadRoles(); draw(); });
    box.querySelector('#rl-map')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const map = Object.fromEntries(new FormData(e.target).entries());
      try { st = await post('/admin/discord-roles/map', { map }); toast('Roles guardados. Pulsa «Sincronizar a todos» para aplicarlos ya.', 'success'); draw(); } catch (ex) { toast(ex.message, 'danger'); }
    });
    box.querySelector('#rl-sync')?.addEventListener('click', async (e) => {
      const b = e.currentTarget; b.disabled = true;
      let after = '', ok = 0, missing = 0, errors = 0, lastError = null;
      try {
        for (let i = 0; i < 100; i++) {
          b.textContent = `Sincronizando... ${ok + missing + errors}`;
          const r = await post('/admin/discord-roles/sync', { after });
          ok += r.ok; missing += r.missing; errors += r.errors; lastError = r.lastError || lastError;
          if (!r.next || (r.errors && /token|permiso|esperar/.test(r.lastError || ''))) break;
          after = r.next;
        }
        toast(`Roles al día: ${ok} cuentas${missing ? ` · ${missing} no están en el Discord` : ''}${errors ? ` · ${errors} con error (${lastError})` : ''}.`, errors ? 'warning' : 'success', { iconName: 'discord' });
      } catch (ex) { toast(ex.message, 'danger'); }
      draw();
    });
  };
  draw();
}
