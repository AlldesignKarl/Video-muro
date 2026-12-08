// Secciones de cada cuerpo (UPR, UIP, GEO, Policía Judicial...): tarjetas de todas las secciones, y la página
// de cada una con sus canales de chat (tipo Discord), sus miembros con indicativo y la gestión para jefes y mandos.
import { state, api, post, del } from '../api.js';
import { html, raw, esc, icon, timeAgo, toast, emptyState, loading, modal, confirmDialog } from '../ui.js';
import { policeBanner, policeTabs } from './common.js';

const DUTY = { disponible: 'Disponible', ocupado: 'Ocupado', fuera: 'Fuera de servicio' };

/* ---------- Mensajes vistos (se guarda en el navegador: no gasta guardados del servidor) ---------- */
const SEEN_KEY = 'crp_sec_seen';
const seenMap = () => { try { return JSON.parse(localStorage.getItem(SEEN_KEY)) || {}; } catch { return {}; } };
export const seenOf = (channelId) => seenMap()[channelId] || 0;
function markSeen(channelId, id) {
  const m = seenMap();
  if ((m[channelId] || 0) >= id) return;
  m[channelId] = id;
  localStorage.setItem(SEEN_KEY, JSON.stringify(m));
}
/** ¿Tiene la sección mensajes sin leer? (channels: [{id, lastId}]) */
export const hasUnread = (channels) => channels.some((c) => c.lastId > seenOf(c.id));

const pad = (n) => String(n).padStart(2, '0');
const hhmm = (ts) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const dayLabel = (ts) => {
  const d = new Date(ts); const t = new Date();
  if (d.toDateString() === t.toDateString()) return 'Hoy';
  if (d.toDateString() === new Date(Date.now() - 864e5).toDateString()) return 'Ayer';
  return d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
};
const avatarImg = (p, size = 36) => (p?.avatar
  ? html`<img class="avatar" src="${p.avatar}" alt="" referrerpolicy="no-referrer" style="width:${size}px;height:${size}px">`
  : html`<span class="avatar avatar-empty" style="width:${size}px;height:${size}px">${icon('user', 'i-sm')}</span>`);
const firstName = () => String(state.me.name || '').split(' ')[0];

/** ¿Me mencionan? (@Nombre o @indicativo) */
export function mentionsMe(body, callsign) {
  const words = [firstName(), callsign].filter(Boolean).map((w) => w.toLowerCase());
  const tags = String(body).toLowerCase().match(/@[\p{L}0-9-]+/gu) || [];
  return tags.some((t) => words.includes(t.slice(1)));
}
const bodyHtml = (body) => raw(esc(body).replace(/@([\p{L}0-9-]+)/gu, '<span class="mention">@$1</span>'));

/** Emblema oficial de la sección (o el logo del cuerpo si no tiene uno propio). */
const badge = (s, cls = '') => (s.logo
  ? html`<div class="sc-badge sc-logo ${s.logo.startsWith('sec/') ? '' : 'sc-logo-box'} ${s.logo === 'mossos' ? 'sc-logo-wide' : ''} ${cls}"><img src="/img/logos/${s.logo}.png" alt="${s.short}" draggable="false"></div>`
  : html`<div class="sc-badge ${cls}">${icon(s.icon)}</div>`);

export const STATE_PILL = { disponible: 'pill-ok', operativo: 'pill-warn', descanso: '', reservada: 'pill-info' };

/* =========================================================
   Tarjetas de todas las secciones (pestaña «Secciones» del canal del cuerpo)
   ========================================================= */
