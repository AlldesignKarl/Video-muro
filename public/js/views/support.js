// PDA del ciudadano: Soporte (tickets al staff y mis sanciones) y Carnet de conducir (examen tipo test).
import { state, api, post } from '../api.js';
import { html, icon, money, dateTime, timeAgo, toast, emptyState, loading, modal, confirmDialog } from '../ui.js';
import { licenseMeter } from './common.js';

const ST = { abierto: ['pill-warn', 'Abierto'], cerrado: ['', 'Cerrado'] };
const SANC = { aviso: '#d97706', warn: '#ef4444', grave: '#991b1b' };

/** Un hilo de mensajes (lo usa también el staff). */
export function thread(messages, { staffView = false } = {}) {
  return html`<div class="tk-thread">${messages.map((m) => html`<div class="tk-msg ${m.staff ? 'staff' : 'user'} ${(staffView ? m.staff : !m.staff) ? 'mine' : ''}">
    <div class="tk-meta"><b>${m.staff ? html`${icon('crown', 'i-sm')} ` : ''}${m.label}</b><span>${dateTime(m.createdAt)}</span></div>
    <div class="tk-body">${m.body}</div></div>`)}</div>`;
}

/* =========================================================
   Soporte
   ========================================================= */
export async function supportView(el, params, ctx) {
  el.innerHTML = loading();
  let data = await api('/support');
  let open = params.id ? Number(params.id) : null;
  let ticket = null;
  if (open) { try { ticket = await api(`/support/tickets/${open}`); } catch (ex) { toast(ex.message, 'danger'); open = null; } }

  const newTicket = () => modal({
    title: 'Abrir un ticket', iconName: 'chat', color: '#f2b84b', submitText: 'Enviar al staff',
    body: html`<p class="muted" style="margin-top:0">Lo leerá el staff del servidor y te contestará aquí. Te llegará un aviso a la tablet.</p>
      <label class="field"><span>¿De qué va?</span><select class="input" name="category" required>${Object.entries(data.categories).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select></label>
      <label class="field"><span>Asunto</span><input class="input" name="subject" maxlength="80" required placeholder="Ej.: Me han matado sin rol en el banco"></label>
      <label class="field"><span>Cuéntalo</span><textarea class="input" name="body" rows="5" maxlength="1500" required placeholder="Qué ha pasado, cuándo, con quién (usuario de Roblox si lo sabes)..."></textarea></label>`,
    onSubmit: async (f) => {
      const t = await post('/support/tickets', f);
      toast('Ticket enviado: el staff te contestará aquí.', 'success', { iconName: 'chat' });
      location.hash = `#/soporte/${t.id}`;
    },
  });

  const drawTicket = () => {
    const t = ticket;
    el.innerHTML = html`
      <div class="page-head"><div><button class="btn btn-sm btn-ghost" data-go="soporte">${icon('back', 'i-sm')} Soporte</button>
        <h1 style="margin-top:6px">${t.subject}</h1><p>Ticket nº ${t.id} · ${t.categoryName} · abierto ${timeAgo(t.createdAt)}</p></div>
        <span class="pill ${ST[t.status][0]}">${ST[t.status][1]}</span></div>
      <div class="card">
        ${thread(t.messages)}
        ${t.status === 'abierto' ? html`<form class="tk-reply" id="tk-reply"><textarea class="input" name="body" rows="2" maxlength="1500" required placeholder="Escribe al staff..."></textarea>
            <div class="btn-row" style="margin:8px 0 0"><button class="btn btn-primary">${icon('send', 'i-sm')} Enviar</button><button type="button" class="btn btn-ghost" id="tk-close">${icon('check', 'i-sm')} Ya está resuelto, cerrar</button></div></form>`
          : html`<div class="form-info" style="margin-top:12px">${icon('lock')} <span>Ticket cerrado ${timeAgo(t.closedAt)}. Si necesitas algo más, abre otro.</span></div>`}
      </div>`;
    el.querySelector('#tk-reply')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = e.target.body.value.trim(); if (!body) return;
      const b = e.target.querySelector('button'); b.disabled = true;
      try { ticket = await post(`/support/tickets/${t.id}/messages`, { body }); drawTicket(); } catch (ex) { toast(ex.message, 'danger'); b.disabled = false; }
    });
    el.querySelector('#tk-close')?.addEventListener('click', async () => {
      if (!(await confirmDialog({ title: 'Cerrar ticket', message: '¿Ya está todo resuelto? El ticket se cerrará.', confirmText: 'Cerrar ticket' }))) return;
      ticket = await post(`/support/tickets/${t.id}/close`, {}); drawTicket();
    });
    el.querySelector('.tk-thread')?.lastElementChild?.scrollIntoView({ block: 'nearest' });
  };

  const drawList = () => {
    const active = data.sanctions.filter((s) => !s.revoked);
    el.innerHTML = html`
      <div class="page-head"><div><h1>Soporte</h1><p>Habla con el staff del servidor y consulta tus sanciones.</p></div>
        <button class="btn btn-primary" id="tk-new">${icon('plus')} Abrir un ticket</button></div>
      <div class="grid grid-2">
        <div class="card">
          <div class="card-head"><h2>${icon('chat')} Mis tickets</h2></div>
          ${data.tickets.length ? html`<div class="tk-list">${data.tickets.map((t) => html`<button class="tk-row" data-go="soporte/${t.id}">
              <div class="grow"><b>${t.subject}</b><span>${t.categoryName} · ${timeAgo(t.updatedAt)}${t.lastFromStaff ? ' · el staff ha contestado' : ''}</span></div>
              ${t.lastFromStaff && t.status === 'abierto' ? html`<span class="pill pill-gold">Respuesta</span>` : ''}<span class="pill ${ST[t.status][0]}">${ST[t.status][1]}</span></button>`)}</div>`
            : emptyState('chat', 'Sin tickets', '¿Una duda, un problema con otro jugador o un fallo? Abre un ticket y el staff te contesta aquí.')}
        </div>
        <div class="card">
          <div class="card-head"><h2>${icon('gavel')} Mis sanciones</h2>${active.length ? html`<span class="pill pill-danger">${active.length} activa${active.length > 1 ? 's' : ''}</span>` : html`<span class="pill pill-ok">Limpio</span>`}</div>
          ${data.sanctions.length ? html`<div class="sn-list">${data.sanctions.map((s) => html`<div class="sn-row ${s.revoked ? 'revoked' : ''}" style="--c:${SANC[s.type] || '#ef4444'}">
              <span class="sn-type">${s.typeName}</span>
              <div class="grow"><b>${s.reason}</b><span>${s.by} · ${dateTime(s.createdAt)}${s.revoked ? ` · retirada por ${s.revokedBy}` : ''}</span></div></div>`)}</div>
            <p class="hint mt">¿No estás de acuerdo? Abre un ticket de tipo «Apelar una sanción».</p>`
            : emptyState('check', 'Sin sanciones', 'No tienes ningún aviso ni warn del staff. ¡Sigue así!')}
        </div>
      </div>`;
    el.querySelector('#tk-new').onclick = newTicket;
  };

  const draw = () => (open && ticket ? drawTicket() : drawList());
  draw();
  ctx.onEvent = async (type, d) => {
    if (type === 'ticket:reply' && open && d.id === open) { ticket = await api(`/support/tickets/${open}`); drawTicket(); }
    else if ((type === 'ticket:reply' || type === 'sanction:new') && !open) { data = await api('/support'); drawList(); }
  };
}

