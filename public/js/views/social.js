// Teléfono de la tablet: mensajes privados entre ciudadanos y tablón de anuncios.
import { state, api, post } from '../api.js';
import { html, raw, icon, money, toast, emptyState, loading, modal, confirmDialog, debounce, timeAgo } from '../ui.js';

const hhmm = (t) => new Date(t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
const dayLabel = (t) => {
  const d = new Date(t), now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Hoy';
  if (d.toDateString() === new Date(Date.now() - 864e5).toDateString()) return 'Ayer';
  return d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
};
const para = (t) => raw(String(html`${t}`).replace(/\n/g, '<br>'));

/* =========================================================
   Mensajes
   ========================================================= */
export async function messagesView(el, { id } = {}, ctx) {
  let list = null, chat = null, term = '', results = null;
  const loadList = async () => { list = await api('/messages'); };
  const loadChat = async () => { chat = id ? await api(`/messages/${encodeURIComponent(id)}`) : null; };
  el.innerHTML = loading();
  await Promise.all([loadList(), loadChat()]);
  if (chat) { await loadList(); }

  const convo = (c) => html`<a class="msg-conv ${c.person.id === id ? 'active' : ''}" href="#/mensajes/${c.person.id}">
    <img class="avatar" src="${c.person.avatar}" alt="" referrerpolicy="no-referrer">
    <div class="grow mc-main">
      <div class="mc-top"><b>${c.person.name}</b><span>${timeAgo(c.last.at)}</span></div>
      <div class="mc-last">${c.last.mine ? html`<span class="tick ${c.last.read ? 'read' : ''}">${icon('check', 'i-sm')}</span>` : ''}${c.last.body}</div>
    </div>
    ${c.unread ? html`<span class="mc-badge">${c.unread}</span>` : ''}
  </a>`;

  const thread = () => {
    if (!chat) {
      return html`<div class="msg-empty">
        <div class="me-phone">${icon('message')}</div>
        <b>Tu teléfono</b>
        <span>Tu número es <b class="mono">${list.me.phone}</b>. Busca a alguien por su nombre, DNI o número para escribirle.</span>
      </div>`;
    }
    let lastDay = '';
    return html`<div class="msg-thread-head">
        <a class="icon-btn msg-back" href="#/mensajes">${icon('back')}</a>
        <img class="avatar" src="${chat.person.avatar}" alt="" referrerpolicy="no-referrer">
        <div class="grow"><b>${chat.person.name}</b><span class="mono">${chat.person.phone}</span></div>
      </div>
      <div class="msg-scroll" id="msg-scroll">
        ${chat.messages.length ? chat.messages.map((m) => {
          const day = dayLabel(m.at);
          const sep = day !== lastDay ? html`<div class="msg-day"><span>${day}</span></div>` : '';
          lastDay = day;
          return html`${sep}<div class="bubble ${m.mine ? 'mine' : ''}"><div class="b-body">${para(m.body)}</div><div class="b-meta">${hhmm(m.at)}${m.mine ? html`<span class="tick ${m.read ? 'read' : ''}">${icon('check', 'i-sm')}${icon('check', 'i-sm')}</span>` : ''}</div></div>`;
        }) : html`<div class="msg-day"><span>Empieza la conversación con ${chat.person.name.split(' ')[0]}</span></div>`}
      </div>
      <form class="msg-compose" id="msg-form" autocomplete="off">
        <textarea class="input" name="body" rows="1" maxlength="1000" placeholder="Escribe un mensaje..." required></textarea>
        <button class="btn btn-primary msg-send" aria-label="Enviar">${icon('send')}</button>
      </form>`;
  };

  const draw = () => {
    el.innerHTML = html`
      <div class="msg-app ${chat ? 'has-chat' : ''}">
        <aside class="msg-side">
          <div class="msg-side-head">
            <div><b>Mensajes</b><span class="mono">${list.me.phone}</span></div>
          </div>
          <div class="input-icon msg-search">${icon('search')}<input class="input" id="msg-q" placeholder="Nombre, DNI o teléfono..." value="${term}"></div>
          <div class="msg-list" id="msg-list">${sideList()}</div>
        </aside>
        <section class="msg-main">${thread()}</section>
      </div>`;
    bind();
  };
  const sideList = () => {
    if (results) {
      return results.length ? html`<div class="msg-sec">Resultados</div>${results.map((p) => html`<a class="msg-conv" href="#/mensajes/${p.id}">
        <img class="avatar" src="${p.avatar}" alt="" referrerpolicy="no-referrer"><div class="grow mc-main"><div class="mc-top"><b>${p.name}</b></div><div class="mc-last mono">${p.phone}</div></div>${icon('chevron', 'i-sm')}</a>`)}`
        : html`<div class="msg-none">Nadie con ese nombre, DNI o número.</div>`;
    }
    return list.conversations.length ? list.conversations.map(convo) : html`<div class="msg-none">${icon('message')}<br>Aún no tienes conversaciones.<br>Busca a alguien arriba.</div>`;
  };
  const scrollDown = () => { const s = el.querySelector('#msg-scroll'); if (s) s.scrollTop = s.scrollHeight; };
  const bind = () => {
    const q = el.querySelector('#msg-q');
    q.addEventListener('input', debounce(async () => {
      term = q.value.trim();
      results = term.length >= 2 ? await api(`/messages/search?q=${encodeURIComponent(term)}`) : null;
      el.querySelector('#msg-list').innerHTML = String(sideList());
    }, 250));
    const form = el.querySelector('#msg-form');
    if (form) {
      const ta = form.body;
      const grow = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 140)}px`; };
      ta.addEventListener('input', grow);
      ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
      form.onsubmit = async (e) => {
        e.preventDefault();
        const body = ta.value.trim();
        if (!body) return;
        ta.value = ''; grow();
        try {
          const m = await post(`/messages/${encodeURIComponent(id)}`, { body });
          chat.messages.push(m);
          await loadList();
          draw(); el.querySelector('#msg-form textarea')?.focus();
        } catch (ex) { toast(ex.message, 'danger'); ta.value = body; }
      };
      setTimeout(() => ta.focus(), 50);
    }
    scrollDown();
  };
  draw();
  ctx.onEvent = async (type, d) => {
    if (type === 'msg:new' || type === 'msg:read') {
      const typing = el.querySelector('#msg-form textarea')?.value || '';
      if (id && (d.from?.id === id || d.by === id)) await loadChat();
      await loadList();
      draw();
      const ta = el.querySelector('#msg-form textarea'); if (ta && typing) { ta.value = typing; ta.focus(); }
    }
  };
}

/* =========================================================
   Anuncios
   ========================================================= */
const A = () => state.config.ads;
const cat = (k) => A().categories[k] || { name: k, icon: 'megaphone', color: '#94a3b8' };
const filter = { cat: '', q: '', mine: false };

export async function adsView(el, _p, ctx) {
  el.innerHTML = html`
    <div class="page-head"><div><h1>Anuncios</h1><p>El tablón de ${state.config.serverName}: compra, vende, busca trabajo o monta un evento</p></div>
      <button class="btn btn-primary" id="ad-new">${icon('plus')} Poner un anuncio</button></div>
    <div class="flex wrap mb" style="gap:10px"><div class="input-icon grow">${icon('search')}<input class="input" id="ad-q" placeholder="Buscar anuncios..." value="${filter.q}"></div></div>
    <div class="chips mb" id="ad-cats"></div>
    <div id="ad-list">${loading()}</div>`;
  const list = el.querySelector('#ad-list');
  let data = null, gen = 0;
  const load = async () => {
    const my = ++gen;
    const qs = new URLSearchParams({ cat: filter.cat, q: filter.q, ...(filter.mine ? { mine: '1' } : {}) });
    data = await api(`/ads?${qs}`);
    if (my !== gen) return;
    const total = Object.values(data.counts).reduce((a, b) => a + b, 0);
    el.querySelector('#ad-cats').innerHTML = String(html`
      <button class="chip ${!filter.cat && !filter.mine ? 'on' : ''}" data-c="">${icon('grid', 'i-sm')} Todos <em>${total}</em></button>
      ${Object.entries(A().categories).map(([k, v]) => html`<button class="chip ${filter.cat === k ? 'on' : ''}" data-c="${k}" style="--c:${v.color}">${icon(v.icon, 'i-sm')} ${v.name}${data.counts[k] ? html` <em>${data.counts[k]}</em>` : ''}</button>`)}
      <button class="chip ${filter.mine ? 'on' : ''}" data-c="__mine">${icon('user', 'i-sm')} Mis anuncios <em>${data.mine}</em></button>`);
    el.querySelectorAll('#ad-cats [data-c]').forEach((b) => { b.onclick = () => {
      if (b.dataset.c === '__mine') { filter.mine = !filter.mine; filter.cat = ''; } else { filter.cat = b.dataset.c; filter.mine = false; }
      load();
    }; });
    list.innerHTML = String(data.ads.length ? html`<div class="ad-grid">${data.ads.map(adCard)}</div>`
      : emptyState('megaphone', filter.q || filter.cat || filter.mine ? 'Sin anuncios aquí' : 'El tablón está vacío', 'Sé el primero en poner un anuncio.'));
    bind();
  };
  const adCard = (a) => {
    const c = cat(a.category);
    return html`<article class="ad-card" style="--c:${c.color}">
      <div class="ad-top"><span class="ad-cat">${icon(c.icon, 'i-sm')} ${c.name}</span><span class="muted">${timeAgo(a.createdAt)}</span></div>
      <h3>${a.title}</h3>
      ${a.price != null ? html`<div class="ad-price">${a.price === 0 ? 'Gratis' : money(a.price)}</div>` : ''}
      <p>${para(a.body)}</p>
      <div class="ad-foot">
        ${a.author ? html`<img class="avatar" src="${a.author.avatar}" alt="" referrerpolicy="no-referrer"><div class="grow"><b>${a.author.name}</b>${a.author.phone ? html`<span class="mono">${icon('phone', 'i-sm')} ${a.author.phone}</span>` : ''}</div>` : '<div class="grow"></div>'}
        <button class="ad-like ${a.liked ? 'on' : ''}" data-like="${a.id}" title="Me gusta">${icon('heart', 'i-sm')} ${a.likes || ''}</button>
        ${a.author && !a.mine ? html`<a class="btn btn-sm" href="#/mensajes/${a.author.id}">${icon('message', 'i-sm')} Escribir</a>` : ''}
        ${a.canDelete ? html`<button class="icon-btn" data-del="${a.id}" title="Borrar">${icon('trash')}</button>` : ''}
      </div>
    </article>`;
  };
  const bind = () => {
    list.querySelectorAll('[data-like]').forEach((b) => { b.onclick = async () => {
      try { const a = await post(`/ads/${b.dataset.like}/like`); b.classList.toggle('on', a.liked); b.innerHTML = String(html`${icon('heart', 'i-sm')} ${a.likes || ''}`); } catch (e) { toast(e.message, 'danger'); }
    }; });
    list.querySelectorAll('[data-del]').forEach((b) => { b.onclick = async () => {
      if (!await confirmDialog({ title: 'Borrar anuncio', message: '¿Quitar este anuncio del tablón?', confirmText: 'Borrar', danger: true, iconName: 'trash' })) return;
      try { await post(`/ads/${b.dataset.del}/delete`); toast('Anuncio borrado', 'success'); load(); } catch (e) { toast(e.message, 'danger'); }
    }; });
  };
  el.querySelector('#ad-q').addEventListener('input', debounce((e) => { filter.q = e.target.value.trim(); load(); }, 250));
  el.querySelector('#ad-new').onclick = () => modal({
    title: 'Poner un anuncio', iconName: 'megaphone', color: '#ec4899', submitText: 'Publicar anuncio', wide: true,
    body: html`
      <div class="field"><span>Categoría</span><div class="ad-pick">${Object.entries(A().categories).map(([k, v], i) => html`<label><input type="radio" name="category" value="${k}" ${i === 0 ? 'checked' : ''}><div style="--c:${v.color}">${icon(v.icon)}<span>${v.name}</span></div></label>`)}</div></div>
      <div class="grid grid-2" style="gap:12px">
        <label class="field"><span>Título</span><input class="input" name="title" maxlength="70" required placeholder="Ej: Vendo Seat León negro"></label>
        <label class="field"><span>Precio en € <em class="muted">(opcional)</em></span><input class="input" name="price" type="number" min="0" placeholder="Vacío si no aplica"></label>
      </div>
      <label class="field"><span>Descripción</span><textarea class="input" name="body" rows="4" maxlength="800" required placeholder="Cuenta los detalles, dónde quedar, horarios..."></textarea></label>
      <label class="check-row"><input type="checkbox" name="showPhone" checked> Mostrar mi número de teléfono (${state.me.phone})</label>
      <p class="hint" style="margin:0">El anuncio dura ${A().days} días. Puedes tener ${A().maxActive} a la vez.</p>`,
    onSubmit: async (d) => { await post('/ads', d); toast('¡Anuncio publicado!', 'success', { iconName: 'megaphone' }); filter.cat = ''; filter.mine = false; await load(); },
  });
  await load();
  ctx.onEvent = null;
}
