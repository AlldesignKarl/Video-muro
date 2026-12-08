// Denuncias: el ciudadano pone la denuncia y la policía la gestiona en su canal de denuncias
// con 3 botones de estado (pendiente, en investigación, cerrada).
import { state, api, post } from '../api.js';
import { html, raw, icon, toast, emptyState, loading, modal, debounce, dateTime, timeAgo } from '../ui.js';
import { policeBanner, policeTabs } from './common.js';

const CFG = () => state.config.complaints;
const cat = (k) => CFG().categories[k] || { name: k, icon: 'file', color: '#94a3b8' };
const st = (k) => CFG().statuses[k] || { name: k, icon: 'info', color: '#94a3b8' };
const statusPill = (k) => html`<span class="pill pill-c cp-status" style="--c:${st(k).color}">${icon(st(k).icon, 'i-sm')} ${st(k).name}</span>`;
const catPill = (k) => html`<span class="pill pill-c" style="--c:${cat(k).color}">${icon(cat(k).icon, 'i-sm')} ${cat(k).name}</span>`;
const para = (t) => raw(String(html`${t}`).replace(/\n/g, '<br>'));

/** Historial de la denuncia (cambios de estado, notas y mensajes). */
function timeline(c, { police = false } = {}) {
  if (!c.notes.length) return '';
  return html`<div class="cp-tl">${c.notes.map((n) => {
    const s = n.kind === 'estado' ? st(n.status) : null;
    const color = s ? s.color : n.public ? '#22c55e' : '#94a3b8';
    const title = s ? `${s.name}` : n.kind === 'asignada' ? 'Asignada' : n.public ? (police ? 'Mensaje al denunciante' : 'Mensaje de la policía') : 'Nota interna';
    return html`<div class="cp-tl-item" style="--c:${color}">
      <i>${icon(s ? s.icon : n.kind === 'asignada' ? 'user' : n.public ? 'chat' : 'lock', 'i-sm')}</i>
      <div><b>${title}</b> <span class="muted">· ${n.authorLabel} · ${timeAgo(n.createdAt)}</span>${n.body ? html`<p>${para(n.body)}</p>` : ''}</div>
    </div>`;
  })}</div>`;
}

/* =========================================================
   Ciudadano: poner una denuncia y ver las mías
   ========================================================= */
