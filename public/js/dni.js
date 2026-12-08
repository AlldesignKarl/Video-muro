// Tarjeta del DNI (anverso y reverso) con zona MRZ calculada como la real (ICAO 9303, TD1).
import { html, raw, icon } from './ui.js';

const strip = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
const mrzText = (s) => strip(s).replace(/[^A-Z0-9]+/g, '<');

function checkDigit(s) {
  const w = [7, 3, 1];
  let sum = 0;
  [...s].forEach((c, i) => {
    const v = c === '<' ? 0 : /\d/.test(c) ? Number(c) : c.charCodeAt(0) - 55;
    sum += v * w[i % 3];
  });
  return String(sum % 10);
}

const yymmdd = (d) => {
  const x = new Date(d);
  if (Number.isNaN(x.getTime())) return '<<<<<<';
  return String(x.getFullYear()).slice(2) + String(x.getMonth() + 1).padStart(2, '0') + String(x.getDate()).padStart(2, '0');
};

export function mrz(d) {
  const soporte = (d.soporte || 'CAA000000').padEnd(9, '<').slice(0, 9);
  const l1 = (`IDESP${soporte}${checkDigit(soporte)}${d.dni || ''}`).padEnd(30, '<').slice(0, 30);
  const birth = yymmdd(d.birthDate), exp = yymmdd(d.expiresAt);
  const sex = d.sex === 'F' ? 'F' : d.sex === 'M' ? 'M' : '<';
  let l2 = `${birth}${checkDigit(birth)}${sex}${exp}${checkDigit(exp)}ESP${'<'.repeat(11)}`;
  l2 += checkDigit(l1.slice(5, 30) + l2.slice(0, 7) + l2.slice(8, 15) + l2.slice(18, 29));
  const surnames = [mrzText(d.lastName1), mrzText(d.lastName2)].filter(Boolean).join('<');
  const l3 = (`${surnames}<<${mrzText(d.firstName)}`).padEnd(30, '<').slice(0, 30);
  return [l1, l2, l3];
}

export const dmy = (d) => {
  const x = new Date(d);
  if (Number.isNaN(x.getTime())) return '';
  return `${String(x.getDate()).padStart(2, '0')} ${String(x.getMonth() + 1).padStart(2, '0')} ${x.getFullYear()}`;
};

/* Fondo de seguridad (guilloché) generado */
let guilId = 0;
export function guilloche(back = false) {
  const id = `g${++guilId}`;
  const W = 856, H = 540;
  let paths = '';
  for (let k = 0; k < 34; k++) {
    const base = -20 + k * 17;
    const amp = 9 + (k % 5) * 2.2;
    const f = 0.012 + (k % 3) * 0.002;
    const ph = k * 0.7;
    let d = '';
    for (let x = 0; x <= W; x += 12) {
      const y = base + Math.sin(x * f + ph) * amp + Math.sin(x * 0.004 + k) * 14;
      d += `${x === 0 ? 'M' : 'L'}${x} ${y.toFixed(1)}`;
    }
    paths += `<path d="${d}"/>`;
  }
  let rosette = '';
  const cx = back ? 640 : 610, cy = back ? 170 : 330;
  for (let i = 0; i < 36; i++) rosette += `<ellipse cx="${cx}" cy="${cy}" rx="160" ry="52" transform="rotate(${i * 5} ${cx} ${cy})"/>`;
  let rosette2 = '';
  for (let i = 0; i < 24; i++) rosette2 += `<ellipse cx="${back ? 150 : 170}" cy="${back ? 330 : 420}" rx="110" ry="34" transform="rotate(${i * 7.5} ${back ? 150 : 170} ${back ? 330 : 420})"/>`;
  return raw(`<svg class="dni-guil" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="0" x2="1"><stop offset="0" stop-color="#b0567f"/><stop offset=".5" stop-color="#7b8a3c"/><stop offset="1" stop-color="#3f6f9e"/></linearGradient></defs>
    <g fill="none" stroke="url(#${id})" stroke-width=".9" opacity=".22">${paths}</g>
    <g fill="none" stroke="url(#${id})" stroke-width=".7" opacity=".2">${rosette}</g>
    <g fill="none" stroke="url(#${id})" stroke-width=".7" opacity=".16">${rosette2}</g>
  </svg>`);
}

export function euFlag() {
  let stars = '';
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const x = 43 + Math.cos(a) * 20, y = 30.5 + Math.sin(a) * 20;
    let pts = '';
    for (let j = 0; j < 10; j++) {
      const r = j % 2 ? 1.5 : 3.6;
      const b = -Math.PI / 2 + (j * Math.PI) / 5;
      pts += `${(x + Math.cos(b) * r).toFixed(2)},${(y + Math.sin(b) * r).toFixed(2)} `;
    }
    stars += `<polygon points="${pts}" fill="#ffcc00"/>`;
  }
  return raw(`<svg viewBox="0 0 86 61">${stars}</svg>`);
}

export const chip = raw(`<svg viewBox="0 0 130 100"><defs><linearGradient id="chipg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7e2a0"/><stop offset=".5" stop-color="#d7b257"/><stop offset="1" stop-color="#b88f32"/></linearGradient></defs>
  <rect width="130" height="100" fill="url(#chipg)"/><g fill="none" stroke="#8a6a1f" stroke-width="2.2" opacity=".75">
  <path d="M0 33h40M0 67h40M90 33h40M90 67h40M40 0v100M90 0v100M40 50h50M65 0v22M65 78v22"/><rect x="48" y="22" width="34" height="56" rx="8"/></g></svg>`);

