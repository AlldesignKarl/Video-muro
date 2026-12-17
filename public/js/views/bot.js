// Bot de Discord (solo el creador): la clave que une la tablet con el panel del bot y el canal con todo lo que llega.
import { api, post } from '../api.js';
import { html, icon, toast, timeAgo, dateTime, emptyState, loading, modal, confirmDialog } from '../ui.js';
import { zoneBanner } from './common.js';

const COLOR = '#5865f2';
const KIND = {
  dni: ['id', 'DNI'],
  mensaje: ['chat', 'Mensaje'],
  test: ['plug', 'Prueba'],
};

async function copy(text, what = 'Copiado') {
  try { await navigator.clipboard.writeText(text); toast(`${what}.`, 'success', { iconName: 'copy' }); } catch { toast('No se ha podido copiar: selecciónalo y cópialo a mano.', 'info'); }
}

const PANEL = 'https://castelldefels-bot.vercel.app';

export async function botView(el, _p, ctx) {
  el.innerHTML = loading();
  let d = await api('/botpanel');
  let filter = 'todo';

  const eventHtml = (e) => {
    const [ic, label] = KIND[e.kind] || ['bell', e.kind];
    return html`<div class="bt-ev ${e.status === 'ok' ? 'ok' : 'bad'}" data-ev="${e.id}">
      <div class="bt-ev-ico">${icon(ic)}</div>
      <div class="grow" style="min-width:0">
        <div class="bt-ev-top"><b>${e.title}</b><span class="pill ${e.status === 'ok' ? 'pill-ok' : 'pill-danger'}">${e.status === 'ok' ? label : `${label} · error`}</span></div>
        ${e.detail ? html`<div class="bt-ev-detail">${e.detail}</div>` : ''}
        <div class="bt-ev-meta" title="${dateTime(e.createdAt)}">${icon('clock', 'i-sm')} ${timeAgo(e.createdAt)}${e.key ? html` · ${icon('key', 'i-sm')} ${e.key}` : ''}${e.user?.dni ? html` · ${icon('user', 'i-sm')} ${e.user.name} (${e.user.dni})` : ''}</div>
        ${e.data && e.status !== 'ok' ? html`<details class="bt-raw"><summary>Lo que mandó el bot</summary><pre class="mono">${JSON.stringify(e.data, null, 2)}</pre></details>` : ''}
      </div>
    </div>`;
  };
  const shown = () => d.events.filter((e) => filter === 'todo' || (filter === 'error' ? e.status !== 'ok' : e.kind === filter));

  const draw = () => {
    const okDni = d.events.filter((e) => e.kind === 'dni' && e.status === 'ok').length;
    el.innerHTML = html`
      ${zoneBanner({ color: COLOR, iconName: 'discord', title: 'Bot de Discord', subtitle: 'Solo lo ves tú. Una clave une la tablet con el panel del bot: los DNI que se hagan en Discord llegan aquí.', end: html`<span class="pill pill-gold">${icon('crown', 'i-sm')} Solo el creador</span>` })}
      <div class="grid bt-grid">
        <div>${linkCard()}</div>

        <div class="card bt-feed">
          <div class="card-head"><h2>${icon('radio')} Canal del bot</h2><span class="card-sub">${okDni} ${okDni === 1 ? "DNI recibido" : "DNI recibidos"}</span>
            ${d.events.length ? html`<button class="btn btn-sm btn-ghost" id="bt-clear">${icon('trash', 'i-sm')} Vaciar</button>` : ''}</div>
          <div class="tabs mb">${[['todo', 'Todo'], ['dni', 'DNI'], ['mensaje', 'Mensajes'], ['error', 'Errores']].map(([k, l]) => html`<button class="tab ${k === filter ? 'active' : ''}" data-bf="${k}">${l}</button>`)}</div>
          <div class="list" id="bt-list">${shown().length ? shown().map(eventHtml) : emptyState('discord', 'Nada todavía', 'Cuando el bot se conecte o mande un DNI, aparecerá aquí al momento.')}</div>
          ${d.more ? html`<button class="btn btn-sm btn-ghost mt" id="bt-more">Cargar más</button>` : ''}
        </div>
      </div>`;
    bind();
  };

  const o = () => d.official || {};
  const state = () => {
    if (!o().connected) return ['off', 'Sin clave', 'pill-warn'];
    if (!o().seen) return ['wait', 'Esperando al bot', 'pill-warn'];
    if (o().seen.status === 401) return ['bad', 'Clave incorrecta', 'pill-danger'];
    return ['ok', 'Conectado', 'pill-ok'];
  };
  const steps = (inModal) => html`<ol class="bt-steps">
      <li>${inModal ? 'Copia la dirección y la clave de arriba.' : o().connected ? 'Ya tienes una clave creada. Si no la tienes guardada, pulsa «Generar otra clave».' : html`Pulsa <b>Generar clave</b> aquí abajo y cópiala.`}</li>
      <li>Abre el <a href="${PANEL}" target="_blank" rel="noopener">panel del bot</a> → <b>📱 PDA (tablet)</b>.</li>
      <li>En <b>Dirección de la PDA</b> pega <span class="mono">${d.origin}</span> y en <b>Clave del bot</b> pega la clave entera.</li>
      <li>Activa <b>Conectada</b> y guarda.</li>
      <li>Pulsa <b>🔌 Probar conexión</b>: aquí se pondrá en verde. Luego <b>📤 Enviar todos los DNI a la PDA</b>.</li>
    </ol>`;
  const linkCard = () => {
    const [st, label, pill] = state();
    const sn = o().seen;
    const box = {
      off: ['alert', 'La tablet todavía no tiene clave para el bot.'],
      wait: ['clock', html`Clave creada (acaba en <span class="mono">${o().hint || '····'}</span>). <b>El bot todavía no ha llamado a la tablet</b>: haz los pasos de abajo en el panel del bot.`],
      bad: ['alert', html`El bot llamó ${sn ? timeAgo(sn.at) : ''} con una <b>clave que no vale</b>. Genera otra clave y pégala entera en el panel del bot.`],
      ok: ['check', html`Conectado. Última llamada del bot <b>${sn ? timeAgo(sn.at) : ''}</b>${o().last ? html` · último envío ${timeAgo(o().last.at)}: ${o().last.creado || 0} DNI nuevos, ${o().last.actualizado || 0} completados` : ''}.`],
    }[st];
    return html`<div class="card bt-official" style="--c:${COLOR}">
      <div class="card-head"><h2>${icon('key')} Conexión con el bot</h2><span class="pill ${pill}">${label}</span></div>
      <p class="hint" style="margin-top:0">Una sola clave para unir la tablet con el <b>panel del bot</b>. Con ella, cada DNI que alguien se haga en Discord con <b>/dni crear</b> le aparece en la tablet al entrar.</p>
      <div class="bt-seen ${st === 'ok' ? 'ok' : 'bad'}">${icon(box[0], 'i-sm')} <span>${box[1]}</span></div>
      <div class="bt-api">
        <div class="bt-line"><span class="pill">Dirección</span><code class="mono">${d.origin}</code><button class="icon-btn" data-copy="${d.origin}" title="Copiar">${icon('copy', 'i-sm')}</button></div>
      </div>
      ${steps()}
      ${o().source === 'env' ? html`<p class="hint">La clave está puesta en Vercel (BOT_LINK_KEY).</p>` : html`<div class="btn-row mt">
        <button class="btn ${o().connected ? '' : 'btn-primary'}" id="bt-gen">${icon(o().connected ? 'refresh' : 'key', 'i-sm')} ${o().connected ? 'Generar otra clave' : 'Generar clave'}</button>
        <a class="btn" href="${PANEL}" target="_blank" rel="noopener">${icon('discord', 'i-sm')} Abrir el panel del bot</a>
        ${o().connected ? html`<button class="btn btn-ghost" id="bt-off">${icon('x', 'i-sm')} Desconectar</button>` : ''}
      </div>`}
    </div>`;
  };

  const showKey = (key) => modal({
    title: 'Clave para el bot', iconName: 'key', color: COLOR, submitText: 'Copiar clave', cancelText: 'Ya la he pegado',
    body: html`<p class="hint" style="margin-top:0"><b>Cópiala ahora:</b> no se vuelve a enseñar. Pégala solo en el panel del bot, no se la pases a nadie.</p>
      <label class="field"><span>Dirección de la PDA</span><div class="mc-box"><code class="mc-code">${d.origin}</code></div></label>
      <button type="button" class="btn btn-sm" data-mcopy="${d.origin}">${icon('copy', 'i-sm')} Copiar dirección</button>
      <label class="field mt-s"><span>Clave del bot</span><div class="mc-box"><code class="mc-code" id="bt-key">${key}</code></div></label>
      ${steps(true)}`,
    onOpen: (m) => { m.querySelectorAll('[data-mcopy]').forEach((b) => { b.onclick = () => copy(b.dataset.mcopy, 'Dirección copiada'); }); },
    onSubmit: async () => { await copy(key, 'Clave copiada'); return true; },
  });

  const bind = () => {
    el.querySelectorAll('[data-copy]').forEach((b) => { b.onclick = () => copy(b.dataset.copy); });
    el.querySelectorAll('[data-bf]').forEach((b) => { b.onclick = () => { filter = b.dataset.bf; draw(); }; });
    el.querySelector('#bt-gen')?.addEventListener('click', async (e) => {
      if (o().connected && !await confirmDialog({ title: '¿Generar otra clave?', message: 'La clave de ahora deja de valer: tendrás que pegar la nueva en el panel del bot.', confirmText: 'Generar', iconName: 'key' })) return;
      e.target.disabled = true;
      try { const r = await post('/botpanel/link', {}); d.official = r.official; d.origin = r.origin; draw(); showKey(r.key); }
      catch (ex) { toast(ex.message, 'danger'); e.target.disabled = false; }
    });
    el.querySelector('#bt-off')?.addEventListener('click', async () => {
      if (!await confirmDialog({ title: '¿Desconectar el bot?', message: 'La clave deja de valer y el bot ya no podrá mandar DNI a la tablet.', confirmText: 'Desconectar', danger: true, iconName: 'key' })) return;
      try { d.official = (await post('/botpanel/link/delete', {})).official; draw(); toast('Bot desconectado.', 'success'); } catch (ex) { toast(ex.message, 'danger'); }
    });
    el.querySelector('#bt-clear')?.addEventListener('click', async () => {
      if (!await confirmDialog({ title: '¿Vaciar el canal?', message: 'Se borra el historial de lo recibido. Los DNI ya creados se quedan.', confirmText: 'Vaciar', danger: true })) return;
      try { await post('/botpanel/events/clear', {}); d.events = []; d.more = false; draw(); } catch (ex) { toast(ex.message, 'danger'); }
    });
    el.querySelector('#bt-more')?.addEventListener('click', async () => {
      const r = await api(`/botpanel?before=${d.events.at(-1)?.id || ''}`);
      d.events = [...d.events, ...r.events]; d.more = r.more; draw();
    });
  };

  draw();
  ctx.onEvent = async (type, data) => {
    if (type !== 'bot:event' || d.events.some((e) => e.id === data.id)) return;
    d.events = [data, ...d.events];
    try { d.official = (await api('/botpanel')).official; } catch { /* se queda como estaba */ }
    draw();
  };
}