export async function complaintsView(el, _p, ctx) {
  let mine = await api('/complaints/mine');
  const me = state.me;
  const draw = () => {
    const open = mine.filter((c) => c.status !== 'cerrada').length;
    el.innerHTML = html`
      <div class="page-head"><div><h1>Denuncias</h1><p>Denuncia un delito ante la Policía de ${state.config.serverName}</p></div></div>
      <div class="cp-layout">
        <div class="card cp-form-card">
          <div class="cp-doc-head">
            <div class="cp-seal">${icon('gavel')}</div>
            <div><b>Formulario de denuncia</b><span>Llega al canal de denuncias de la Zona Policial</span></div>
          </div>
          <form class="form" id="cp-form" autocomplete="off">
            <div class="cp-sec"><span class="cp-n">1</span> Tus datos</div>
            <div class="grid grid-2" style="gap:12px">
              <label class="field"><span>Nombre y apellidos</span><input class="input" name="complainantName" maxlength="70" required value="${me.name || ''}"></label>
              <label class="field"><span>Teléfono de contacto <em class="muted">(opcional)</em></span><input class="input" name="phone" maxlength="20" placeholder="Ej: 612 345 678"></label>
            </div>
            <div class="cp-sec"><span class="cp-n">2</span> ¿Qué tipo de denuncia es?</div>
            <div class="cp-cats">
              ${Object.entries(CFG().categories).map(([k, v], i) => html`<label><input type="radio" name="category" value="${k}" ${i === 0 ? 'checked' : ''}><div style="--c:${v.color}">${icon(v.icon)}<span>${v.name}</span></div></label>`)}
            </div>
            <div class="cp-sec"><span class="cp-n">3</span> ¿Contra quién va la denuncia?</div>
            <label class="field" id="cp-accused"><span>Nombre y apellidos de la persona denunciada</span><div class="input-icon">${icon('user')}<input class="input" name="accusedName" maxlength="70" placeholder="Nombre y apellidos, DNI o usuario de Roblox"></div></label>
            <label class="check-row"><input type="checkbox" name="unknown" id="cp-unknown"> No sé quién es (autor desconocido)</label>
            <label class="field"><span>Cómo es / datos que sepas <em class="muted">(ropa, coche, matrícula...)</em></span><input class="input" name="accusedInfo" maxlength="300" placeholder="Ej: chico con chaqueta roja, Seat León negro 1234 ABC"></label>
            <div class="cp-sec"><span class="cp-n">4</span> Qué ha pasado</div>
            <div class="grid grid-2" style="gap:12px">
              <label class="field"><span>Lugar de los hechos</span><div class="input-icon">${icon('pin')}<input class="input" name="place" maxlength="80" required placeholder="Calle, código postal o sitio"></div></label>
              <label class="field"><span>¿Cuándo pasó?</span><div class="input-icon">${icon('clock')}<input class="input" name="happenedAt" maxlength="40" placeholder="Ej: hoy a las 18:30"></div></label>
            </div>
            <label class="field"><span>Descripción de los hechos</span><textarea class="input" name="description" maxlength="2500" rows="6" required placeholder="Cuenta con detalle qué ha pasado, en orden: qué hizo, qué te dijo, qué te quitó..."></textarea><small class="muted cp-count" id="cp-count">0 / 2500</small></label>
            <div class="grid grid-2" style="gap:12px">
              <label class="field"><span>Testigos <em class="muted">(opcional)</em></span><input class="input" name="witnesses" maxlength="400" placeholder="Quién lo vio"></label>
              <label class="field"><span>Pruebas <em class="muted">(opcional)</em></span><input class="input" name="evidence" maxlength="600" placeholder="Enlaces a vídeos o fotos, capturas..."></label>
            </div>
            <label class="check-row cp-truth"><input type="checkbox" name="truthful" required> Declaro que lo que cuento es verdad. Sé que una denuncia falsa es un delito.</label>
            <div class="form-error" hidden></div>
            <button class="btn btn-primary btn-lg cp-send">${icon('send')} Enviar denuncia a la Policía</button>
            <p class="hint" style="margin:0">Puedes tener hasta ${CFG().maxOpen} denuncias abiertas a la vez · ahora tienes ${open}.</p>
          </form>
        </div>
        <div class="card">
          <div class="card-head"><h2>${icon('file')} Mis denuncias</h2>${mine.length ? html`<span class="muted">${mine.length}</span>` : ''}</div>
          <div class="list">${mine.length ? mine.map((c) => html`
            <div class="cp-mine" style="--c:${st(c.status).color}">
              <div class="cp-mine-top"><b>${c.number}</b>${statusPill(c.status)}</div>
              <div class="cp-mine-meta">${catPill(c.category)} <span class="muted">${c.accusedName ? `contra ${c.accusedName}` : 'autor desconocido'} · ${timeAgo(c.createdAt)}</span></div>
              ${c.assignedLabel && c.status !== 'pendiente' ? html`<div class="cp-mine-agent">${icon('shield', 'i-sm')} La lleva ${c.assignedLabel}</div>` : ''}
              ${c.status === 'cerrada' && c.resolution ? html`<div class="cp-resolution">${icon('check', 'i-sm')} ${c.resolution}</div>` : ''}
              ${timeline(c)}
            </div>`) : emptyState('gavel', 'Sin denuncias', 'Cuando pongas una denuncia la verás aquí con su estado.')}</div>
        </div>
      </div>`;
    const form = el.querySelector('#cp-form');
    const unknown = form.querySelector('#cp-unknown');
    const acc = form.querySelector('[name=accusedName]');
    unknown.onchange = () => { acc.disabled = unknown.checked; el.querySelector('#cp-accused').classList.toggle('dim', unknown.checked); };
    const desc = form.querySelector('[name=description]');
    desc.oninput = () => { el.querySelector('#cp-count').textContent = `${desc.value.length} / 2500`; };
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = form.querySelector('.form-error');
      const btn = form.querySelector('.cp-send');
      err.hidden = true; btn.disabled = true;
      try {
        const c = await post('/complaints', Object.fromEntries(new FormData(form).entries()));
        toast(`Denuncia ${c.number} enviada. La policía la revisará y te avisará aquí.`, 'success', { title: 'Denuncia registrada', iconName: 'gavel' });
        mine = await api('/complaints/mine');
        draw();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; }
    });
  };
  draw();
  ctx.onEvent = async (type) => {
    if (type !== 'complaint:you') return;
    mine = await api('/complaints/mine');
    const f = el.querySelector('#cp-form');
    if (!f?.description.value && !f?.accusedName.value) draw();
  };
}