const crest = raw(`<svg viewBox="0 0 120 140"><path d="M60 4 112 22v44c0 34-24 56-52 70C32 122 8 100 8 66V22z" fill="none" stroke="#1b2440" stroke-width="5"/><path d="M30 92V58h8v-8h8v8h8V44h12v14h8v-8h8v8h8v34z" fill="#1b2440"/></svg>`);

export function signature(d) {
  const first = d.firstName ? d.firstName[0] + '.' : '';
  return `${first} ${d.lastName1 || ''}`.trim();
}

/**
 * Tarjeta DNI. d = datos del DNI, photo = URL del avatar de Discord.
 * opts.flip: se gira al pulsar; opts.placeholder: muestra campos vacíos en gris.
 */
export function dniCard(d, photo, { flip = true, size = '', id = '' } = {}) {
  d = d || {};
  const ph = (v, fallback) => (v ? v : raw(`<span class="dni-placeholder">${fallback}</span>`));
  const [l1, l2, l3] = mrz(d);
  const micro = 'CASTELLDEFELS RP · '.repeat(20);
  return html`
  <div class="dni-wrap ${size}" ${flip ? raw('data-flip') : ''} ${id ? raw(`id="${id}"`) : ''}>
    <div class="dni-inner">
      <div class="dni dni-front">
        ${guilloche(false)}
        <div class="dni-crest">${crest}</div>
        <div class="dni-micro">${micro}</div>
        <div class="dni-head">
          <div class="eu-flag">${euFlag()}<span>ES</span></div>
          <div class="dni-title"><b>ESPAÑA</b><span>DOCUMENTO NACIONAL DE IDENTIDAD</span><small>IDENTITY CARD</small></div>
          <div class="dni-num"><small>DNI</small><b>${ph(d.dni, '00000000T')}</b></div>
        </div>
        <div class="dni-photo">${photo ? html`<img src="${photo}" alt="" referrerpolicy="no-referrer">` : html`<div class="dni-photo-empty">FOTO</div>`}</div>
        <div class="dni-holo"></div>
        <div class="dni-fields">
          <div class="dni-f"><label>APELLIDOS / SURNAMES</label><div>${ph(d.lastName1, d.dni ? 'POR COMPLETAR' : 'PRIMER APELLIDO')}</div><div>${d.lastName2 || raw('&nbsp;')}</div></div>
          <div class="dni-f"><label>NOMBRE / NAME</label><div>${ph(d.firstName, 'NOMBRE')}</div></div>
          <div class="dni-frow">
            <div class="dni-f"><label>SEXO / SEX</label><div>${ph(d.sex, '-')}</div></div>
            <div class="dni-f"><label>NACIONALIDAD / NATIONALITY</label><div>ESP</div></div>
          </div>
          <div class="dni-f"><label>FECHA DE NACIMIENTO / DATE OF BIRTH</label><div>${ph(dmy(d.birthDate), 'DD MM AAAA')}</div></div>
          <div class="dni-frow">
            <div class="dni-f"><label>NUM SOPORT / DOC. Nº</label><div>${ph(d.soporte, 'CAA000000')}</div></div>
            <div class="dni-f"><label>VALIDEZ / EXPIRY</label><div>${ph(dmy(d.expiresAt), 'DD MM AAAA')}</div></div>
          </div>
        </div>
        <div class="dni-sign">${signature(d)}</div>
        <div class="dni-ghost">${photo ? html`<img src="${photo}" alt="" referrerpolicy="no-referrer">` : ''}</div>
        <div class="dni-can"><label>CAN</label><b>${d.can || '000000'}</b></div>
        <div class="dni-rp">CASTELLDEFELS RP · DOCUMENTO DE ROL</div>
        <div class="dni-shine"></div>
      </div>
      <div class="dni dni-back">
        ${guilloche(true)}
        <div class="dni-chip">${chip}</div>
        <div class="dni-bfields">
          <div class="dni-f"><label>DOMICILIO / ADDRESS</label><div>${ph(d.address, 'C. MAJOR 1')}</div><div>CASTELLDEFELS</div><div>BARCELONA</div></div>
          <div class="dni-f"><label>LUGAR DE NACIMIENTO / PLACE OF BIRTH</label><div>${ph(d.birthPlace, 'CASTELLDEFELS')}</div></div>
          <div class="dni-f"><label>EQUIPO</label><div>${d.equipo || '08000A1B1'}</div></div>
        </div>
        <div class="dni-mrz">${l1}\n${l2}\n${l3}</div>
        <div class="dni-shine"></div>
      </div>
    </div>
  </div>`;
}

/** Activa el giro al pulsar en las tarjetas dentro de root. */
export function bindDniFlip(root) {
  root.querySelectorAll('.dni-wrap[data-flip]').forEach((w) => {
    if (w.dataset.bound) return;
    w.dataset.bound = '1';
    w.addEventListener('click', () => w.classList.toggle('flipped'));
  });
}

export const flipButton = (target) => html`<button class="btn btn-sm" data-flip-target="${target}">${icon('flip')} Girar DNI</button>`;