export function sectionsGridHtml(d) {
  if (!d?.sections?.length) return html`<div class="card">${emptyState('layers', 'Sin secciones', 'Este cuerpo todavía no tiene secciones.')}</div>`;
  const mineFirst = [...d.sections].sort((a, b) => (!!b.myRole - !!a.myRole));
  return html`
    <p class="muted" style="margin:0 0 14px">Cada sección tiene su gente, su jefe y sus propios canales. Pide entrar en la que quieras; el jefe de la sección o un mando te aceptan. ${d.command ? 'Como mando puedes entrar en todas y gestionarlas.' : ''}</p>
    <div class="sections-grid">${mineFirst.map((s) => {
      const jefes = s.members.filter((m) => m.role === 'jefe');
      const unread = s.inside && hasUnread(s.channels);
      return html`<div class="card section-card ${s.myRole ? 'is-mine' : ''}" style="--s:${s.color}" data-open-section="${s.inside ? s.key : ''}">
        <div class="sc-top">
          ${badge(s)}
          <div class="grow">
            <div class="sc-short">${s.short}${unread ? html`<span class="unread-dot" title="Mensajes nuevos"></span>` : ''}</div>
            <b class="sc-name">${s.name}</b>
          </div>
          <span class="pill ${STATE_PILL[s.state.status] || ''}">${s.state.name}</span>
        </div>
        <p class="sc-desc">${s.desc}</p>
        ${s.state.note ? html`<div class="sc-note">${icon('info', 'i-sm')} ${s.state.note}</div>` : ''}
        <div class="sc-people">
          <div class="avatar-stack">${s.members.slice(0, 6).map((m) => avatarImg(m, 28))}${s.members.length > 6 ? html`<span class="more">+${s.members.length - 6}</span>` : ''}</div>
          <span class="dim">${s.members.length ? `${s.members.length} ${s.members.length === 1 ? 'agente' : 'agentes'}` : 'Sin agentes todavía'}${jefes.length ? ` · Jefe: ${jefes.map((j) => j.name).join(', ')}` : ''}</span>
        </div>
        <div class="sc-foot">
          ${s.myRole ? html`<span class="pill pill-c" style="--c:${s.color}">${icon(s.myRole === 'jefe' ? 'star' : 'check', 'i-sm')} ${s.myRole === 'jefe' ? 'Jefe' : 'Miembro'}${s.myCallsign ? ` · ${s.myCallsign}` : ''}</span>`
            : s.requested ? html`<span class="pill pill-info">${icon('clock', 'i-sm')} Solicitud enviada</span>` : ''}
          ${s.pending ? html`<span class="pill pill-warn">${icon('users', 'i-sm')} ${s.pending} ${s.pending === 1 ? 'solicitud' : 'solicitudes'}</span>` : ''}
          <span class="grow"></span>
          ${s.inside ? html`<button class="btn btn-sm btn-primary" data-go-section="${s.key}">${icon('chat', 'i-sm')} Entrar</button>`
            : s.requested ? html`<button class="btn btn-sm btn-ghost" data-cancel-req="${s.key}">Cancelar</button>`
              : html`<button class="btn btn-sm" data-request="${s.key}">${icon('plus', 'i-sm')} Solicitar ingreso</button>`}
        </div>
      </div>`;
    })}</div>`;
}

/** Botones de las tarjetas (se llama desde la vista del canal del cuerpo). */
export function bindSectionsGrid(el, d, ctx, reload) {
  const open = (key) => ctx.go(`policia/seccion/${key}`);
  el.querySelectorAll('[data-go-section]').forEach((b) => { b.onclick = (e) => { e.stopPropagation(); open(b.dataset.goSection); }; });
  el.querySelectorAll('[data-open-section]').forEach((c) => { if (c.dataset.openSection) c.onclick = (e) => { if (!e.target.closest('button')) open(c.dataset.openSection); }; });
  el.querySelectorAll('[data-request]').forEach((b) => { b.onclick = () => requestJoin(d.sections.find((s) => s.key === b.dataset.request), reload); });
  el.querySelectorAll('[data-cancel-req]').forEach((b) => {
    b.onclick = async () => { try { await del(`/corps/sections/${b.dataset.cancelReq}/request`); toast('Solicitud cancelada.', 'success'); await reload(); } catch (e) { toast(e.message, 'danger'); } };
  });
}

function requestJoin(s, reload) {
  modal({
    title: `Entrar en ${s.short}`, iconName: s.icon, color: s.color, submitText: 'Enviar solicitud',
    body: html`<div class="form">
      <p class="muted" style="margin:0">${s.name}: ${s.desc} Le llegará al jefe de la sección y a los mandos.</p>
      <label class="field"><span>Mensaje para el jefe (opcional)</span><input class="input" name="note" maxlength="160" placeholder="Ej: Tengo experiencia en persecuciones y carnet de moto"></label>
    </div>`,
    onSubmit: async (b) => {
      await post(`/corps/sections/${s.key}/request`, { note: b.note });
      toast(`Solicitud enviada a ${s.short}.`, 'success');
      await reload();
    },
  });
}

/* =========================================================
   Página de una sección: canales, chat y miembros
   ========================================================= */
const lastChannel = {}; // sección -> último canal abierto

