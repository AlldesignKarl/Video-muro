// Canal del cuerpo: cada agente entra solo en el de su cuerpo (CNP, Guardia Civil, Mossos o Policía Local).
// Tablón de mensajes, planes u operativos con quién se apunta, y la plantilla ordenada por rangos.
import { state, api, post, del } from '../api.js';
import { html, icon, timeAgo, toast, emptyState, loading, modal, confirmDialog, dateTime } from '../ui.js';
import { policeBanner, policeTabs, tabs, dutyPill } from './common.js';
import { sectionsGridHtml, bindSectionsGrid, hasUnread } from './section.js';

const STATUS_PILL = { planificado: 'pill-info', en_curso: 'pill-warn', terminado: 'pill-ok', cancelado: '' };
const pad = (n) => String(n).padStart(2, '0');
const toLocalInput = (ts) => { if (!ts) return ''; const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const whenText = (ts) => {
  if (!ts) return 'Sin hora fijada';
  const d = new Date(ts), now = new Date();
  const day = d.toDateString() === now.toDateString() ? 'Hoy' : d.toDateString() === new Date(Date.now() + 864e5).toDateString() ? 'Mañana' : null;
  return day ? `${day} a las ${pad(d.getHours())}:${pad(d.getMinutes())}` : dateTime(ts);
};

let lastTab = 'tablon';

export async function corpsView(el, _p, ctx) {
  el.innerHTML = loading();
  let data;
  let secs = null;
  // Al volver de una sección se abre directamente la pestaña «Secciones».
  let tab = sessionStorage.getItem('crp_corps_tab') || lastTab;
  sessionStorage.removeItem('crp_corps_tab');

  const load = async () => {
    [data, secs] = await Promise.all([api('/corps'), api('/corps/sections').catch(() => null)]);
    draw();
  };

  const draw = () => {
    const { corps: c, command, members, posts, plans } = data;
    const me = state.me;
    const onDuty = members.filter((m) => m.duty !== 'fuera').length;
    const open = plans.filter((p) => p.status === 'planificado' || p.status === 'en_curso');
    const pinned = posts.filter((p) => p.pinned).length;
    const secBadge = secs ? secs.sections.filter((x) => (x.inside && hasUnread(x.channels)) || x.pending).length : 0;
    el.innerHTML = html`
      ${policeBanner()}${policeTabs('policia/canal')}
      <div class="corps-hero" style="--f:${c.color}">
        <div class="ch-logo">${icon(`logo:${c.logo}`)}</div>
        <div class="ch-main">
          <span class="ch-kicker">${icon('lock', 'i-sm')} Canal interno · solo ${c.name}</span>
          <h1>${c.name}</h1>
          <p>${me.job.rankName}${command ? ' · Mando' : ''} · Los avisos 112 siguen siendo conjuntos para todos los cuerpos.</p>
        </div>
        <div class="ch-stats">
          <div><b>${members.length}</b><span>Agentes</span></div>
          <div><b>${onDuty}</b><span>En servicio</span></div>
          <div><b>${open.length}</b><span>Planes abiertos</span></div>
          ${secs?.sections.length ? html`<div><b>${secs.sections.length}</b><span>Secciones</span></div>` : ''}
        </div>
      </div>
      <div class="mb">${tabs([
        { key: 'tablon', label: 'Tablón', icon: 'list', count: pinned },
        ...(secs?.sections.length ? [{ key: 'secciones', label: 'Secciones', icon: 'layers', count: secBadge }] : []),
        { key: 'planes', label: 'Planes y operativos', icon: 'target', count: open.length },
        { key: 'plantilla', label: 'Plantilla', icon: 'users', count: members.length },
      ], tab, 'ctab')}</div>
      <div id="corps-body">${tab === 'planes' ? plansHtml(data) : tab === 'plantilla' ? rosterHtml(data, secs) : tab === 'secciones' && secs ? sectionsGridHtml(secs) : boardHtml(data)}</div>`;

    el.querySelectorAll('[data-ctab]').forEach((b) => { b.onclick = () => { tab = lastTab = b.dataset.ctab; draw(); }; });
    if (tab === 'secciones' && secs) bindSectionsGrid(el, secs, ctx, load);
    bind();
  };

  const act = async (fn, ok) => {
    try { await fn(); if (ok) toast(ok, 'success'); await load(); } catch (e) { toast(e.message, 'danger'); }
  };

  const bind = () => {
    // Tablón
    const form = el.querySelector('#post-form');
    if (form) {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const body = form.body.value.trim();
        if (!body) return toast('Escribe algo antes de publicar.', 'danger');
        form.querySelector('button[type=submit]').disabled = true;
        await act(() => post('/corps/posts', { body, pinned: !!form.pinned?.checked }), 'Publicado en el tablón.');
      };
    }
    el.querySelectorAll('[data-pin]').forEach((b) => { b.onclick = () => act(() => post(`/corps/posts/${b.dataset.pin}/pin`, { pinned: b.dataset.v === '1' })); });
    el.querySelectorAll('[data-del-post]').forEach((b) => {
      b.onclick = async () => {
        if (!await confirmDialog({ title: 'Borrar mensaje', message: 'Se borrará del tablón para todo el cuerpo.', confirmText: 'Borrar', danger: true, iconName: 'trash' })) return;
        act(() => del(`/corps/posts/${b.dataset.delPost}`), 'Mensaje borrado.');
      };
    });
    // Planes
    el.querySelector('#new-plan')?.addEventListener('click', () => planForm(null, load));
    el.querySelectorAll('[data-edit-plan]').forEach((b) => { b.onclick = () => planForm(data.plans.find((p) => String(p.id) === b.dataset.editPlan), load); });
    el.querySelectorAll('[data-going]').forEach((b) => { b.onclick = () => act(() => post(`/corps/plans/${b.dataset.going}/going`, { going: b.dataset.v === '1' }), b.dataset.v === '1' ? 'Te has apuntado.' : 'Te has desapuntado.'); });
    el.querySelectorAll('[data-status]').forEach((b) => { b.onclick = () => act(() => post(`/corps/plans/${b.dataset.plan}/status`, { status: b.dataset.status })); });
    el.querySelectorAll('[data-del-plan]').forEach((b) => {
      b.onclick = async () => {
        if (!await confirmDialog({ title: 'Borrar plan', message: 'Se borrará el plan para todo el cuerpo.', confirmText: 'Borrar', danger: true, iconName: 'trash' })) return;
        act(() => del(`/corps/plans/${b.dataset.delPlan}`), 'Plan borrado.');
      };
    });
  };

  await load();
  ctx.onEvent = (type) => { if (['corps:update', 'duty:update', 'section:update', 'section:msg', 'section:you'].includes(type)) load(); };
}

