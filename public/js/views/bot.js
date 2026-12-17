// Bot de Discord (solo el creador): claves de la API, cómo conectarlo y el canal con todo lo que llega.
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

const exampleDni = `{
  "discordId": "123456789012345678",
  "discordName": "carlos_99",
  "firstName": "Carlos",
  "lastName1": "García",
  "lastName2": "López",
  "sex": "M",
  "birthDate": "2000-05-14",
  "roblox": "carlitos_rp"
}`;
const exampleJs = (base) => `// Desde tu bot (Node 18+). Guarda la clave en una variable de entorno, nunca en el código.
const TABLET = '${base}';
const res = await fetch(TABLET + '/dni', {
  method: 'POST',
  headers: { 'Authorization': 'Bearer ' + process.env.TABLET_KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    discordId: interaction.user.id, discordName: interaction.user.username,
    firstName: 'Carlos', lastName1: 'García', lastName2: 'López',
    sex: 'M', birthDate: '14/05/2000', roblox: 'carlitos_rp',
  }),
});
const data = await res.json();
if (data.ok) await interaction.reply('DNI ' + data.dni.dni + ' creado en la tablet.');
else await interaction.reply({ content: data.error, ephemeral: true });`;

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
      ${zoneBanner({ color: COLOR, iconName: 'discord', title: 'Bot de Discord', subtitle: 'Solo lo ves tú. Crea una clave, ponla en tu bot y lo que haga en Discord (DNI, avisos…) llega aquí y a la tablet.', end: html`<span class="pill pill-gold">${icon('crown', 'i-sm')} Solo el creador</span>` })}
      <div class="grid bt-grid">
        <div>
          <div class="card bt-official" style="--c:${COLOR}">
            <div class="card-head"><h2>${icon('discord')} Tu bot de Castelldefels RP</h2>${d.official?.connected ? html`<span class="pill pill-ok">Conectado</span>` : html`<span class="pill pill-warn">Sin clave</span>`}</div>
            <p class="hint" style="margin-top:0">El bot que hace los DNI con <b>/dni crear</b>. Su clave se crea en <b>Administración → Discord</b> y se pega en el panel del bot. Cada DNI que mande sale en el canal de aquí al lado.</p>
            ${d.official?.connected ? html`<p class="hint">Clave <span class="mono">crp_••••${d.official.hint || ''}</span>${d.official.source === 'env' ? ' (puesta en Vercel)' : ''}${d.official.last ? html` · última vez ${timeAgo(d.official.last.at)}: ${d.official.last.creado || 0} creados, ${d.official.last.actualizado || 0} completados${d.official.last.error ? `, ${d.official.last.error} con error` : ''}` : ' · todavía no ha mandado nada'}</p>` : ''}
            ${(() => { const sn = d.official?.seen; if (!sn) return html`<div class="bt-seen bad">${icon('alert', 'i-sm')} <span>El bot <b>todavía no ha llamado nunca</b> a la tablet. Revisa en el panel del bot (apartado PDA) que estén puestas la dirección <span class="mono">${new URL(d.base).origin}</span> y la clave, que el interruptor esté activado y pulsa «Probar conexión».</span></div>`;
              const ok = sn.status === 200;
              return html`<div class="bt-seen ${ok ? 'ok' : 'bad'}">${icon(ok ? 'check' : 'alert', 'i-sm')} <span>Última llamada del bot: <b>${timeAgo(sn.at)}</b> (${sn.method} ${sn.path}) · ${ok ? 'clave correcta' : sn.status === 401 ? html`<b>clave incorrecta</b>: vuelve a generar la clave y pégala entera en el panel del bot` : 'demasiadas peticiones'}</span></div>`; })()}
            <button class="btn btn-sm" data-go="admin/discord">${icon('key', 'i-sm')} ${d.official?.connected ? 'Cambiar su clave' : 'Crear su clave'}</button>
          </div>

          <div class="card mt" style="--c:${COLOR}">
            <div class="card-head"><h2>${icon('key')} Claves para otros bots (API)</h2><span class="card-sub">${d.keys.length} ${d.keys.length === 1 ? 'clave' : 'claves'}</span></div>
            <form class="bt-new" id="bt-new" autocomplete="off">
              <input class="input" name="name" maxlength="40" placeholder="Nombre (ej: Bot DNI)">
              <button class="btn btn-primary">${icon('plus', 'i-sm')} Crear clave</button>
            </form>
            <div class="list mt-s">${d.keys.length ? d.keys.map((k) => html`<div class="bt-key">
                <div class="grow" style="min-width:0"><b>${k.name}</b><span class="mono dim">${k.hint}</span>
                  <small class="dim">Creada ${timeAgo(k.createdAt)} · ${k.lastUsedAt ? `usada ${timeAgo(k.lastUsedAt)} (${k.uses} ${k.uses === 1 ? 'vez' : 'veces'})` : 'sin usar todavía'}</small></div>
                <button class="btn btn-sm btn-ghost" data-kdel="${k.id}" title="Borrar: el bot que la use deja de poder entrar">${icon('trash', 'i-sm')} Borrar</button>
              </div>`) : html`<p class="hint">Para cualquier otro bot o programa que quieras conectar. Crea una clave y pégala en él.</p>`}</div>
            <p class="hint">La clave entera solo se ve al crearla: la tablet guarda una huella, no la clave. Si la pierdes o alguien la ve, bórrala y crea otra.</p>
          </div>

          <div class="card mt">
            <div class="card-head"><h2>${icon('terminal')} Cómo conectar el bot</h2></div>
            <ol class="bt-steps">
              <li>Crea una clave aquí arriba y cópiala.</li>
              <li>En tu bot, guárdala como variable secreta (por ejemplo <code>TABLET_KEY</code>).</li>
              <li>Cada vez que tu bot cree un DNI en Discord, que mande una petición a la tablet:</li>
            </ol>
            <div class="bt-api">
              <div class="bt-line"><span class="pill">Dirección</span><code class="mono">${d.base}</code><button class="icon-btn" data-copy="${d.base}" title="Copiar">${icon('copy', 'i-sm')}</button></div>
              <div class="bt-line"><span class="pill">Cabecera</span><code class="mono">Authorization: Bearer crp_…</code></div>
            </div>
            <table class="bt-ep">
              <tr><td><span class="pill pill-ok">POST</span></td><td class="mono">/dni</td><td>Crea el DNI de esa persona (o completa el automático). Con <code>"update": true</code> cambia uno que ya existe.</td></tr>
              <tr><td><span class="pill">GET</span></td><td class="mono">/dni/:discordId</td><td>Devuelve el DNI de esa persona.</td></tr>
              <tr><td><span class="pill pill-ok">POST</span></td><td class="mono">/mensaje</td><td>Cualquier otro aviso: <code>{"title": "...", "text": "..."}</code>. Sale en el canal de aquí al lado.</td></tr>
              <tr><td><span class="pill">GET</span></td><td class="mono">/ping</td><td>Comprueba que la clave funciona.</td></tr>
            </table>
            <details class="bt-raw" open><summary>Datos del DNI (JSON)</summary>
              <p class="hint">Obligatorios: <b>discordId</b>, <b>firstName</b>, <b>lastName1</b>, <b>sex</b> (M/F o hombre/mujer) y <b>birthDate</b> (2000-05-14 o 14/05/2000). Opcionales: lastName2, birthPlace, address, roblox, discordName y <code>"announce": true</code> para publicarlo también en el canal de DNI de Discord. También vale en español: nombre, apellido1, apellido2, sexo, fechaNacimiento, domicilio.</p>
              <pre class="mono">${exampleDni}</pre><button class="btn btn-sm btn-ghost" data-copy="${exampleDni}">${icon('copy', 'i-sm')} Copiar</button>
            </details>
            <details class="bt-raw"><summary>Ejemplo para un bot de JavaScript (discord.js)</summary>
              <pre class="mono">${exampleJs(d.base)}</pre><button class="btn btn-sm btn-ghost" data-copy="${exampleJs(d.base)}">${icon('copy', 'i-sm')} Copiar</button>
            </details>
            <p class="hint">Si quien hace el DNI aún no ha entrado nunca en la tablet, se le guarda igual: cuando entre con Discord ya lo tendrá.</p>
          </div>
        </div>

        <div class="card bt-feed">
          <div class="card-head"><h2>${icon('radio')} Canal del bot</h2><span class="card-sub">${okDni} ${okDni === 1 ? "DNI recibido" : "DNI recibidos"}</span>
            ${d.events.length ? html`<button class="btn btn-sm btn-ghost" id="bt-clear">${icon('trash', 'i-sm')} Vaciar</button>` : ''}</div>
          <div class="tabs mb">${[['todo', 'Todo'], ['dni', 'DNI'], ['mensaje', 'Mensajes'], ['error', 'Errores']].map(([k, l]) => html`<button class="tab ${k === filter ? 'active' : ''}" data-bf="${k}">${l}</button>`)}</div>
          <div class="list" id="bt-list">${shown().length ? shown().map(eventHtml) : emptyState('discord', 'Nada todavía', 'Cuando tu bot mande algo con su clave, aparecerá aquí al momento.')}</div>
          ${d.more ? html`<button class="btn btn-sm btn-ghost mt" id="bt-more">Cargar más</button>` : ''}
        </div>
      </div>`;
    bind();
  };

  const showKey = (key) => modal({
    title: 'Tu clave nueva', iconName: 'key', color: COLOR, submitText: 'Copiar clave', cancelText: 'Ya la he guardado',
    body: html`<p class="hint" style="margin-top:0"><b>Cópiala ahora:</b> no se vuelve a enseñar. Pégala en tu bot como variable secreta y no la compartas.</p>
      <div class="mc-box"><code class="mc-code" id="bt-key">${key}</code></div>
      <div class="btn-row mt-s"><button type="button" class="btn btn-sm" id="bt-try">${icon('plug', 'i-sm')} Probar la clave</button><span class="hint" id="bt-try-out"></span></div>`,
    onOpen: (m) => {
      m.querySelector('#bt-try').onclick = async () => {
        const out = m.querySelector('#bt-try-out');
        try {
          const r = await fetch(`${new URL(d.base).pathname}/ping`, { headers: { Authorization: `Bearer ${key}` } });
          const j = await r.json();
          out.textContent = j.ok ? '✓ Funciona' : j.error;
        } catch { out.textContent = 'No se ha podido probar.'; }
      };
    },
    onSubmit: async () => { await copy(key, 'Clave copiada'); return true; },
  });

  const bind = () => {
    el.querySelectorAll('[data-copy]').forEach((b) => { b.onclick = () => copy(b.dataset.copy); });
    el.querySelectorAll('[data-bf]').forEach((b) => { b.onclick = () => { filter = b.dataset.bf; draw(); }; });
    el.querySelector('#bt-new').onsubmit = async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('button'); btn.disabled = true;
      try {
        const r = await post('/botpanel/keys', { name: e.target.name.value.trim() || 'Bot de Discord' });
        d.keys = r.keys; draw(); showKey(r.key);
      } catch (ex) { toast(ex.message, 'danger'); btn.disabled = false; }
    };
    el.querySelectorAll('[data-kdel]').forEach((b) => {
      b.onclick = async () => {
        if (!await confirmDialog({ title: '¿Borrar la clave?', message: 'El bot que la use dejará de poder mandar nada a la tablet.', confirmText: 'Borrar', danger: true, iconName: 'key' })) return;
        try { d.keys = (await post(`/botpanel/keys/${b.dataset.kdel}/delete`, {})).keys; draw(); toast('Clave borrada.', 'success'); } catch (ex) { toast(ex.message, 'danger'); }
      };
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
  ctx.onEvent = (type, data) => {
    if (type !== 'bot:event' || d.events.some((e) => e.id === data.id)) return;
    d.events = [data, ...d.events];
    const k = d.keys.find((x) => x.name === data.key);
    if (k) { k.lastUsedAt = data.createdAt; k.uses += 1; }
    draw();
  };
}