export async function sectionView(el, params, ctx) {
  const key = params.key;
  let data = null;
  let channelId = null;
  let messages = [];
  let pinned = [];
  let more = false;
  let panel = 'chat'; // en móvil: chat o miembros

  el.innerHTML = loading();

  const loadInfo = async () => {
    data = await api(`/corps/sections/${encodeURIComponent(key)}`);
    if (data.channels.length && !data.channels.some((c) => c.id === channelId)) {
      channelId = (data.channels.find((c) => c.id === lastChannel[key]) || data.channels.find((c) => c.name === 'general') || data.channels[0]).id;
    }
  };
  const loadMessages = async () => {
    if (!channelId) { messages = []; pinned = []; return; }
    const r = await api(`/corps/sections/${encodeURIComponent(key)}/channels/${channelId}/messages`);
    messages = r.messages; pinned = r.pinned; more = r.more;
    if (messages.length) markSeen(channelId, messages[messages.length - 1].id);
    const ch = data.channels.find((c) => c.id === channelId);
    if (ch && messages.length) ch.lastId = Math.max(ch.lastId, messages[messages.length - 1].id);
  };

  const channel = () => data.channels.find((c) => c.id === channelId);

  const draw = () => {
    const s = data.section;
    const me = data.me;
    el.innerHTML = html`
      ${policeTabs('policia/canal')}
      <div class="sec-head" style="--s:${s.color}">
        <button class="icon-btn" id="sec-back" title="Volver a las secciones">${icon('back')}</button>
        ${badge(s, 'sc-badge-lg')}
        <div class="grow" style="min-width:0">
          <div class="sh-kicker">${icon('lock', 'i-sm')} Sección · ${state.config.factions[s.corps]?.short || ''}</div>
          <h1>${s.short} <span>${s.name}</span></h1>
          <p>${s.desc}</p>
        </div>
        <div class="sh-side">
          <span class="pill ${STATE_PILL[s.state.status] || ''}" title="${s.state.by ? `Puesto por ${s.state.by} · ${timeAgo(s.state.at)}` : ''}">${s.state.name}${s.state.note ? ` · ${s.state.note}` : ''}</span>
          ${me.role ? html`<span class="pill pill-c" style="--c:${s.color}">${icon(me.role === 'jefe' ? 'star' : 'radio', 'i-sm')} ${me.callsign || (me.role === 'jefe' ? 'Jefe' : 'Miembro')}</span>` : me.command ? html`<span class="pill pill-gold">${icon('star', 'i-sm')} Mando</span>` : ''}
          <div class="btn-row" style="margin:0">
            ${me.manager ? html`<button class="btn btn-sm btn-gold" id="sec-manage">${icon('wrench', 'i-sm')} Gestionar${data.requests?.length ? html` <span class="count">${data.requests.length}</span>` : ''}</button>` : ''}
            ${me.role ? html`<button class="btn btn-sm btn-ghost" id="sec-leave">${icon('door', 'i-sm')} Salir</button>` : ''}
          </div>
        </div>
      </div>
      ${me.inside ? insideHtml() : outsideHtml()}`;
    bind();
    scrollDown();
  };

  const membersHtml = () => html`
    <div class="sec-members">
      <div class="sm-title">${icon('users', 'i-sm')} Miembros <span class="dim">${data.members.length}</span></div>
      ${data.members.length ? data.members.map((m) => html`<div class="sm-row ${m.online ? 'is-online' : ''}" title="${m.job.rankName}">
        <div class="uc-photo">${avatarImg(m, 30)}<span class="online-dot ${m.online ? 'on' : ''}"></span></div>
        <div class="grow"><b>${m.name}${m.role === 'jefe' ? html` ${icon('star', 'i-sm star-gold')}` : ''}</b><span>${m.callsign || m.job.rankName}</span></div>
        ${m.duty !== 'fuera' ? html`<span class="duty-dot duty-${m.duty}" title="${DUTY[m.duty] || ''}"></span>` : ''}
      </div>`) : html`<p class="hint" style="margin:6px 0">Aún no hay nadie en la sección.</p>`}
    </div>`;

  const outsideHtml = () => html`
    <div class="grid grid-2">
      <div class="card">
        <div class="card-head"><h2>${icon('lock')} Canales privados</h2></div>
        <p class="muted" style="margin-top:0">Los canales de ${data.section.short} solo los ven sus miembros y los mandos del cuerpo.</p>
        ${data.requested
          ? html`<div class="form-info">${icon('clock')} Has pedido entrar. Te avisaremos cuando el jefe de la sección responda.</div><button class="btn btn-ghost mt" id="sec-cancel-req">Cancelar solicitud</button>`
          : html`<button class="btn btn-primary" id="sec-request">${icon('plus')} Solicitar ingreso</button>`}
      </div>
      <div class="card">${membersHtml()}</div>
    </div>`;

  const insideHtml = () => {
    const ch = channel();
    const me = data.me;
    const canWrite = ch && (!ch.readonly || me.manager);
    return html`
      <div class="mobile-switch">
        <button class="${panel === 'chat' ? 'active' : ''}" data-panel="chat">${icon('chat', 'i-sm')} Chat</button>
        <button class="${panel === 'members' ? 'active' : ''}" data-panel="members">${icon('users', 'i-sm')} Miembros (${data.members.length})</button>
      </div>
      <div class="sec-layout panel-${panel}" style="--s:${data.section.color}">
        <aside class="card sec-channels">
          <div class="sm-title">${icon('hash', 'i-sm')} Canales</div>
          <div class="ch-list">${data.channels.map((c) => html`
            <button class="ch-item ${c.id === channelId ? 'active' : ''} ${c.lastId > seenOf(c.id) && c.id !== channelId ? 'unread' : ''}" data-channel="${c.id}" title="${c.topic}">
              ${icon(c.readonly ? 'megaphone' : 'hash', 'i-sm')}<span>${c.name}</span>${c.lastId > seenOf(c.id) && c.id !== channelId ? html`<i class="unread-dot"></i>` : ''}
            </button>`)}</div>
          ${me.manager ? html`<button class="btn btn-sm btn-ghost ch-new" id="ch-new">${icon('plus', 'i-sm')} Nuevo canal</button>` : ''}
        </aside>
        <section class="card sec-chat">
          <div class="chat-head">
            <div class="grow" style="min-width:0"><b>${icon(ch?.readonly ? 'megaphone' : 'hash', 'i-sm')} ${ch?.name || ''}</b><span>${ch?.topic || ''}</span></div>
            ${me.manager && ch ? html`<button class="icon-btn" id="ch-edit" title="Editar canal">${icon('wrench')}</button>` : ''}
          </div>
          ${pinned.length ? html`<div class="chat-pinned">${icon('pin', 'i-sm')} <div class="grow">${pinned.slice(0, 2).map((p) => html`<div><b>${p.author.name}:</b> ${p.body}</div>`)}</div>${pinned.length > 2 ? html`<span class="dim">+${pinned.length - 2}</span>` : ''}</div>` : ''}
          <div class="chat-scroll" id="chat-scroll">
            ${more ? html`<button class="btn btn-sm btn-ghost chat-more" id="chat-more">Cargar mensajes anteriores</button>` : ''}
            ${messages.length ? messagesHtml() : html`<div class="chat-empty">${icon(ch?.readonly ? 'megaphone' : 'chat')}<b>Bienvenido a #${ch?.name || ''}</b><span>${ch?.readonly ? 'Aquí el jefe de la sección y los mandos publican las órdenes y avisos.' : 'Sé el primero en escribir. Puedes mencionar con @Nombre o @indicativo.'}</span></div>`}
          </div>
          ${canWrite ? html`<form class="chat-compose" id="chat-form">
            <textarea class="input" name="body" rows="1" maxlength="800" placeholder="Escribe en #${ch?.name || ''}${ch?.readonly ? ' (aviso para toda la sección)' : ''}…"></textarea>
            <button type="submit" class="btn btn-primary" title="Enviar (Intro)">${icon('send')}</button>
          </form>` : ch ? html`<div class="chat-readonly">${icon('lock', 'i-sm')} En #${ch.name} solo escriben el jefe de la sección y los mandos.</div>` : ''}
        </section>
        <aside class="card sec-side">${membersHtml()}</aside>
      </div>`;
  };

  const messagesHtml = () => {
    const out = [];
    let prev = null;
    for (const m of messages) {
      const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
      if (newDay) out.push(html`<div class="chat-day"><span>${dayLabel(m.createdAt)}</span></div>`);
      const grouped = !newDay && prev && prev.author.id === m.author.id && m.createdAt - prev.createdAt < 5 * 60000;
      const canDel = m.author.id === state.me.id || data.me.manager;
      const mention = m.author.id !== state.me.id && mentionsMe(m.body, data.me.callsign);
      out.push(html`<div class="msg ${grouped ? 'grouped' : ''} ${m.pinned ? 'is-pinned' : ''} ${mention ? 'is-mention' : ''}" data-msg="${m.id}">
        ${grouped ? html`<span class="msg-time-side">${hhmm(m.createdAt)}</span>` : avatarImg(m.author, 38)}
        <div class="msg-main">
          ${grouped ? '' : html`<div class="msg-head">
            <b>${m.author.name}</b>
            ${m.author.callsign ? html`<span class="callsign">${m.author.callsign}</span>` : ''}
            ${m.author.jefe ? html`<span class="tag tag-gold">JEFE</span>` : m.author.command ? html`<span class="tag">MANDO</span>` : ''}
            <span class="msg-time">${m.author.rankName} · ${hhmm(m.createdAt)}</span>
          </div>`}
          <div class="msg-body">${bodyHtml(m.body)}</div>
        </div>
        <div class="msg-tools">
          ${data.me.manager ? html`<button data-pin-msg="${m.id}" data-v="${m.pinned ? '0' : '1'}" title="${m.pinned ? 'Desfijar' : 'Fijar arriba'}">${icon('pin', 'i-sm')}</button>` : ''}
          ${canDel ? html`<button data-del-msg="${m.id}" title="Borrar">${icon('trash', 'i-sm')}</button>` : ''}
        </div>
      </div>`);
      prev = m;
    }
    return out;
  };

  const scrollDown = () => { const sc = el.querySelector('#chat-scroll'); if (sc) sc.scrollTop = sc.scrollHeight; };
  const reload = async () => { await loadInfo(); await loadMessages(); draw(); };
  const act = async (fn, ok) => { try { await fn(); if (ok) toast(ok, 'success'); await reload(); } catch (e) { toast(e.message, 'danger'); } };

  const bind = () => {
    el.querySelector('#sec-back').onclick = () => { sessionStorage.setItem('crp_corps_tab', 'secciones'); ctx.go('policia/canal'); };
    el.querySelector('#sec-request')?.addEventListener('click', () => requestJoin(data.section, reload));
    el.querySelector('#sec-cancel-req')?.addEventListener('click', () => act(() => del(`/corps/sections/${key}/request`), 'Solicitud cancelada.'));
    el.querySelector('#sec-leave')?.addEventListener('click', async () => {
      if (!await confirmDialog({ title: `Salir de ${data.section.short}`, message: 'Dejarás de ver sus canales. Para volver tendrás que pedir entrar otra vez.', confirmText: 'Salir', danger: true, iconName: 'door' })) return;
      try { await del(`/corps/sections/${key}/members/${encodeURIComponent(state.me.id)}`); toast(`Has salido de ${data.section.short}.`, 'success'); sessionStorage.setItem('crp_corps_tab', 'secciones'); ctx.go('policia/canal'); } catch (e) { toast(e.message, 'danger'); }
    });
    el.querySelector('#sec-manage')?.addEventListener('click', () => manageSection(data, reload));
    el.querySelectorAll('[data-panel]').forEach((b) => { b.onclick = () => { panel = b.dataset.panel; draw(); }; });
    el.querySelectorAll('[data-channel]').forEach((b) => {
      b.onclick = async () => { channelId = lastChannel[key] = Number(b.dataset.channel); panel = 'chat'; await loadMessages(); draw(); el.querySelector('#chat-form textarea')?.focus(); };
    });
    el.querySelector('#ch-new')?.addEventListener('click', () => channelForm(data, null, async (id) => { if (id) channelId = lastChannel[key] = id; await reload(); }));
    el.querySelector('#ch-edit')?.addEventListener('click', () => channelForm(data, channel(), reload));
    el.querySelector('#chat-more')?.addEventListener('click', async () => {
      const r = await api(`/corps/sections/${encodeURIComponent(key)}/channels/${channelId}/messages?before=${messages[0]?.id || ''}`);
      messages = [...r.messages, ...messages]; more = r.more;
      const sc = el.querySelector('#chat-scroll'); const h = sc.scrollHeight;
      draw();
      const sc2 = el.querySelector('#chat-scroll'); sc2.scrollTop = sc2.scrollHeight - h;
    });
    el.querySelectorAll('[data-del-msg]').forEach((b) => {
      b.onclick = async () => {
        if (!await confirmDialog({ title: 'Borrar mensaje', message: 'Se borrará para toda la sección.', confirmText: 'Borrar', danger: true, iconName: 'trash' })) return;
        act(() => del(`/corps/sections/${key}/messages/${b.dataset.delMsg}`));
      };
    });
    el.querySelectorAll('[data-pin-msg]').forEach((b) => { b.onclick = () => act(() => post(`/corps/sections/${key}/messages/${b.dataset.pinMsg}/pin`, { pinned: b.dataset.v === '1' }), b.dataset.v === '1' ? 'Mensaje fijado arriba.' : 'Mensaje desfijado.'); });
    const form = el.querySelector('#chat-form');
    if (form) {
      const ta = form.body;
      const grow = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 140)}px`; };
      ta.addEventListener('input', grow);
      ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
      form.onsubmit = async (e) => {
        e.preventDefault();
        const body = ta.value.trim();
        if (!body) return;
        ta.value = ''; grow();
        try {
          const r = await post(`/corps/sections/${key}/channels/${channelId}/messages`, { body });
          if (!messages.some((m) => m.id === r.message.id)) messages.push(r.message);
          markSeen(channelId, r.message.id);
          draw();
          el.querySelector('#chat-form textarea')?.focus();
        } catch (ex) { ta.value = body; toast(ex.message, 'danger'); }
      };
    }
  };

  try {
    await loadInfo();
    await loadMessages();
  } catch (e) {
    el.innerHTML = html`${policeBanner()}${policeTabs('policia/canal')}<div class="card">${emptyState('lock', 'No se puede abrir', e.message)}</div>`;
    return;
  }
  draw();

  ctx.onEvent = async (type, d) => {
    if (d?.section !== key) return;
    if (type === 'section:msg') {
      if (d.message && d.message.channelId === channelId) {
        if (!messages.some((m) => m.id === d.message.id)) {
          const sc = el.querySelector('#chat-scroll');
          const atBottom = !sc || sc.scrollHeight - sc.scrollTop - sc.clientHeight < 120;
          messages.push(d.message);
          markSeen(channelId, d.message.id);
          const ta = el.querySelector('#chat-form textarea');
          const draft = ta?.value || ''; const focused = document.activeElement === ta;
          draw();
          const ta2 = el.querySelector('#chat-form textarea');
          if (ta2) { ta2.value = draft; if (focused) ta2.focus(); }
          if (!atBottom) { /* draw() baja del todo: se queda así para ver el mensaje nuevo */ }
        }
      } else if (d.message) {
        const ch = data.channels.find((c) => c.id === d.message.channelId);
        if (ch) { ch.lastId = Math.max(ch.lastId, d.message.id); keepDraft(draw); }
      } else if (d.channelId === channelId) {
        await loadMessages(); keepDraft(draw);
      }
    } else if (type === 'section:update') {
      await loadInfo(); keepDraft(draw);
    }
  };

  function keepDraft(fn) {
    const ta = el.querySelector('#chat-form textarea');
    const draft = ta?.value || ''; const focused = document.activeElement === ta;
    fn();
    const ta2 = el.querySelector('#chat-form textarea');
    if (ta2) { ta2.value = draft; if (focused) ta2.focus(); }
  }
}

