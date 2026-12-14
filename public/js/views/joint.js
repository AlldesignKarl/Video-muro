// Radio conjunta: policía, bomberos, sanitarios y grúa se piden ayuda entre ellos.
import { state, api, post, del } from '../api.js';
import { html, raw, esc, icon, toast, timeAgo, dateTime, emptyState, loading, confirmDialog } from '../ui.js';
import { SERVICE_ICON, zoneBanner, zoneEnd, tabs, dutyPill } from './common.js';
import { manualCommand } from './erlc.js';

const COLOR = '#14b8a6';
const STATUS = {
  pendiente: ['Esperando respuesta', 'pill-danger'],
  en_camino: ['En camino', 'pill-warn'],
  resuelta: ['Resuelta', 'pill-ok'],
};
const myService = () => state.config.factions[state.me.job.faction]?.service || null;

function svc(key) {
  const s = state.config.services[key] || { name: key, color: '#7c9bff' };
  return { ...s, icon: SERVICE_ICON[key] || 'radio' };
}

function requestCard(r) {
  const to = svc(r.target);
  const [stLabel, stCls] = STATUS[r.status] || [r.status, ''];
  const mineSvc = myService() === r.target;
  const going = r.responders.some((x) => x.id === state.me.id);
  const canClose = r.status !== 'resuelta' && (r.from.id === state.me.id || mineSvc);
  return html`<div class="alert-card joint-card ${r.status === 'resuelta' ? 'cerrada' : 'pendiente'} ${r.urgent && r.status !== 'resuelta' ? 'is-urgent' : ''}" style="--c:${to.color}">
    <div class="alert-top">
      <span class="pill pill-c" style="--c:${r.from.color}">${icon(r.fromService ? SERVICE_ICON[r.fromService] : 'user')} ${r.from.short}</span>
      ${icon('chevron', 'i-sm')}
      <span class="pill pill-c" style="--c:${to.color}">${icon(to.icon)} ${to.name}</span>
      ${r.urgent ? html`<span class="pill pill-danger ${r.status !== 'resuelta' ? 'pulse-red' : ''}">${icon('alert')} Urgente</span>` : ''}
      <span class="pill ${stCls}">${stLabel}</span>
      <span class="time" title="${dateTime(r.createdAt)}">${icon('clock', 'i-sm')} ${timeAgo(r.createdAt)}</span>
    </div>
    <div class="alert-msg"><b>${r.kind}</b>${r.message ? html` — ${r.message}` : ''}</div>
    <div class="alert-meta">
      <span class="flex">${icon('pin', 'i-sm')} <b style="color:var(--text)">${r.location}</b></span>
      <span class="flex">${r.from.avatar ? html`<img src="${r.from.avatar}" alt="" referrerpolicy="no-referrer">` : ''} ${r.from.rankName ? `${r.from.rankName} ` : ''}${r.from.name}</span>
      ${r.responders.length ? html`<span class="flex">${icon('car', 'i-sm')} Van: ${r.responders.map((x) => `${x.name} (${x.short})`).join(', ')}</span>` : ''}
      ${r.status === 'resuelta' && r.closedBy ? html`<span class="flex dim">${icon('check', 'i-sm')} Cerrada por ${r.closedBy}</span>` : ''}
      <div class="alert-actions">
        ${mineSvc && r.status !== 'resuelta' ? (going
          ? html`<button class="btn btn-sm btn-ghost" data-jgo="${r.id}" data-v="0">${icon('x')} Ya no voy</button>`
          : html`<button class="btn btn-sm btn-warn" data-jgo="${r.id}" data-v="1">${icon('car')} Voy en camino</button>`) : ''}
        ${canClose ? html`<button class="btn btn-sm btn-ok" data-jclose="${r.id}">${icon('check')} Resuelta</button>` : ''}
      </div>
    </div>
  </div>`;
}