const canManage = (d, item) => d.command || item.author.id === state.me.id;

function avatarImg(p, size = 36) {
  return p.avatar ? html`<img class="avatar" src="${p.avatar}" alt="" referrerpolicy="no-referrer" style="width:${size}px;height:${size}px">` : html`<span class="avatar avatar-empty" style="width:${size}px;height:${size}px">${icon('user', 'i-sm')}</span>`;
}

/* ---------- Tablón ---------- */
function boardHtml(d) {
  return html`
    <form class="card mb corps-compose" id="post-form">
      <div class="flex" style="align-items:flex-start;gap:12px">
        ${avatarImg({ avatar: state.me.avatar }, 40)}
        <div class="grow">
          <textarea class="input" name="body" rows="3" maxlength="600" placeholder="Escribe al cuerpo: órdenes, turnos, avisos internos..."></textarea>
          <div class="flex between wrap" style="margin-top:10px;gap:10px">
            ${d.command ? html`<label class="check"><input type="checkbox" name="pinned"> ${icon('pin', 'i-sm')} Fijar arriba como aviso importante</label>` : html`<span class="hint">Solo lo ven los agentes de ${d.corps.short}.</span>`}
            <button type="submit" class="btn btn-primary">${icon('send')} Publicar</button>
          </div>
        </div>
      </div>
    </form>
    <div class="list">${d.posts.length ? d.posts.map((p) => html`
      <div class="card corps-post ${p.pinned ? 'is-pinned' : ''}">
        <div class="cp-head">
          ${avatarImg(p.author)}
          <div class="grow"><b>${p.author.name}</b><span>${p.author.rankName}${p.author.command ? ' · Mando' : ''} · ${timeAgo(p.createdAt)}</span></div>
          ${p.pinned ? html`<span class="pill pill-warn">${icon('pin', 'i-sm')} Fijado</span>` : ''}
          ${d.command ? html`<button class="icon-btn" data-pin="${p.id}" data-v="${p.pinned ? '0' : '1'}" title="${p.pinned ? 'Quitar de fijados' : 'Fijar arriba'}">${icon('pin')}</button>` : ''}
          ${canManage(d, p) ? html`<button class="icon-btn" data-del-post="${p.id}" title="Borrar">${icon('trash')}</button>` : ''}
        </div>
        <div class="cp-body">${p.body}</div>
      </div>`) : emptyState('list', 'El tablón está vacío', 'Escribe el primer mensaje para tu cuerpo.')}</div>`;
}