/* =========================================================
   Canales: crear y editar (jefe de sección y mandos)
   ========================================================= */
function channelForm(data, ch, after) {
  const key = data.section.key;
  modal({
    title: ch ? `Editar #${ch.name}` : 'Nuevo canal', iconName: 'hash', color: data.section.color, submitText: ch ? 'Guardar' : 'Crear canal',
    body: html`<div class="form">
      <label class="field"><span>Nombre</span><input class="input" name="name" maxlength="24" required placeholder="Ej: patrullas-noche" value="${ch?.name || ''}"></label>
      <label class="field"><span>Descripción (opcional)</span><input class="input" name="topic" maxlength="80" placeholder="Para qué es este canal" value="${ch?.topic || ''}"></label>
      <label class="check"><input type="checkbox" name="readonly" ${ch?.readonly ? 'checked' : ''}> ${icon('megaphone', 'i-sm')} Canal de avisos: solo escriben el jefe y los mandos</label>
      ${ch ? html`<div class="danger-zone"><div class="grow"><b>Borrar canal</b><span>Se borran también todos sus mensajes.</span></div><button type="button" class="btn btn-solid-danger" id="ch-del">${icon('trash')} Borrar</button></div>` : ''}
    </div>`,
    onOpen: (form, close) => {
      form.querySelector('#ch-del')?.addEventListener('click', async () => {
        if (!await confirmDialog({ title: `Borrar #${ch.name}`, message: 'Se borrará el canal con todos sus mensajes. No se puede deshacer.', confirmText: 'Borrar canal', danger: true, iconName: 'trash' })) return;
        try { await del(`/corps/sections/${key}/channels/${ch.id}`); toast(`Canal #${ch.name} borrado.`, 'success'); close(); await after(); } catch (e) { toast(e.message, 'danger'); }
      });
    },
    onSubmit: async (b, form) => {
      const body = { name: b.name, topic: b.topic, readonly: !!form.querySelector('[name=readonly]').checked };
      if (ch) { await post(`/corps/sections/${key}/channels/${ch.id}`, body); toast('Canal guardado.', 'success'); await after(); } else {
        const r = await post(`/corps/sections/${key}/channels`, body);
        toast('Canal creado.', 'success');
        await after(r.id);
      }
    },
  });
}

