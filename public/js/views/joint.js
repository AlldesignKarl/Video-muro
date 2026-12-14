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

const RADIO_SEEN = 'crp_radio_seen_ch';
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
  let chat = null; // { channel, messages, more, codes, channels, mine, lasts, units, link, creator }
  let sendPlace = localStorage.getItem('crp_radio_place') === '1';
  let sendGame = localStorage.getItem('crp_radio_game') !== '0';
  const seen = () => { try { return JSON.parse(localStorage.getItem(RADIO_SEEN) || '{}') || {}; } catch { return {}; } };
  const unreadIn = (ch) => (chat?.lasts?.[ch] || 0) > (seen()[ch] || 0);
  const radioUnread = () => Object.keys(chat?.channels || {}).some(unreadIn);
  const markRead = () => { const last = chat?.messages?.at(-1); if (!last) return; const s2 = seen(); s2[chat.channel] = Math.max(s2[chat.channel] || 0, chat.lasts?.[chat.channel] || 0, last.id); localStorage.setItem(RADIO_SEEN, JSON.stringify(s2)); };
  const loadChat = async (ch) => { chat = await api(`/joint/chat${ch ? `?channel=${ch}` : ''}`); sessionStorage.setItem('crp_radio_ch', chat.channel); };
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
    { key: 'chat', label: `Radio${tab !== 'chat' && radioUnread() ? ' •' : ''}`, icon: 'mic' },
  ], tab, 'jtab')}</div>`;
  const bindTop = () => el.querySelectorAll('[data-jtab]').forEach((b) => { b.onclick = async () => { tab = b.dataset.jtab; sessionStorage.setItem('crp_joint_tab', tab); await draw(); }; });

  const draw = async () => {
    if (tab === 'chat') { if (!chat) { el.innerHTML = html`${header()}${topTabs()}${raw(loading())}`; bindTop(); await loadChat(sessionStorage.getItem('crp_radio_ch')); } drawChat(); return; }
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

  /* ---------- Radio (canales como los del juego) ---------- */
  const CH_ORDER = ['fire', 'policia', 'ddt', 'conjunta'];
  const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;
  // Estado del enlace con ER:LC: [clase, texto corto, explicación]
  const linkState = () => {
    const l = chat.link;
    if (!l?.configured) return ['off', 'SIN ENLACE', 'La tablet no está conectada al servidor de ER:LC.'];
    if (l.mode === 'manual') return ['off', 'SIN IP FIJA', 'ER:LC no acepta todavía la IP de la tablet: los mensajes no llegan al juego.'];
    if (l.mode === 'direct') return ['wait', 'SIN PROBAR', 'Se probará al mandar: si ER:LC no acepta la IP, no llegará al juego.'];
    return ['on', 'ENLACE ER:LC', 'Lo que mandes llega al juego por privado a todo el equipo del canal.'];
  };
  const lcdRight = () => {
    const [cls, txt, why] = linkState();
    const n = chat.link?.inGame?.[chat.channel];
    return html`${n != null ? html`<span class="rd-ig" title="Jugadores de este canal dentro del servidor">${icon('gamepad', 'i-sm')} <b>${n}</b> en el juego</span>` : ''}
      <span class="rd-link ${cls}" title="${why}"><i></i>${txt}</span>`;
  };
  const chButtons = () => CH_ORDER.filter((k) => chat.channels[k]).map((k) => {
    const c = chat.channels[k];
    const n = chat.link?.inGame?.[k];
    return html`<button type="button" class="rd-chb ${k === chat.channel ? 'on' : ''}" data-ch="${k}" style="--c:${c.color}" aria-pressed="${k === chat.channel}">
      <b>${c.name}</b>${n ? html`<small>${n}</small>` : ''}${k !== chat.channel && unreadIn(k) ? html`<i class="rd-dot"></i>` : ''}</button>`;
  });
  const delivery = (m) => {
    const g = m.game;
    if (!g) return '';
    const ch = chat.channels[m.channel] || {};
    if (g.status === 'sent') return html`<span class="rd-dl ok" title="Mandado por privado (:pm) a los del equipo en el juego">${icon('gamepad', 'i-sm')} En el juego · ${plural(g.to, 'jugador', 'jugadores')}${g.total > g.to ? ` de ${g.total}` : ''}</span>`;
    if (g.status === 'none') return html`<span class="rd-dl">${icon('gamepad', 'i-sm')} Nadie de ${ch.name || 'ese canal'} en el juego</span>`;
    const canPaste = g.command && (state.perms.admin || chat.creator);
    return html`<span class="rd-dl bad" title="${g.error || ''}">${icon('alert', 'i-sm')} No ha llegado al juego${g.error ? html`: ${g.error}` : ''}</span>${canPaste ? html` <button type="button" class="btn btn-sm rd-paste" data-paste="${m.id}" title="Copia el comando :pm para pegarlo en el chat del juego con tu cuenta de staff">${icon('copy', 'i-sm')} Copiar para el juego</button>` : ''}`;
  };
  const messageHtml = (m, prev) => {
    const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
    const dayRow = newDay ? html`<div class="chat-day"><span>${new Date(m.createdAt).toDateString() === new Date().toDateString() ? 'Hoy' : new Date(m.createdAt).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}</span></div>` : '';
    if (m.kind === 'call') {
      const c = m.call || {};
      return html`${dayRow}<div class="rd-call" data-msg="${m.id}">
        <div class="rd-call-ico">${icon('phone')}</div>
        <div class="grow" style="min-width:0">
          <div class="rd-call-top"><b>911 · Llamada ${c.number ?? ''}</b>${c.teamName ? html`<span class="pill pill-c" style="--c:${chat.channels[m.channel]?.color || '#ef4444'}">${c.teamName}</span>` : ''}<span class="msg-time">${hhmm(c.at || m.createdAt)} · del juego</span></div>
          <div class="rd-call-body">${m.body}</div>
          ${m.location ? html`<div class="rc-loc">${icon('pin', 'i-sm')} ${m.location}</div>` : ''}
        </div>
        ${state.me.erlc || state.perms.admin ? html`<button type="button" class="btn btn-sm" data-go="erlc/mapa">${icon('map', 'i-sm')} Mapa</button>` : ''}
      </div>`;
    }
    const grouped = !newDay && prev && prev.kind !== 'call' && prev.author.id === m.author.id && !m.code && !prev.code && !m.game && !prev.game && m.createdAt - prev.createdAt < 5 * 60000;
    const canDel = m.author.id === state.me.id || state.perms.admin;
    return html`${dayRow}
      <div class="msg ${grouped ? 'grouped' : ''} ${m.urgent ? 'rc-urgent' : ''}" data-msg="${m.id}">
        ${grouped ? html`<span class="msg-time-side">${hhmm(m.createdAt)}</span>` : avatarImg(m.author, 38)}
        <div class="msg-main">
          ${grouped ? '' : html`<div class="msg-head"><b>${m.author.name}</b>${svcBadge(m.author)}<span class="msg-time">${m.author.rankName ? `${m.author.rankName} · ` : ''}${hhmm(m.createdAt)}</span></div>`}
          ${m.code ? html`<div class="rc-code" style="--c:${m.code.color}">${icon(m.code.icon, 'i-sm')} <b>${m.code.key}</b> ${m.code.label}</div>` : ''}
          ${m.body ? html`<div class="msg-body">${raw(esc(m.body))}</div>` : ''}
          ${m.location ? html`<div class="rc-loc">${icon('pin', 'i-sm')} ${m.location}</div>` : ''}
          ${delivery(m)}
        </div>
        ${canDel ? html`<div class="msg-tools"><button data-rdel="${m.id}" title="Borrar">${icon('trash', 'i-sm')}</button></div>` : ''}
      </div>`;
  };
  const sideHtml = () => {
    const us = chat.units || [];
    const ps = (chat.link?.players || []).filter((p) => chat.channel === 'conjunta' || p.channel === chat.channel);
    return html`<div class="sm-title">${icon('gamepad', 'i-sm')} En el juego · ${chat.channels[chat.channel].name} <span class="dim">${chat.link?.inGame ? ps.length : '—'}</span></div>
      ${!chat.link?.configured ? html`<p class="hint">La tablet no está conectada a ER:LC.</p>`
        : !chat.link.inGame ? html`<p class="hint">ER:LC no responde ahora mismo.</p>`
          : ps.length ? ps.map((p) => html`<div class="rd-player" style="--c:${p.color}"><i></i><div class="grow"><b>${p.name}</b><span>${p.callsign ? `${p.callsign} · ` : ''}${p.teamName}${p.postal ? ` · CP ${p.postal}` : ''}</span></div></div>`)
            : html`<p class="hint">Nadie de este canal está dentro del servidor.</p>`}
      <div class="sm-title mt">${icon('users', 'i-sm')} Con la tablet abierta <span class="dim">${us.length}</span></div>
      ${us.length ? us.map((u) => html`<div class="rc-unit">${avatarImg(u, 30)}<div class="grow"><b>${u.name}</b><span>${u.job.short} · ${u.job.rankName}</span></div>${dutyPill(u.duty)}</div>`)
        : html`<p class="hint">Nadie de servicio tiene la tablet abierta ahora mismo.</p>`}`;
  };
  const banner = () => {
    const [cls, , why] = linkState();
    if (cls === 'on') return sendGame ? '' : html`<div class="rd-banner info">${icon('gamepad', 'i-sm')} <span>Tus mensajes solo se ven en la tablet. Activa el botón del mando para que lleguen también al juego.</span></div>`;
    return html`<div class="rd-banner ${cls}">${icon(cls === 'wait' ? 'clock' : 'alert', 'i-sm')} <span>${why}${cls === 'off' && chat.link?.configured ? ' Hace falta poner la IP fija (gratis) en «Conectar ER:LC».' : ''}</span>
      ${chat.creator && cls !== 'wait' ? html`<button type="button" class="btn btn-sm" data-go="erlc/conectar">${icon('plug', 'i-sm')} Arreglarlo</button>` : cls === 'off' ? html`<span class="dim">Avisa al dueño del servidor.</span>` : ''}</div>`;
  };
  const refreshLive = () => {
    if (tab !== 'chat' || !chat) return;
    const r = el.querySelector('#rd-lcd-r'); if (r) r.innerHTML = String(lcdRight());
    const c = el.querySelector('#rd-chs'); if (c) c.innerHTML = chButtons().map(String).join('');
    const sd = el.querySelector('#rd-side'); if (sd) sd.innerHTML = String(sideHtml());
    const bn = el.querySelector('#rd-banner'); if (bn) bn.innerHTML = String(banner());
    bindChannels();
  };
  const bindChannels = () => el.querySelectorAll('[data-ch]').forEach((b) => {
    b.onclick = async () => {
      if (b.dataset.ch === chat.channel) return;
      const keep = { link: chat.link };
      b.disabled = true;
      try { await loadChat(b.dataset.ch); if (!chat.link) chat.link = keep.link; drawChat(); } catch (ex) { toast(ex.message, 'danger'); b.disabled = false; }
    };
  });
  const drawChat = () => {
    const codes = chat.codes || {};
    const ch = chat.channels[chat.channel];
    const oldTa = el.querySelector('#radio-form textarea');
    const draft = oldTa?.value || '';
    const hadFocus = !!oldTa && document.activeElement === oldTa;
    const canGame = !!chat.link?.configured;
    el.innerHTML = html`
      ${header()}
      ${topTabs()}
      <div class="rc-layout">
        <section class="rd-radio" style="--ch:${ch.color}">
          <div class="rd-top">
            <div class="rd-lcd">
              <div class="rd-lcd-l"><span class="rd-lcd-ico">${icon(ch.icon)}</span><div><span class="rd-k">Canal</span><b>${ch.name}</b><small>${ch.label}</small></div></div>
              <div class="rd-lcd-r" id="rd-lcd-r">${lcdRight()}</div>
            </div>
            <div class="rd-chs" id="rd-chs" role="group" aria-label="Canales">${chButtons()}</div>
          </div>
          <div id="rd-banner">${banner()}</div>
          <div class="chat-scroll rd-scroll" id="radio-scroll">
            ${chat.more ? html`<button class="btn btn-sm btn-ghost chat-more" id="radio-more">Cargar mensajes anteriores</button>` : ''}
            ${chat.messages.length ? chat.messages.map((m, i) => messageHtml(m, chat.messages[i - 1])) : html`<div class="chat-empty">${icon('radio')}<b>Canal ${ch.name}</b><span>${chat.channel === 'conjunta' ? 'Lo oyen todos los servicios.' : `Como el canal ${ch.name} del juego.`} Lo que mandes con el mando activado llega al juego por privado a todos los del equipo; las llamadas al 911 del juego aparecen aquí solas.</span></div>`}
          </div>
          <div class="rd-quick">
            <span class="rd-quick-k">${icon('radio', 'i-sm')} Radio rápida</span>
            <div class="rc-codes" role="group" aria-label="Códigos rápidos">
              ${Object.entries(codes).map(([k, c]) => html`<button type="button" class="rc-chip ${c.urgent ? 'urgent' : ''}" data-code="${k}" style="--c:${c.color}" title="${c.label}${c.location ? ' (con tu ubicación del juego)' : ''}">${icon(c.icon, 'i-sm')}<b>${k}</b><span>${c.label}</span></button>`)}
            </div>
          </div>
          <form class="rd-compose" id="radio-form" autocomplete="off">
            ${chat.erlc ? html`<button type="button" class="icon-btn rd-tog ${sendPlace ? 'on' : ''}" id="radio-place" title="${sendPlace ? 'Se añade tu ubicación del juego' : 'Añadir mi ubicación del juego'}" aria-pressed="${sendPlace}">${icon('pin')}</button>` : ''}
            ${canGame ? html`<button type="button" class="icon-btn rd-tog ${sendGame ? 'on' : ''}" id="radio-game" title="${sendGame ? 'Llega también al juego (privado a todos los del canal)' : 'Solo en la tablet: pulsa para mandarlo también al juego'}" aria-pressed="${sendGame}">${icon('gamepad')}</button>` : ''}
            <textarea class="input" name="body" rows="1" maxlength="500" placeholder="Transmitir por ${ch.name}… (Intro para enviar)">${draft}</textarea>
            <button type="submit" class="btn rd-tx" title="Transmitir">${icon('send')}<span>Transmitir</span></button>
          </form>
        </section>
        <aside class="card rc-side" id="rd-side">${sideHtml()}</aside>
      </div>`;
    bindTop();
    bindChannels();
    const sc = el.querySelector('#radio-scroll'); sc.scrollTop = sc.scrollHeight;
    markRead();
    const form = el.querySelector('#radio-form'), ta = form.body;
    if (hadFocus) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
    const send = async (payload, btn) => {
      if (btn) btn.disabled = true;
      try {
        const r = await post('/joint/chat', { ...payload, channel: chat.channel, location: payload.location ?? sendPlace, game: !!(canGame && sendGame) });
        addMessage(r.message);
        if (r.duty) { state.me.duty = r.duty; document.querySelectorAll('.duty-switch [data-duty]').forEach((x) => x.classList.toggle('on', x.dataset.duty === r.duty)); }
        if (r.located === false) toast('No se ha encontrado tu posición en el juego: el mensaje ha salido sin ubicación.', 'info');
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
      toast(sendGame ? 'Tus mensajes llegarán también al juego, por privado a todos los del canal.' : 'Tus mensajes solo se verán en la tablet.', 'info', { iconName: 'gamepad' });
      drawChat();
    });
    el.querySelector('#radio-more')?.addEventListener('click', async () => {
      const h = sc.scrollHeight;
      const older = await api(`/joint/chat?channel=${chat.channel}&before=${chat.messages[0]?.id || ''}`);
      chat.messages = [...older.messages, ...chat.messages]; chat.more = older.more;
      drawChat();
      const sc2 = el.querySelector('#radio-scroll'); sc2.scrollTop = sc2.scrollHeight - h;
    });
    el.querySelectorAll('[data-paste]').forEach((b) => {
      b.onclick = () => { const m = chat.messages.find((x) => x.id === Number(b.dataset.paste)); if (m?.game?.command) manualCommand(m.game.command, 'El mensaje de radio'); };
    });
    el.querySelectorAll('[data-rdel]').forEach((b) => {
      b.onclick = async () => {
        if (!await confirmDialog({ title: '¿Borrar el mensaje?', message: 'Se quita de la radio para todos.', confirmText: 'Borrar', danger: true })) return;
        try { await del(`/joint/chat/${b.dataset.rdel}`); removeMessage(Number(b.dataset.rdel)); } catch (ex) { toast(ex.message, 'danger'); }
      };
    });
  };
  function addMessage(m) {
    if (!chat) return;
    const ch = m.channel || 'conjunta';
    chat.lasts = { ...(chat.lasts || {}), [ch]: Math.max(chat.lasts?.[ch] || 0, m.id) };
    if (ch !== chat.channel) { if (tab === 'chat') refreshLive(); else if (el.querySelector('[data-jtab="chat"]')) drawRequestsKeep(); return; }
    const i = chat.messages.findIndex((x) => x.id === m.id);
    if (i >= 0) { chat.messages[i] = { ...chat.messages[i], ...m }; } else chat.messages.push(m);
    if (tab === 'chat') drawChat(); else if (el.querySelector('[data-jtab="chat"]')) drawRequestsKeep();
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
  // Para el punto de «nuevo» en la pestaña de la radio, se carga también en segundo plano.
  if (!chat) loadChat(sessionStorage.getItem('crp_radio_ch')).then(() => { if (tab !== 'chat' && radioUnread()) drawRequestsKeep(); }).catch(() => {});
  // Enlace con el juego: cuánta gente hay en cada canal y llamadas nuevas al 911 (cada 8 s, solo con la radio a la vista).
  const live = async () => {
    if (tab !== 'chat' || !chat || document.hidden) return;
    try { const r = await api('/joint/chat/live'); chat.link = r.link; chat.units = r.units; chat.lasts = { ...chat.lasts, ...r.lasts }; refreshLive(); } catch { /* se reintenta */ }
  };
  const timer = setInterval(live, 8000);
  ctx.cleanup = () => clearInterval(timer);
  ctx.onEvent = (type, data) => {
    if (type === 'joint:new' || type === 'joint:update') upsert(data);
    if (type === 'radio:msg') {
      if (data.deleted) { if (!data.channel || data.channel === chat?.channel) removeMessage(data.deleted); }
      else if (data.message) {
        if (chat && data.duty) { const u = chat.units.find((x) => x.id === data.message.author.id); if (u) u.duty = data.duty; }
        addMessage(data.message);
      }
    }
    if (type === 'duty:update' && chat) { const u = chat.units.find((x) => x.id === data.id); if (u) { u.duty = data.duty; if (tab === 'chat') drawChat(); } }
  };
}