/* =========================================================
   Carnet de conducir
   ========================================================= */
export async function carnetView(el, _p, ctx) {
  el.innerHTML = loading();
  let s = await api('/my/carnet');
  let answers = [];
  let result = null;
  let timer = null;

  const startExam = async () => {
    const r = s.rules;
    if (!(await confirmDialog({ title: 'Examen teórico', message: `Son ${r.questions} preguntas tipo test y tienes ${r.minutes} minutos. Apruebas con ${r.pass} aciertos. La tasa son ${money(r.fee)} y se cobra al empezar.`, confirmText: `Empezar · ${money(r.fee)}`, iconName: 'id' }))) return;
    try { s = await post('/my/carnet/exam', {}); answers = new Array(s.exam.questions.length).fill(null); result = null; draw(); } catch (ex) { toast(ex.message, 'danger'); }
  };

  const submit = async (force = false) => {
    const left = answers.filter((a) => a == null).length;
    if (!force && left && !(await confirmDialog({ title: 'Entregar examen', message: `Te quedan ${left} pregunta(s) sin contestar: contarán como fallo.`, confirmText: 'Entregar igualmente' }))) return;
    try {
      result = await post(`/my/carnet/exam/${s.exam.id}/submit`, { answers });
      s = result.status;
      if (result.passed) { state.me.license = s.license; toast(`¡Aprobado con ${result.score}/${result.total}! Ya tienes el carnet.`, 'success', { title: 'Carnet de conducir', iconName: 'check' }); }
      draw();
    } catch (ex) { toast(ex.message, 'danger'); }
  };

  const tick = () => {
    const t = el.querySelector('#ex-time');
    if (!t || !s.exam) { clearInterval(timer); return; }
    const ms = s.exam.endsAt - Date.now();
    if (ms <= 0) { clearInterval(timer); submit(true); return; }
    t.textContent = `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
    t.classList.toggle('low', ms < 60000);
  };

  const drawExam = () => {
    const ex = s.exam;
    const done = answers.filter((a) => a != null).length;
    el.innerHTML = html`
      <div class="page-head"><div><h1>Examen teórico</h1><p>Carnet de conducir · ${ex.questions.length} preguntas · apruebas con ${s.rules.pass}</p></div>
        <div class="ex-timer">${icon('clock', 'i-sm')} <b id="ex-time">--:--</b></div></div>
      <div class="ex-progress"><i style="width:${(done / ex.questions.length) * 100}%"></i><span>${done} / ${ex.questions.length} contestadas</span></div>
      <div class="ex-list">${ex.questions.map((q) => html`<div class="card ex-q ${answers[q.n] != null ? 'done' : ''}">
        <div class="ex-n">Pregunta ${q.n + 1}</div><h3>${q.text}</h3>
        <div class="ex-opts">${q.options.map((o, i) => html`<button class="ex-opt ${answers[q.n] === i ? 'on' : ''}" data-q="${q.n}" data-o="${i}"><span>${'ABCD'[i]}</span>${o}</button>`)}</div></div>`)}</div>
      <div class="btn-row" style="justify-content:flex-end"><button class="btn btn-primary btn-lg" id="ex-submit">${icon('check')} Entregar examen</button></div>`;
    el.querySelectorAll('[data-q]').forEach((b) => {
      b.onclick = () => {
        answers[Number(b.dataset.q)] = Number(b.dataset.o);
        const card = b.closest('.ex-q'); card.classList.add('done');
        card.querySelectorAll('.ex-opt').forEach((x) => x.classList.toggle('on', x === b));
        const n = answers.filter((a) => a != null).length;
        el.querySelector('.ex-progress i').style.width = `${(n / ex.questions.length) * 100}%`;
        el.querySelector('.ex-progress span').textContent = `${n} / ${ex.questions.length} contestadas`;
      };
    });
    el.querySelector('#ex-submit').onclick = () => submit(false);
    clearInterval(timer); timer = setInterval(tick, 500); tick();
  };

  const drawHome = () => {
    const lic = s.license;
    const wait = s.retryAt && s.retryAt > Date.now() ? Math.ceil((s.retryAt - Date.now()) / 60000) : 0;
    el.innerHTML = html`
      <div class="page-head"><div><h1>Carnet de conducir</h1><p>DGT · Examen teórico tipo test y puntos del carnet.</p></div>
        <span class="pill ${s.has ? 'pill-ok' : 'pill-warn'}">${s.has ? 'Con carnet' : 'Sin carnet'}</span></div>
      ${result ? html`<div class="card mb ex-result ${result.passed ? 'ok' : 'ko'}">
          <div class="ex-score"><b>${result.score}/${result.total}</b><span>${result.passed ? '¡APROBADO!' : 'Suspendido'}</span></div>
          <p>${result.passed ? 'Enhorabuena: ya tienes tu carnet de conducir. Ya puedes matricular vehículos.' : `Necesitabas ${s.rules.pass} aciertos. Podrás repetirlo en ${s.rules.retryMinutes} minutos.`}${result.late ? ' (Se acabó el tiempo.)' : ''}</p>
          <details><summary>Ver las respuestas</summary>${result.detail.map((d) => html`<div class="ex-rev ${d.ok ? 'ok' : 'ko'}"><b>${d.n + 1}. ${d.text}</b>
            <span>${d.ok ? icon('check', 'i-sm') : icon('x', 'i-sm')} Tu respuesta: ${d.picked == null ? 'sin contestar' : d.options[d.picked]}${d.ok ? '' : html` · <em>Correcta: ${d.options[d.correct]}</em>`}</span></div>`)}</details>
        </div>` : ''}
      <div class="grid grid-2">
        <div class="card carnet-card ${s.has ? 'has' : ''}">
          <div class="cc-head">${icon('id')}<div><b>Permiso de conducción</b><span>Clase B · ${state.me.name}</span></div></div>
          ${s.has ? html`<p>${lic.convalidated ? 'Convalidado (tenías el DNI antes del examen).' : `Aprobado el ${dateTime(lic.since)}.`}</p>${licenseMeter(lic, { compact: true })}`
            : html`<p>Aún no tienes el carnet. Sin él no puedes matricular vehículos y la policía te verá «Sin carnet».</p>`}
        </div>
        <div class="card">
          <div class="card-head"><h2>${icon('file')} Examen teórico</h2></div>
          ${s.has ? html`<p class="muted">Ya tienes el carnet: no necesitas examinarte.</p>` : html`
            <ul class="ex-rules"><li>${s.rules.questions} preguntas tipo test al azar</li><li>Apruebas con <b>${s.rules.pass}</b> aciertos</li><li>${s.rules.minutes} minutos para contestar</li><li>Tasa: <b>${money(s.rules.fee)}</b> (tienes ${money(s.money)})</li><li>Si suspendes, esperas ${s.rules.retryMinutes} min</li></ul>
            ${wait ? html`<div class="form-error">${icon('clock')} <span>Podrás repetir el examen en ${wait} min.</span></div>`
              : html`<button class="btn btn-primary btn-lg btn-block" id="ex-start">${icon('file')} Empezar el examen · ${money(s.rules.fee)}</button>`}`}
          ${s.history.length ? html`<div class="ex-hist mt">${s.history.map((h) => html`<span class="pill ${h.passed ? 'pill-ok' : 'pill-danger'}">${h.score}/${h.total} · ${timeAgo(h.at)}</span>`)}</div>` : ''}
        </div>
      </div>`;
    el.querySelector('#ex-start')?.addEventListener('click', startExam);
  };

  const draw = () => { if (s.exam && !result) { if (!answers.length) answers = new Array(s.exam.questions.length).fill(null); drawExam(); } else { clearInterval(timer); drawHome(); } };
  draw();
  ctx.cleanup = () => clearInterval(timer);
}