/* ---------- Planes ---------- */
function planCard(d, p) {
  const going = p.going.some((g) => g.id === state.me.id);
  const closed = p.status === 'terminado' || p.status === 'cancelado';
  const manage = canManage(d, p);
  return html`<div class="card plan-card status-${p.status}">
    <div class="pc-head">
      <div class="grow">
        <h3>${p.title}</h3>
        <div class="pc-meta">
          <span>${icon('clock', 'i-sm')} ${whenText(p.startsAt)}</span>
          ${p.place ? html`<span>${icon('pin', 'i-sm')} ${p.place}</span>` : ''}
          <span>${icon('user', 'i-sm')} ${p.author.name}</span>
        </div>
      </div>
      <span class="pill ${STATUS_PILL[p.status] || ''}">${p.statusName}</span>
    </div>
    ${p.body ? html`<div class="pc-body">${p.body}</div>` : ''}
    <div class="pc-going">
      <span class="dim">${p.going.length ? `Apuntados (${p.going.length}):` : 'Aún no hay nadie apuntado.'}</span>
      ${p.going.map((g) => html`<span class="going-chip" title="${g.rankName}">${avatarImg(g, 22)} ${g.name}</span>`)}
    </div>
    <div class="btn-row">
      ${closed ? '' : going
        ? html`<button class="btn btn-sm" data-going="${p.id}" data-v="0">${icon('x', 'i-sm')} Desapuntarme</button>`
        : html`<button class="btn btn-sm btn-primary" data-going="${p.id}" data-v="1">${icon('check', 'i-sm')} Me apunto</button>`}
      ${manage && p.status === 'planificado' ? html`<button class="btn btn-sm" data-plan="${p.id}" data-status="en_curso">${icon('siren', 'i-sm')} Empezar</button>` : ''}
      ${manage && p.status === 'en_curso' ? html`<button class="btn btn-sm" data-plan="${p.id}" data-status="terminado">${icon('check', 'i-sm')} Terminar</button>` : ''}
      ${manage && !closed ? html`<button class="btn btn-sm btn-ghost" data-plan="${p.id}" data-status="cancelado">Cancelar plan</button>` : ''}
      ${manage && closed ? html`<button class="btn btn-sm btn-ghost" data-plan="${p.id}" data-status="planificado">${icon('refresh', 'i-sm')} Reabrir</button>` : ''}
      ${manage ? html`<button class="btn btn-sm btn-ghost" data-edit-plan="${p.id}">${icon('wrench', 'i-sm')} Editar</button>
        <button class="btn btn-sm btn-ghost" data-del-plan="${p.id}">${icon('trash', 'i-sm')}</button>` : ''}
    </div>
  </div>`;
}

function plansHtml(d) {
  const group = (st) => d.plans.filter((p) => st.includes(p.status));
  const sections = [
    ['En curso', 'siren', group(['en_curso'])],
    ['Próximos planes', 'clock', group(['planificado'])],
    ['Terminados (últimos 7 días)', 'check', group(['terminado', 'cancelado'])],
  ];
  return html`
    <div class="flex between wrap mb" style="gap:10px">
      <p class="muted" style="margin:0">Organizad patrullas, controles, operativos y formaciones. ${d.command ? 'Como mando puedes gestionar todos los planes.' : 'Puedes gestionar los planes que crees tú; los mandos, todos.'}</p>
      <button class="btn btn-primary" id="new-plan">${icon('plus')} Nuevo plan</button>
    </div>
    ${d.plans.length ? sections.filter(([, , list]) => list.length).map(([title, ic, list]) => html`
      <div class="section-title">${icon(ic, 'i-sm')} ${title} <span class="dim">${list.length}</span></div>
      <div class="plans-grid">${list.map((p) => planCard(d, p))}</div>`)
      : html`<div class="card">${emptyState('target', 'Sin planes todavía', 'Crea el primero: una patrulla, un control de tráfico o un operativo.')}</div>`}`;
}