/* =========================================================
   Gestionar la sección: miembros, solicitudes y estado
   ========================================================= */
function manageSection(data, reload) {
  const s = data.section;
  const key = s.key;
  let tab = data.requests?.length ? 'solicitudes' : 'miembros';
  modal({
    title: `Gestionar ${s.short}`, iconName: 'wrench', color: s.color, wide: true, footer: false,
    body: html`<div id="mg"></div>`,
    onOpen: (form, close) => {
      const box = form.querySelector('#mg');
      const refresh = async (msg) => {
        if (msg) toast(msg, 'success');
        Object.assign(data, await api(`/corps/sections/${encodeURIComponent(key)}`));
        render();
        reload();
      };
      const run = async (fn, msg) => { try { await fn(); await refresh(msg); } catch (e) { toast(e.message, 'danger'); } };
      const render = () => {
        const reqs = data.requests || [];
        box.innerHTML = html`
          <div class="tabs">${[['miembros', 'users', 'Miembros', data.members.length], ['solicitudes', 'clock', 'Solicitudes', reqs.length], ['estado', 'radio', 'Estado', 0]].map(([k, ic, label, n]) => html`
            <button type="button" class="tab ${tab === k ? 'active' : ''}" data-mtab="${k}">${icon(ic)} ${label}${n ? html`<span class="count" style="background:var(--line-2)">${n}</span>` : ''}</button>`)}</div>
          ${tab === 'miembros' ? html`
            <div class="card" style="padding:14px">
              <div class="sm-title">${icon('plus', 'i-sm')} Añadir agente de ${state.config.factions[s.corps]?.short || ''}</div>
              <div class="flex wrap" style="gap:8px">
                <select class="input grow" name="addUser" style="min-width:200px"><option value="">Elige un agente…</option>${(data.agents || []).map((a) => html`<option value="${a.id}">${a.name} · ${a.job.rankName}</option>`)}</select>
                <input class="input" name="addCallsign" maxlength="14" placeholder="${data.nextCallsign || 'Indicativo'}" style="width:130px" title="Indicativo (si lo dejas vacío se pone ${data.nextCallsign || 'uno libre'})">
                ${data.me.command ? html`<select class="input" name="addRole" style="width:auto"><option value="miembro">Miembro</option><option value="jefe">Jefe</option></select>` : ''}
                <button type="button" class="btn btn-primary" id="mg-add">${icon('plus')} Añadir</button>
              </div>
            </div>
            <div class="list mt">${data.members.length ? data.members.map((m) => html`<div class="person-row">
              <div class="uc-photo">${avatarImg(m, 36)}<span class="online-dot ${m.online ? 'on' : ''}"></span></div>
              <div class="grow"><b>${m.name}${m.role === 'jefe' ? html` <span class="tag tag-gold">JEFE</span>` : ''}</b><span>${m.job.rankName}</span></div>
              <input class="input input-sm callsign-input" data-callsign="${m.id}" value="${m.callsign}" maxlength="14" title="Indicativo (pulsa Intro para guardar)">
              ${data.me.command ? html`<button type="button" class="btn btn-sm" data-role="${m.id}" data-v="${m.role === 'jefe' ? 'miembro' : 'jefe'}">${icon('star', 'i-sm')} ${m.role === 'jefe' ? 'Quitar jefe' : 'Hacer jefe'}</button>` : ''}
              ${m.role !== 'jefe' || data.me.command ? html`<button type="button" class="btn btn-sm btn-danger" data-kick="${m.id}" title="Sacar de la sección">${icon('x', 'i-sm')}</button>` : ''}
            </div>`) : emptyState('users', 'Sin miembros', 'Añade agentes o acepta solicitudes.')}</div>
            <p class="hint">El indicativo es el nombre por radio (ej: ${s.short}-01). Lo ven todos en el chat y en la plantilla. ${data.me.command ? '' : 'Solo los mandos pueden nombrar jefes.'}</p>`
          : tab === 'solicitudes' ? html`<div class="list">${reqs.length ? reqs.map((r) => html`<div class="person-row">
              ${avatarImg(r, 36)}
              <div class="grow"><b>${r.name}</b><span>${r.job.rankName} · ${timeAgo(r.at)}${r.note ? ` · «${r.note}»` : ''}</span></div>
              <button type="button" class="btn btn-sm btn-ok" data-accept="${r.id}">${icon('check', 'i-sm')} Aceptar</button>
              <button type="button" class="btn btn-sm btn-ghost" data-reject="${r.id}">Rechazar</button>
            </div>`) : emptyState('clock', 'Sin solicitudes', 'Cuando alguien pida entrar, aparecerá aquí.')}</div>`
          : html`<div class="form">
              <div class="faction-pick">${Object.entries(data.states).map(([k, label]) => html`<label><input type="radio" name="st" value="${k}" ${s.state.status === k ? 'checked' : ''}><span>${label}</span></label>`)}</div>
              <label class="field"><span>Nota (opcional)</span><input class="input" name="stNote" maxlength="80" placeholder="Ej: Dispositivo en el puerto hasta las 23:00" value="${s.state.note || ''}"></label>
              <div><button type="button" class="btn btn-primary" id="mg-state">${icon('check')} Guardar estado</button></div>
              <p class="hint" style="margin:0">Todo el cuerpo ve el estado de la sección en su tarjeta.</p>
            </div>`}`;
        box.querySelectorAll('[data-mtab]').forEach((b) => { b.onclick = () => { tab = b.dataset.mtab; render(); }; });
        box.querySelector('#mg-add')?.addEventListener('click', () => {
          const userId = box.querySelector('[name=addUser]').value;
          if (!userId) return toast('Elige un agente.', 'warning');
          const role = box.querySelector('[name=addRole]')?.value || 'miembro';
          run(() => post(`/corps/sections/${key}/members`, { userId, role, callsign: box.querySelector('[name=addCallsign]').value }), 'Agente añadido a la sección.');
        });
        box.querySelectorAll('[data-callsign]').forEach((i) => {
          i.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); run(() => post(`/corps/sections/${key}/members/${encodeURIComponent(i.dataset.callsign)}`, { callsign: i.value }), 'Indicativo guardado.'); } };
          i.onchange = () => run(() => post(`/corps/sections/${key}/members/${encodeURIComponent(i.dataset.callsign)}`, { callsign: i.value }), 'Indicativo guardado.');
        });
        box.querySelectorAll('[data-role]').forEach((b) => { b.onclick = () => run(() => post(`/corps/sections/${key}/members/${encodeURIComponent(b.dataset.role)}`, { role: b.dataset.v }), b.dataset.v === 'jefe' ? 'Nuevo jefe de sección.' : 'Ya no es jefe.'); });
        box.querySelectorAll('[data-kick]').forEach((b) => {
          b.onclick = async () => {
            const m = data.members.find((x) => x.id === b.dataset.kick);
            if (!await confirmDialog({ title: `Sacar de ${s.short}`, message: `${m.name} dejará de ver los canales de la sección.`, confirmText: 'Sacar', danger: true, iconName: 'x' })) return;
            run(() => del(`/corps/sections/${key}/members/${encodeURIComponent(m.id)}`), `${m.name} ya no está en ${s.short}.`);
          };
        });
        box.querySelectorAll('[data-accept]').forEach((b) => { b.onclick = () => run(() => post(`/corps/sections/${key}/requests/${encodeURIComponent(b.dataset.accept)}`, { accept: true }), 'Solicitud aceptada.'); });
        box.querySelectorAll('[data-reject]').forEach((b) => { b.onclick = () => run(() => post(`/corps/sections/${key}/requests/${encodeURIComponent(b.dataset.reject)}`, { accept: false }), 'Solicitud rechazada.'); });
        box.querySelector('#mg-state')?.addEventListener('click', () => {
          const status = box.querySelector('[name=st]:checked')?.value;
          run(() => post(`/corps/sections/${key}/state`, { status, note: box.querySelector('[name=stNote]').value }), 'Estado de la sección actualizado.');
        });
      };
      render();
      void close;
    },
  });
}