const RADIO_SEEN = 'crp_radio_seen';
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (ts) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const avatarImg = (p, size = 36) => (p?.avatar
  ? html`<img class="avatar" src="${p.avatar}" alt="" referrerpolicy="no-referrer" style="width:${size}px;height:${size}px">`
  : html`<span class="avatar avatar-empty" style="width:${size}px;height:${size}px">${icon('user', 'i-sm')}</span>`);
const svcBadge = (a) => html`<span class="pill pill-c rc-svc" style="--c:${a.color}">${a.service ? icon(SERVICE_ICON[a.service] || 'radio') : ''} ${a.short}</span>`;

export async function jointView(el, _p, ctx) {
  el.innerHTML = loading();
  let list = (await api('/joint')).requests;
  // Pestañas: «Peticiones» (pedir ayuda a otro servicio) y «Chat de radio» (hablar entre todos).
  let tab = new URLSearchParams(location.hash.split('?')[1] || '').get('tab') || sessionStorage.getItem('crp_joint_tab') || 'peticiones';
  let chat = null; // { messages, more, codes, units, erlc }
  let sendPlace = localStorage.getItem('crp_radio_place') === '1';
  let sendGame = localStorage.getItem('crp_radio_game') === '1';
  const radioUnread = () => (chat?.messages || []).some((m) => m.id > Number(localStorage.getItem(RADIO_SEEN) || 0) && m.author.id !== state.me.id);
  const markRead = () => { const last = chat?.messages?.at(-1); if (last) localStorage.setItem(RADIO_SEEN, String(last.id)); };
  let filter = sessionStorage.getItem('crp_joint_f') || 'activas';
  let target = sessionStorage.getItem('crp_joint_t') || Object.keys(state.config.jointHelp).find((k) => k !== myService()) || 'policia';
  const help = state.config.jointHelp;

  const backTo = { police: 'policia', emergency: 'emergencias', tow: 'taller' }[state.me.job.zone];
  const header = () => html`
    ${zoneBanner({
      color: COLOR, iconName: 'radio', title: 'Radio conjunta',
      subtitle: 'Coordinación entre Policía, Bomberos, Sanitarios y Grúa: pide ayuda a otro servicio y mira quién va de camino.',
      end: zoneEnd(true),
    })}
    ${backTo ? html`<div class="mb"><button class="btn btn-sm btn-ghost" data-go="${backTo}">${icon('back')} Volver a mi zona</button></div>` : ''}`;

  const topTabs = () => html`<div class="mb">${tabs([
    { key: 'peticiones', label: 'Peticiones de ayuda', icon: 'radio' },
    { key: 'chat', label: `Chat de radio${tab !== 'chat' && radioUnread() ? ' •' : ''}`, icon: 'chat' },
  ], tab, 'jtab')}</div>`;
  const bindTop = () => el.querySelectorAll('[data-jtab]').forEach((b) => { b.onclick = async () => { tab = b.dataset.jtab; sessionStorage.setItem('crp_joint_tab', tab); await draw(); }; });

  const draw = async () => {
    if (tab === 'chat') { if (!chat) { el.innerHTML = html`${header()}${topTabs()}${raw(loading())}`; bindTop(); chat = await api('/joint/chat'); } drawChat(); return; }
    drawRequests();
  };

  const drawRequests = () => {
    const mine = myService();
    const active = list.filter((r) => r.status !== 'resuelta');
    const shown = filter === 'resueltas' ? list.filter((r) => r.status === 'resuelta')
      : filter === 'mias' ? active.filter((r) => r.target === mine)
        : active;
    const forMe = active.filter((r) => r.target === mine).length;
    el.innerHTML = html`
      ${header()}
      ${topTabs()}
      <div class="grid joint-grid">
        <div class="card" style="--c:${COLOR}">
          <div class="card-head"><h2>${icon('radio')} Pedir ayuda</h2><span class="card-sub">Le llega al momento al servicio que elijas</span></div>
          <form class="form" id="joint-form" autocomplete="off">
            <div class="field"><span>¿A quién se la pides?</span>
              <div class="service-pick joint-pick">
                ${Object.keys(help).map((k) => { const s = svc(k); return html`<label><input type="radio" name="target" value="${k}" ${k === target ? 'checked' : ''}><div class="sp" style="--c:${s.color}"><div class="sp-ico">${icon(s.icon)}</div>${s.name}</div></label>`; })}
              </div>
            </div>
            <div class="form-row">
              <div class="field"><span>Tipo de ayuda</span><select class="input" name="kind">${help[target].map((x) => html`<option>${x}</option>`)}</select></div>
              <div class="field"><span>Ubicación</span><div class="input-icon">${icon('pin')}<input class="input" name="location" maxlength="60" required placeholder="Código postal o calle"></div></div>
            </div>
            <div class="field"><span>Detalles <em>(opcional)</em></span><textarea class="input" name="message" maxlength="300" placeholder="Ej: Accidente con dos heridos, uno atrapado en el vehículo."></textarea></div>
            <label class="check-row"><input type="checkbox" name="urgent" value="1"> <span>${icon('alert')} Es urgente (suena la alarma)</span></label>
            <div class="form-error" hidden></div>
            <button class="btn btn-lg" style="background:${COLOR};color:#fff;border-color:${COLOR}">${icon('send')} Enviar por la radio</button>
          </form>
        </div>
        <div class="card">
          <div class="card-head"><h2>${icon('list')} Peticiones</h2><span class="card-sub">${active.length} activas</span></div>
          <div class="mb">${tabs([
            { key: 'activas', label: 'Activas', icon: 'siren' },
            ...(mine ? [{ key: 'mias', label: `Para ${svc(mine).name}${forMe ? ` (${forMe})` : ''}`, icon: svc(mine).icon }] : []),
            { key: 'resueltas', label: 'Resueltas', icon: 'check' },
          ], filter, 'jf')}</div>
          <div class="list">${shown.length ? shown.map(requestCard) : emptyState('radio', filter === 'resueltas' ? 'Nada resuelto aún' : 'Sin peticiones', filter === 'resueltas' ? 'Las peticiones resueltas se guardan 3 días.' : 'Cuando un servicio pida ayuda aparecerá aquí al instante.')}</div>
        </div>
      </div>`;

    bindTop();
    const form = el.querySelector('#joint-form');
    form.querySelectorAll('input[name=target]').forEach((r) => {
      r.onchange = () => {
        target = r.value; sessionStorage.setItem('crp_joint_t', target);
        form.kind.innerHTML = help[target].map((x) => html`<option>${x}</option>`).map(String).join('');
      };
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = form.querySelector('.form-error');
      const btn = form.querySelector('button.btn-lg');
      err.hidden = true;
      const b = Object.fromEntries(new FormData(form).entries());
      if (b.kind === 'Otro' && !b.message.trim()) { err.textContent = 'Explica en los detalles qué ayuda necesitas.'; err.hidden = false; return; }
      btn.disabled = true;
      try {
        const r = await post('/joint', { target: b.target, kind: b.kind, location: b.location, message: b.message, urgent: !!b.urgent });
        list = [r, ...list.filter((x) => x.id !== r.id)];
        toast(`Petición enviada a ${svc(r.target).name}.`, 'success', { title: 'Radio conjunta', iconName: 'radio', color: COLOR });
        filter = 'activas';
        draw();
      } catch (ex) {
        err.textContent = ex.message; err.hidden = false;
      } finally { btn.disabled = false; }
    });
    el.querySelectorAll('[data-jf]').forEach((b) => { b.onclick = () => { filter = b.dataset.jf; sessionStorage.setItem('crp_joint_f', filter); draw(); }; });
    el.querySelectorAll('[data-jgo]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        try { upsert(await post(`/joint/${b.dataset.jgo}/respond`, { going: b.dataset.v === '1' })); } catch (ex) { toast(ex.message, 'danger'); b.disabled = false; }
      };
    });
    el.querySelectorAll('[data-jclose]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        try { upsert(await post(`/joint/${b.dataset.jclose}/close`)); toast('Petición marcada como resuelta.', 'success'); } catch (ex) { toast(ex.message, 'danger'); b.disabled = false; }
      };
    });
  };

  /* ---------- Chat de radio ---------- */
  const messageHtml = (m, prev) => {
    const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
    const grouped = !newDay && prev && prev.author.id === m.author.id && !m.code && !prev.code && m.createdAt - prev.createdAt < 5 * 60000;
    const canDel = m.author.id === state.me.id || state.perms.admin;
    return html`${newDay ? html`<div class="chat-day"><span>${new Date(m.createdAt).toDateString() === new Date().toDateString() ? 'Hoy' : new Date(m.createdAt).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}</span></div>` : ''}
      <div class="msg ${grouped ? 'grouped' : ''} ${m.urgent ? 'rc-urgent' : ''}" data-msg="${m.id}">
        ${grouped ? html`<span class="msg-time-side">${hhmm(m.createdAt)}</span>` : avatarImg(m.author, 38)}
        <div class="msg-main">
          ${grouped ? '' : html`<div class="msg-head"><b>${m.author.name}</b>${svcBadge(m.author)}<span class="msg-time">${m.author.rankName ? `${m.author.rankName} · ` : ''}${hhmm(m.createdAt)}</span></div>`}
          ${m.code ? html`<div class="rc-code" style="--c:${m.code.color}">${icon(m.code.icon, 'i-sm')} <b>${m.code.key}</b> ${m.code.label}</div>` : ''}
          ${m.body ? html`<div class="msg-body">${raw(esc(m.body))}</div>` : ''}
          ${m.location ? html`<div class="rc-loc">${icon('pin', 'i-sm')} ${m.location}</div>` : ''}
        </div>
        ${canDel ? html`<div class="msg-tools"><button data-rdel="${m.id}" title="Borrar">${icon('trash', 'i-sm')}</button></div>` : ''}
      </div>`;
  };
  const unitsHtml = () => {
    const us = chat.units || [];
    return html`<div class="sm-title">${icon('users', 'i-sm')} Unidades conectadas <span class="dim">${us.length}</span></div>
      ${us.length ? us.map((u) => html`<div class="rc-unit">${avatarImg(u, 30)}<div class="grow"><b>${u.name}</b><span>${u.job.short} · ${u.job.rankName}</span></div>${dutyPill(u.duty)}</div>`)
        : html`<p class="hint">Nadie de servicio tiene la tablet abierta ahora mismo.</p>`}`;
  };
  const drawChat = () => {
    const codes = chat.codes || {};
    const oldTa = el.querySelector('#radio-form textarea');
    const draft = oldTa?.value || '';
    const hadFocus = !!oldTa && document.activeElement === oldTa;
    el.innerHTML = html`
      ${header()}
      ${topTabs()}
      <div class="rc-layout">
        <section class="card sec-chat rc-chat" style="--s:${COLOR}">
          <div class="chat-head"><div class="grow" style="min-width:0"><b>${icon('radio', 'i-sm')} Canal conjunto</b><span>Policía, Bomberos, Sanitarios y Grúa · lo leen todos los servicios</span></div></div>
          <div class="chat-scroll" id="radio-scroll">
            ${chat.more ? html`<button class="btn btn-sm btn-ghost chat-more" id="radio-more">Cargar mensajes anteriores</button>` : ''}
            ${chat.messages.length ? chat.messages.map((m, i) => messageHtml(m, chat.messages[i - 1])) : html`<div class="chat-empty">${icon('radio')}<b>Canal conjunto</b><span>Habla con el resto de servicios. Usa los códigos rápidos de abajo: los de estado (10-8, 10-6, 10-7) cambian también tu estado de servicio.</span></div>`}
          </div>
          <div class="rc-codes" role="group" aria-label="Códigos rápidos">
            ${Object.entries(codes).map(([k, c]) => html`<button type="button" class="rc-chip ${c.urgent ? 'urgent' : ''}" data-code="${k}" style="--c:${c.color}" title="${c.label}${c.location ? ' (con tu ubicación del juego)' : ''}">${icon(c.icon, 'i-sm')}<b>${k}</b><span>${c.label}</span></button>`)}
          </div>
          <form class="chat-compose" id="radio-form" autocomplete="off">
            ${chat.erlc ? html`<button type="button" class="icon-btn rc-place ${sendPlace ? 'on' : ''}" id="radio-place" title="${sendPlace ? 'Se añade tu ubicación del juego' : 'Añadir mi ubicación del juego'}" aria-pressed="${sendPlace}">${icon('pin')}</button>` : ''}
            ${chat.erlc ? html`<button type="button" class="icon-btn rc-place rc-game ${sendGame ? 'on' : ''}" id="radio-game" title="${sendGame ? 'También llega al juego (privado a las unidades de servicio que están dentro)' : 'Mandarlo también al juego'}" aria-pressed="${sendGame}">${icon('gamepad')}</button>` : ''}
            <textarea class="input" name="body" rows="1" maxlength="500" placeholder="Habla por la radio… (Intro para enviar)">${draft}</textarea>
            <button type="submit" class="btn" style="background:${COLOR};border-color:${COLOR};color:#fff" title="Enviar">${icon('send')}</button>
          </form>
        </section>
        <aside class="card rc-side">${unitsHtml()}</aside>
      </div>`;
    bindTop();
    const sc = el.querySelector('#radio-scroll'); sc.scrollTop = sc.scrollHeight;
    markRead();
    const form = el.querySelector('#radio-form'), ta = form.body;
    if (hadFocus) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
    const send = async (payload, btn) => {
      if (btn) btn.disabled = true;
      try {
        const r = await post('/joint/chat', { ...payload, location: payload.location ?? sendPlace, game: !!(chat.erlc && sendGame) });
        addMessage(r.message);
        if (r.duty) { state.me.duty = r.duty; document.querySelectorAll('.duty-switch [data-duty]').forEach((x) => x.classList.toggle('on', x.dataset.duty === r.duty)); }
        if (r.located === false) toast('No se ha encontrado tu posición en el juego: el mensaje ha salido sin ubicación.', 'info');
        if (r.game?.manual) manualCommand(r.game.manual, 'El mensaje de radio para el juego');
        else if (r.game?.error) toast(`No ha llegado al juego: ${r.game.error}`, 'info');
        else if (r.game?.sent) toast(`También enviado al juego (${r.game.to} ${r.game.to === 1 ? 'unidad' : 'unidades'}).`, 'success', { iconName: 'gamepad' });
        return true;
      } catch (ex) { toast(ex.message, 'danger'); return false; }
      finally { if (btn) btn.disabled = false; }
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const body = ta.value.trim();
      if (!body) return;
      // Se vacía antes de mandar (al llegar el mensaje se repinta y se conservaría el borrador);
      // si falla, se devuelve el texto.
      ta.value = ''; ta.style.height = '';
      const sent = await send({ body }, form.querySelector('[type=submit]'));
      const cur = el.querySelector('#radio-form textarea');
      if (!sent && cur && !cur.value) cur.value = body;
      cur?.focus();
    };
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
    ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(140, ta.scrollHeight)}px`; });
    el.querySelectorAll('[data-code]').forEach((b) => { b.onclick = async () => {
      const body = ta.value.trim(); ta.value = '';
      const ok = await send({ code: b.dataset.code, body }, b);
      const cur = el.querySelector('#radio-form textarea');
      if (!ok && cur && !cur.value) cur.value = body;
    }; });
    el.querySelector('#radio-place')?.addEventListener('click', () => { sendPlace = !sendPlace; localStorage.setItem('crp_radio_place', sendPlace ? '1' : '0'); drawChat(); });
    el.querySelector('#radio-game')?.addEventListener('click', () => {
      sendGame = !sendGame; localStorage.setItem('crp_radio_game', sendGame ? '1' : '0');
      toast(sendGame ? 'Tus mensajes de radio llegarán también al juego, por privado a las unidades de servicio que estén dentro.' : 'Tus mensajes de radio ya no se mandan al juego.', 'info', { iconName: 'gamepad' });
      drawChat();
    });
    el.querySelector('#radio-more')?.addEventListener('click', async () => {
      const h = sc.scrollHeight;
      const older = await api(`/joint/chat?before=${chat.messages[0]?.id || ''}`);
      chat.messages = [...older.messages, ...chat.messages]; chat.more = older.more;
      drawChat();
      const sc2 = el.querySelector('#radio-scroll'); sc2.scrollTop = sc2.scrollHeight - h;
    });
    el.querySelectorAll('[data-rdel]').forEach((b) => {
      b.onclick = async () => {
        if (!await confirmDialog({ title: '¿Borrar el mensaje?', message: 'Se quita de la radio para todos.', confirmText: 'Borrar', danger: true })) return;
        try { await del(`/joint/chat/${b.dataset.rdel}`); removeMessage(Number(b.dataset.rdel)); } catch (ex) { toast(ex.message, 'danger'); }
      };
    });
  };
  function addMessage(m) {
    if (!chat || chat.messages.some((x) => x.id === m.id)) return;
    chat.messages.push(m);
    if (tab === 'chat') drawChat(); else el.querySelector('[data-jtab="chat"]') && drawRequestsKeep();
  }
  function removeMessage(id) {
    if (!chat) return;
    chat.messages = chat.messages.filter((x) => x.id !== id);
    if (tab === 'chat') drawChat();
  }
  // Repinta las peticiones sin perder lo escrito en el formulario (para el punto de «nuevo» en la pestaña).
  function drawRequestsKeep() {
    const form = el.querySelector('#joint-form');
    const keep = form ? Object.fromEntries(new FormData(form).entries()) : null;
    drawRequests();
    if (keep) { const f = el.querySelector('#joint-form'); f.kind.value = keep.kind; f.location.value = keep.location || ''; f.message.value = keep.message || ''; f.urgent.checked = !!keep.urgent; }
  }

  function upsert(r) {
    const i = list.findIndex((x) => x.id === r.id);
    if (i >= 0) list[i] = r; else list.unshift(r);
    if (tab === 'chat') return;
    // conserva lo que el usuario está escribiendo en el formulario
    const form = el.querySelector('#joint-form');
    const keep = form ? Object.fromEntries(new FormData(form).entries()) : null;
    drawRequests();
    if (keep) {
      const f = el.querySelector('#joint-form');
      f.kind.value = keep.kind; f.location.value = keep.location || ''; f.message.value = keep.message || ''; f.urgent.checked = !!keep.urgent;
    }
  }

  await draw();
  // Para el punto de «nuevo» en la pestaña del chat, se carga también en segundo plano.
  if (!chat) api('/joint/chat').then((c) => { if (!chat) { chat = c; if (tab !== 'chat' && radioUnread()) drawRequestsKeep(); } }).catch(() => {});
  ctx.onEvent = (type, data) => {
    if (type === 'joint:new' || type === 'joint:update') upsert(data);
    if (type === 'radio:msg') {
      if (data.deleted) removeMessage(data.deleted);
      else if (data.message) {
        if (chat && data.duty) { const u = chat.units.find((x) => x.id === data.message.author.id); if (u) u.duty = data.duty; }
        addMessage(data.message);
      }
    }
    if (type === 'duty:update' && chat) { const u = chat.units.find((x) => x.id === data.id); if (u) { u.duty = data.duty; if (tab === 'chat') drawChat(); } }
  };
}