/* =========================================================
   Policía: canal de denuncias
   ========================================================= */
const filter = { status: 'pendiente', q: '', mine: false };

function complaintCard(c, open) {
  const s = st(c.status);
  return html`<article class="cp-card ${open ? 'open' : ''}" style="--c:${s.color}" data-cp="${c.id}">
    <header class="cp-card-head" data-toggle="${c.id}">
      <div class="cp-card-ico" style="--k:${cat(c.category).color}">${icon(cat(c.category).icon)}</div>
      <div class="grow">
        <div class="cp-card-title"><b>${c.number}</b> ${catPill(c.category)} ${statusPill(c.status)}</div>
        <div class="cp-card-sub">
          <span>${icon('user', 'i-sm')} <b>${c.complainantName}</b></span>
          <span class="cp-arrow">${icon('chevron', 'i-sm')}</span>
          <span>${icon('target', 'i-sm')} ${c.accused ? html`<a href="#/policia/persona/${c.accused.id}" class="cp-link">${c.accused.name}</a>` : c.accusedName ? html`<b>${c.accusedName}</b>` : html`<em class="muted">Autor desconocido</em>`}</span>
        </div>
      </div>
      <div class="cp-card-when"><span>${timeAgo(c.createdAt)}</span>${c.assignedLabel ? html`<small>${icon('shield', 'i-sm')} ${c.assignedLabel}</small>` : html`<small class="muted">Sin asignar</small>`}</div>
    </header>
    <div class="cp-card-body">
      <div class="cp-facts">
        <div><span>Lugar</span><b>${c.place}</b></div>
        <div><span>Cuándo</span><b>${c.happenedAt || '—'}</b></div>
        <div><span>DNI denunciante</span><b>${c.complainantDni || '—'}</b></div>
        <div><span>Teléfono</span><b>${c.phone || '—'}</b></div>
      </div>
      <div class="cp-desc">${para(c.description)}</div>
      ${c.accusedInfo ? html`<div class="cp-extra">${icon('eye', 'i-sm')} <b>Datos del denunciado:</b> ${c.accusedInfo}</div>` : ''}
      ${c.witnesses ? html`<div class="cp-extra">${icon('users', 'i-sm')} <b>Testigos:</b> ${c.witnesses}</div>` : ''}
      ${c.evidence ? html`<div class="cp-extra">${icon('file', 'i-sm')} <b>Pruebas:</b> ${c.evidence}</div>` : ''}
      ${c.status === 'cerrada' && c.resolution ? html`<div class="cp-resolution">${icon('check', 'i-sm')} <b>Resolución:</b> ${c.resolution}</div>` : ''}
      <div class="cp-status-btns">
        ${['pendiente', 'investigando', 'cerrada'].map((k) => html`<button class="cp-sbtn ${c.status === k ? 'on' : ''}" style="--c:${st(k).color}" data-status="${k}" data-id="${c.id}" ${c.status === k ? 'disabled' : ''}>${icon(st(k).icon)} ${k === 'investigando' ? 'Investigando' : st(k).name}</button>`)}
      </div>
      <div class="cp-tools">
        ${c.complainant ? html`<a class="btn btn-sm" href="#/policia/persona/${c.complainant.id}">${icon('id', 'i-sm')} Ficha del denunciante</a>` : ''}
        ${c.accused ? html`<a class="btn btn-sm" href="#/policia/persona/${c.accused.id}">${icon('target', 'i-sm')} Ficha del denunciado</a>` : ''}
        ${c.assignedId !== state.me.id ? html`<button class="btn btn-sm" data-assign="${c.id}">${icon('shield', 'i-sm')} Llevarla yo</button>` : html`<span class="pill pill-c" style="--c:#3b82f6">${icon('shield', 'i-sm')} La llevas tú</span>`}
        <button class="btn btn-sm" data-note="${c.id}">${icon('lock', 'i-sm')} Nota interna</button>
        <button class="btn btn-sm" data-msg="${c.id}">${icon('chat', 'i-sm')} Mensaje al denunciante</button>
      </div>
      ${timeline(c, { police: true })}
    </div>
  </article>`;
}