function planForm(plan, reload) {
  modal({
    title: plan ? 'Editar plan' : 'Nuevo plan u operativo', iconName: 'target', color: '#2f6bff', submitText: plan ? 'Guardar' : 'Crear plan',
    body: html`<div class="form">
      <label class="field"><span>Nombre</span><input class="input" name="title" maxlength="70" required placeholder="Ej: Control de alcoholemia en la C-31" value="${plan?.title || ''}"></label>
      <div class="grid grid-2">
        <label class="field"><span>Fecha y hora (opcional)</span><input class="input" type="datetime-local" name="startsAt" value="${toLocalInput(plan?.startsAt)}"></label>
        <label class="field"><span>Lugar (opcional)</span><input class="input" name="place" maxlength="60" placeholder="Ej: Rotonda del puerto" value="${plan?.place || ''}"></label>
      </div>
      <label class="field"><span>Detalles (opcional)</span><textarea class="input" name="body" rows="4" maxlength="800" placeholder="Qué se hace, cuántos agentes, vehículos, quién manda...">${plan?.body || ''}</textarea></label>
    </div>`,
    onSubmit: async (b) => {
      const body = { title: b.title, place: b.place, body: b.body, startsAt: b.startsAt ? new Date(b.startsAt).getTime() : null };
      if (plan) await post(`/corps/plans/${plan.id}`, body);
      else await post('/corps/plans', body);
      toast(plan ? 'Plan guardado.' : 'Plan creado: ya lo ve todo el cuerpo.', 'success');
      await reload();
    },
  });
}

/* ---------- Plantilla ---------- */
function rosterHtml(d, secs) {
  // Secciones de cada agente con su indicativo (UPR-01, GEO-03...).
  const tagsOf = new Map();
  for (const s of secs?.sections || []) for (const m of s.members) {
    if (!tagsOf.has(m.id)) tagsOf.set(m.id, []);
    tagsOf.get(m.id).push({ color: s.color, text: m.callsign || s.short, jefe: m.role === 'jefe', title: `${s.name}${m.role === 'jefe' ? ' · Jefe' : ''}` });
  }
  const byRank = d.corps.ranks.map((name, i) => ({ name, i, list: d.members.filter((m) => m.job.rank === i) })).reverse();
  return html`
    <p class="muted" style="margin:0 0 14px">La plantilla de ${d.corps.name}, de mayor a menor rango. Los rangos desde <b>${d.corps.ranks[d.corps.commandRank] || ''}</b> son mandos: fijan avisos y gestionan todos los planes.</p>
    ${byRank.filter((r) => r.list.length).map((r) => html`
      <div class="section-title">${r.i >= d.corps.commandRank ? icon('star', 'i-sm') : icon('shield', 'i-sm')} ${r.name} <span class="dim">${r.list.length}</span></div>
      <div class="roster-grid">${r.list.map((m) => html`
        <div class="roster-row ${m.online ? 'is-online' : ''}">
          <div class="uc-photo">${avatarImg(m, 40)}<span class="online-dot ${m.online ? 'on' : ''}"></span></div>
          <div class="grow"><b>${m.name}${m.id === state.me.id ? html` <span class="dim">(tú)</span>` : ''}</b><span>${m.roblox ? `@${m.roblox}` : m.job.rankName}</span>
            ${tagsOf.get(m.id)?.length ? html`<div class="sec-tags">${tagsOf.get(m.id).map((t) => html`<span class="sec-tag" style="--c:${t.color}" title="${t.title}">${t.jefe ? icon('star', 'i-sm') : ''}${t.text}</span>`)}</div>` : ''}</div>
          ${dutyPill(m.duty)}
        </div>`)}</div>`)}
    ${d.members.length ? '' : html`<div class="card">${emptyState('users', 'Sin agentes', '')}</div>`}`;
}