export async function policeComplaintsView(el, _p, ctx) {
  const openIds = new Set();
  el.innerHTML = html`
    ${policeBanner()}${policeTabs('policia/denuncias')}
    <div id="cp-stats"></div>
    <div class="flex wrap mb" style="gap:10px;align-items:center">
      <div class="input-icon grow" style="min-width:240px">${icon('search')}<input class="input" id="cp-q" placeholder="Buscar por nº, denunciante, denunciado, DNI, lugar o hechos..." value="${filter.q}"></div>
    </div>
    <div class="chips mb" id="cp-filter"></div>
    <div id="cp-list">${loading()}</div>`;
  const list = el.querySelector('#cp-list');
  let gen = 0, data = null;

  const drawFilters = (counts) => {
    const items = [
      ['pendiente', 'Pendientes', counts.pendiente], ['investigando', 'En investigación', counts.investigando],
      ['cerrada', 'Cerradas', counts.cerrada], ['', 'Todas', counts.pendiente + counts.investigando + counts.cerrada],
    ];
    el.querySelector('#cp-filter').innerHTML = String(html`
      ${items.map(([k, label, n]) => html`<button class="chip ${!filter.mine && filter.status === k ? 'on' : ''}" data-s="${k}" style="${k ? `--c:${st(k).color}` : ''}">${k ? icon(st(k).icon, 'i-sm') : icon('list', 'i-sm')} ${label} <em>${n}</em></button>`)}
      <button class="chip ${filter.mine ? 'on' : ''}" data-s="__mine">${icon('shield', 'i-sm')} Las que llevo yo <em>${counts.mine}</em></button>`);
    el.querySelectorAll('#cp-filter [data-s]').forEach((b) => { b.onclick = () => {
      if (b.dataset.s === '__mine') { filter.mine = !filter.mine; filter.status = ''; } else { filter.status = b.dataset.s; filter.mine = false; }
      load();
    }; });
  };

  const load = async () => {
    const my = ++gen;
    const qs = new URLSearchParams({ status: filter.status, q: filter.q, ...(filter.mine ? { mine: '1' } : {}) });
    data = await api(`/complaints/police?${qs}`);
    if (my !== gen) return;
    const c = data.counts;
    el.querySelector('#cp-stats').innerHTML = String(html`<div class="grid grid-4 mb">
      ${['pendiente', 'investigando', 'cerrada'].map((k) => html`<div class="card stat" style="--c:${st(k).color}"><div class="stat-ico">${icon(st(k).icon)}</div><div class="stat-val">${c[k]}</div><div class="stat-lbl">${k === 'cerrada' ? 'Cerradas' : k === 'pendiente' ? 'Pendientes' : 'En investigación'}</div></div>`)}
      <div class="card stat" style="--c:#2f6bff"><div class="stat-ico">${icon('shield')}</div><div class="stat-val">${c.mine}</div><div class="stat-lbl">Las llevo yo</div></div>
    </div>`);
    drawFilters(c);
    if (!data.complaints.length) {
      list.innerHTML = String(emptyState('gavel', filter.q ? 'Sin resultados' : 'No hay denuncias aquí', filter.q ? 'Prueba con otra búsqueda.' : 'Cuando un ciudadano ponga una denuncia aparecerá en este canal.'));
      return;
    }
    if (!data.complaints.some((x) => openIds.has(x.id))) openIds.add(data.complaints[0].id);
    list.innerHTML = String(html`<div class="cp-list">${data.complaints.map((x) => complaintCard(x, openIds.has(x.id)))}</div>`);
    bind();
  };

  const find = (id) => data.complaints.find((x) => x.id === Number(id));
  const done = (msg) => async () => { if (msg) toast(msg, 'success'); await load(); };

  const setStatus = (c, status) => {
    const s = st(status);
    const closing = status === 'cerrada';
    modal({
      title: `${c.number} · ${closing ? 'Cerrar denuncia' : status === 'investigando' ? 'Poner en investigación' : 'Volver a pendiente'}`,
      iconName: s.icon, color: s.color,
      submitText: closing ? 'Cerrar denuncia' : status === 'investigando' ? 'Empezar a investigar' : 'Marcar pendiente',
      body: html`
        ${closing ? html`<div class="field"><span>Resolución rápida</span><div class="chips" id="cp-quick">
          ${['Autor identificado y detenido', 'Autor multado', 'Sin pruebas suficientes', 'Denuncia falsa', 'Retirada por el denunciante', 'Resuelta con mediación'].map((t) => html`<button type="button" class="chip" data-t="${t}">${t}</button>`)}
        </div></div>` : ''}
        <label class="field"><span>${closing ? 'Resolución (la ve el denunciante)' : 'Nota para el denunciante (opcional)'}</span><textarea class="input" name="note" rows="3" maxlength="800" placeholder="${closing ? '¿Cómo ha terminado la denuncia?' : status === 'investigando' ? 'Ej: ya estamos revisando las cámaras.' : ''}"></textarea></label>
        ${status === 'investigando' && c.assignedId && c.assignedId !== state.me.id ? html`<label class="check-row"><input type="checkbox" name="take"> Pasar a llevarla yo (ahora la lleva ${c.assignedLabel})</label>` : ''}
        <p class="hint" style="margin:0">${icon('bell', 'i-sm')} Al denunciante le llegará un aviso con el nuevo estado.</p>`,
      onOpen: (form) => form.querySelectorAll('#cp-quick [data-t]').forEach((b) => { b.onclick = () => { form.note.value = b.dataset.t; form.note.focus(); }; }),
      onSubmit: async (d) => {
        await post(`/complaints/police/${c.id}/status`, { status, note: d.note, take: d.take === 'on' });
        openIds.add(c.id);
        await done(`${c.number}: ${s.name}`)();
      },
    });
  };

  const noteModal = (c, isPublic) => modal({
    title: isPublic ? `Mensaje al denunciante · ${c.number}` : `Nota interna · ${c.number}`,
    iconName: isPublic ? 'chat' : 'lock', color: isPublic ? '#22c55e' : '#94a3b8', submitText: isPublic ? 'Enviar mensaje' : 'Guardar nota',
    body: html`<label class="field"><span>${isPublic ? `Lo leerá ${c.complainantName} en su tablet` : 'Solo la ve la policía'}</span><textarea class="input" name="body" rows="4" maxlength="1200" required></textarea></label>`,
    onSubmit: async (d) => { await post(`/complaints/police/${c.id}/notes`, { body: d.body, public: isPublic }); await done(isPublic ? 'Mensaje enviado al denunciante' : 'Nota guardada')(); },
  });

  const bind = () => {
    list.querySelectorAll('[data-toggle]').forEach((h) => { h.onclick = (e) => {
      if (e.target.closest('a')) return;
      const id = Number(h.dataset.toggle);
      const card = h.closest('.cp-card');
      card.classList.toggle('open');
      if (card.classList.contains('open')) openIds.add(id); else openIds.delete(id);
    }; });
    list.querySelectorAll('[data-status]').forEach((b) => { b.onclick = () => setStatus(find(b.dataset.id), b.dataset.status); });
    list.querySelectorAll('[data-assign]').forEach((b) => { b.onclick = async () => {
      try { await post(`/complaints/police/${b.dataset.assign}/assign`); await done('Ahora llevas tú esta denuncia')(); } catch (ex) { toast(ex.message, 'danger'); }
    }; });
    list.querySelectorAll('[data-note]').forEach((b) => { b.onclick = () => noteModal(find(b.dataset.note), false); });
    list.querySelectorAll('[data-msg]').forEach((b) => { b.onclick = () => noteModal(find(b.dataset.msg), true); });
  };

  el.querySelector('#cp-q').addEventListener('input', debounce((e) => { filter.q = e.target.value; load(); }, 250));
  await load();
  ctx.onEvent = (type) => { if (type.startsWith('complaint:') && !document.querySelector('.modal-backdrop')) load(); };
}

/** Lista compacta de denuncias contra una persona (para su ficha policial). */
export function complaintsAgainstList(rows) {
  if (!rows?.length) return emptyState('gavel', 'Sin denuncias', 'Nadie ha denunciado a esta persona.');
  return html`<div class="list">${rows.map((c) => html`<a class="row-item cp-row" href="#/policia/denuncias" style="--c:${st(c.status).color}">
    <div class="cp-row-ico" style="--k:${cat(c.category).color}">${icon(cat(c.category).icon, 'i-sm')}</div>
    <div class="row-main"><b>${c.number} · ${cat(c.category).name}</b><span>Denuncia de ${c.complainantName} · ${dateTime(c.createdAt)}</span></div>
    <div class="row-end">${statusPill(c.status)}</div>
  </a>`)}</div>`;
}
