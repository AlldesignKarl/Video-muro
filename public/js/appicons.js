// Iconos de las apps de la tablet, dibujados a mano en SVG (60×60) como los de una tablet de verdad:
// fondo de un solo color con un degradado suave de arriba abajo y dibujos rellenos con 2-3 tonos.
import { raw } from './ui.js';

const bg = (id, top, bottom) => `<defs><linearGradient id="ai-${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs><rect width="60" height="60" fill="url(#ai-${id})"/>`;
const lines = (x, ys, ws, fill) => ys.map((y, i) => `<rect x="${x}" y="${y}" width="${ws[i]}" height="2.6" rx="1.3" fill="${fill}"/>`).join('');

const ICONS = {
  // DNI: el carnet con la franja de la bandera, la foto y los datos.
  dni: bg('dni', '#4c8dff', '#2459d6') + `
    <rect x="8" y="16.5" width="44" height="29" rx="4" fill="#000" opacity=".15"/>
    <rect x="8" y="15" width="44" height="29" rx="4" fill="#fff"/>
    <path d="M12 15h36a4 4 0 0 1 4 4v3H8v-3a4 4 0 0 1 4-4z" fill="#e8eefc"/>
    <rect x="12" y="17.2" width="8" height="1.1" fill="#c8102e"/><rect x="12" y="18.3" width="8" height="1.8" fill="#f6c400"/><rect x="12" y="20.1" width="8" height="1.1" fill="#c8102e"/>
    <rect x="12" y="25" width="11" height="15" rx="2" fill="#cfdcf7"/>
    <circle cx="17.5" cy="30.3" r="2.8" fill="#5f7fc4"/><path d="M13 40c0-3.2 2-5.4 4.5-5.4S22 36.8 22 40z" fill="#5f7fc4"/>
    ${lines(27, [26, 31, 36], [20, 15, 18], '#9fb0cc')}`,

  // Banco: el edificio con columnas.
  banco: bg('banco', '#14806e', '#0b5446') + `
    <path d="M30 10 51 21H9z" fill="#fff"/><circle cx="30" cy="16.6" r="2.2" fill="#0f6b5c"/>
    <rect x="10" y="22" width="40" height="3.2" rx="1" fill="#fff"/>
    <rect x="13.5" y="26.5" width="5" height="14.5" rx="1" fill="#fff"/><rect x="22.8" y="26.5" width="5" height="14.5" rx="1" fill="#fff"/>
    <rect x="32.2" y="26.5" width="5" height="14.5" rx="1" fill="#fff"/><rect x="41.5" y="26.5" width="5" height="14.5" rx="1" fill="#fff"/>
    <rect x="10" y="42.3" width="40" height="3.4" rx="1" fill="#fff"/><rect x="7.5" y="46.8" width="45" height="3.4" rx="1" fill="#d7f0ea"/>`,

  // Mensajes: el bocadillo.
  mensajes: bg('msg', '#5ee07a', '#1fae45') + `
    <path d="M30 13c-10.5 0-19 7-19 15.6 0 4.9 2.8 9.3 7.2 12.1-.4 2.6-1.7 5-3.7 6.8 3.7-.1 7.2-1.5 9.8-3.9 1.8.4 3.7.6 5.7.6 10.5 0 19-7 19-15.6S40.5 13 30 13z" fill="#fff"/>`,

  // Anuncios: nota amarilla clavada en un corcho.
  anuncios: bg('ads', '#d39a5e', '#a96f37') + `
    <circle cx="10" cy="12" r="1" fill="#000" opacity=".12"/><circle cx="50" cy="9" r="1.2" fill="#000" opacity=".12"/><circle cx="48" cy="50" r="1" fill="#000" opacity=".12"/><circle cx="9" cy="47" r="1.3" fill="#000" opacity=".12"/><circle cx="53" cy="30" r=".9" fill="#000" opacity=".12"/>
    <g transform="rotate(-6 30 32)">
      <rect x="16" y="19" width="29" height="29" rx="1.5" fill="#000" opacity=".2"/>
      <rect x="15" y="17" width="29" height="29" rx="1.5" fill="#fde047"/>
      <path d="M44 38v6.5a1.5 1.5 0 0 1-1.5 1.5H36z" fill="#eab308"/>
      ${lines(19, [25, 30, 35], [21, 17, 13], '#a16207')}
    </g>
    <circle cx="29" cy="17" r="3.6" fill="#dc2626"/><circle cx="27.9" cy="15.9" r="1.2" fill="#fca5a5"/>`,

  // ER:LC: el mando con sus botones de colores.
  servidor: bg('erlc', '#2a3550', '#121a2c') + `
    <path d="M19 19h22c5.5 0 9.4 4.4 10.3 10.4l1.4 9.2c.6 3.9-2.4 7.4-6.3 7.4-2.4 0-4.6-1.4-5.7-3.5L39 39H21l-1.7 3.5c-1.1 2.1-3.3 3.5-5.7 3.5-3.9 0-6.9-3.5-6.3-7.4l1.4-9.2C9.6 23.4 13.5 19 19 19z" fill="#eef2f7"/>
    <rect x="14.5" y="26.5" width="9" height="3.2" rx="1" fill="#334155"/><rect x="17.4" y="23.6" width="3.2" height="9" rx="1" fill="#334155"/>
    <circle cx="41" cy="24.8" r="2.1" fill="#22c55e"/><circle cx="45" cy="28.4" r="2.1" fill="#ef4444"/><circle cx="37" cy="28.4" r="2.1" fill="#3b82f6"/><circle cx="41" cy="32" r="2.1" fill="#facc15"/>`,

  // Empleo: maletín de cuero.
  empleo: bg('job', '#9b6cf0', '#6a3bc9') + `
    <path d="M24 21v-3.5a2.5 2.5 0 0 1 2.5-2.5h7a2.5 2.5 0 0 1 2.5 2.5V21" fill="none" stroke="#4a2a10" stroke-width="3"/>
    <rect x="10" y="21" width="40" height="26" rx="4" fill="#9a5d27"/>
    <path d="M14 21h32a4 4 0 0 1 4 4v7H10v-7a4 4 0 0 1 4-4z" fill="#b8763a"/>
    <rect x="10" y="31" width="40" height="2.6" fill="#6e3f17"/>
    <rect x="26.5" y="28.5" width="7" height="7" rx="1.4" fill="#fcd34d"/><rect x="28.8" y="31" width="2.4" height="2.2" rx=".5" fill="#a16207"/>`,

  // Multas: recibo con sello rojo.
  multas: bg('fines', '#ffd43b', '#f0a800') + `
    <path d="M17 9h26v41l-3.25-2.5L36.5 50l-3.25-2.5L30 50l-3.25-2.5L23.5 50l-3.25-2.5L17 50z" fill="#fff"/>
    ${lines(21, [15, 20.5, 26], [18, 13, 16], '#b6bfcc')}
    <circle cx="34" cy="38" r="6.3" fill="none" stroke="#dc2626" stroke-width="2.2"/>
    <text x="34" y="41.4" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="9.5" font-weight="800" fill="#dc2626">€</text>`,

  // Vehículos: coche de frente.
  vehiculos: bg('cars', '#3fb8f5', '#0d7fc4') + `
    <path d="M18 29l3.2-7.6a4 4 0 0 1 3.7-2.4h10.2a4 4 0 0 1 3.7 2.4L42 29z" fill="#fff"/>
    <path d="M21.4 28l2.4-5.6a2 2 0 0 1 1.9-1.3h8.6a2 2 0 0 1 1.9 1.3l2.4 5.6z" fill="#0b4a70"/>
    <rect x="8.5" y="26.5" width="5" height="3" rx="1.2" fill="#fff"/><rect x="46.5" y="26.5" width="5" height="3" rx="1.2" fill="#fff"/>
    <rect x="11" y="28" width="38" height="13.5" rx="5" fill="#fff"/>
    <circle cx="18" cy="34.5" r="3" fill="#fde047"/><circle cx="42" cy="34.5" r="3" fill="#fde047"/>
    <rect x="24.5" y="32.6" width="11" height="3.4" rx="1.7" fill="#9aa8b8"/><rect x="25.5" y="37.8" width="9" height="2.4" rx=".6" fill="#dbe4ee"/>
    <rect x="13.5" y="40.5" width="7" height="6.5" rx="2" fill="#0f172a"/><rect x="39.5" y="40.5" width="7" height="6.5" rx="2" fill="#0f172a"/>`,

  // Armas: diana.
  armas: bg('guns', '#4b5563', '#1f2937') + `
    <circle cx="30" cy="30" r="17.5" fill="#fff"/><circle cx="30" cy="30" r="13.5" fill="#dc2626"/><circle cx="30" cy="30" r="9.5" fill="#fff"/><circle cx="30" cy="30" r="5.2" fill="#dc2626"/>
    <path d="M30 6.5v7M30 46.5v7M6.5 30h7M46.5 30h7" stroke="#e5e7eb" stroke-width="2.2" stroke-linecap="round"/>`,

  // Hospital: edificio con la H, en verde (el color del Hospital de Viladecans).
  hospital: bg('hosp', '#34d399', '#047857') + `
    <rect x="13" y="16" width="34" height="34" rx="3" fill="#fff"/><rect x="13" y="16" width="34" height="6" rx="3" fill="#d1fae5"/>
    <path d="M24 27v14M36 27v14M24 34h12" stroke="#059669" stroke-width="4" stroke-linecap="round"/>
    <rect x="26.5" y="44" width="7" height="6" rx="1" fill="#a7f3d0"/>
    <rect x="25" y="8" width="10" height="10" rx="2" fill="#fff"/><path d="M30 10.2v5.6M27.2 13h5.6" stroke="#059669" stroke-width="2" stroke-linecap="round"/>`,

  // Denuncias: documento con sello oficial.
  denuncias: bg('den', '#2f56c9', '#1b3485') + `
    <path d="M18 9h17l9 9v31a2 2 0 0 1-2 2H18a2 2 0 0 1-2-2V11a2 2 0 0 1 2-2z" fill="#fff"/>
    <path d="M35 9v7a2 2 0 0 0 2 2h7z" fill="#c7d2fe"/>
    ${lines(21, [23, 28, 33], [18, 16, 11], '#a9b4c6')}
    <circle cx="36.5" cy="42" r="6" fill="#dc2626"/><circle cx="36.5" cy="42" r="3.4" fill="none" stroke="#fecaca" stroke-width="1.3"/>`,

  // 112: sirena con destellos.
  '112': bg('sos', '#f25555', '#c41d1d') + `
    <path d="M30 9.5v5M18.2 14.5l3 3.6M41.8 14.5l-3 3.6M12.5 25.5h4.6M47.5 25.5h-4.6" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M20 33a10 10 0 0 1 20 0z" fill="#fff"/><path d="M24.5 31a5.5 5.5 0 0 1 5.5-5.5" fill="none" stroke="#fecaca" stroke-width="2" stroke-linecap="round"/>
    <rect x="16" y="33" width="28" height="5" rx="1.5" fill="#fff"/>
    <text x="30" y="51.5" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="10.5" font-weight="800" fill="#fff" letter-spacing=".5">112</text>`,

  // Grúa: camión grúa.
  grua: bg('tow', '#ff9a4d', '#e2600f') + `
    <path d="M17 33 25 20" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/>
    <path d="M25 20v9.5" stroke="#fff" stroke-width="1.4"/><path d="M25 29.5v2.2a1.9 1.9 0 1 1-3.8 0" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>
    <rect x="10" y="33" width="24" height="8.5" rx="1.5" fill="#fff"/>
    <path d="M33 24h7.6a3 3 0 0 1 2.6 1.5l4.6 7.6V41.5H33z" fill="#fff"/>
    <path d="M35.6 27h4.7l3.2 5.4h-7.9z" fill="#7c2d12"/>
    <rect x="35.5" y="21.3" width="5.5" height="2.2" rx="1" fill="#fde047"/>
    <circle cx="17.5" cy="42.5" r="4.6" fill="#1f2937" stroke="#fff" stroke-width="2"/><circle cx="40.5" cy="42.5" r="4.6" fill="#1f2937" stroke="#fff" stroke-width="2"/>`,

  // Panel del hospital: fonendoscopio.
  hv: bg('hv', '#19c2ad', '#0b7a6d') + `
    <circle cx="20" cy="12.5" r="2.4" fill="#fff"/><circle cx="36" cy="12.5" r="2.4" fill="#fff"/>
    <path d="M20 14v10a8 8 0 0 0 16 0V14" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
    <path d="M28 32v5.5a8 8 0 0 0 16 0V35" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
    <circle cx="44" cy="31" r="4.6" fill="#fff"/><circle cx="44" cy="31" r="1.8" fill="#0b7a6d"/>`,

  // Radio conjunta: walkie-talkie.
  conjunta: bg('radio', '#2fd4c0', '#0e9384') + `
    <rect x="34.5" y="7" width="3.4" height="13" rx="1.7" fill="#1f2937"/>
    <rect x="19" y="17" width="22" height="35" rx="4.5" fill="#1f2937"/>
    <rect x="23" y="21.5" width="14" height="7" rx="1.5" fill="#86efac"/>
    ${lines(23, [32.5, 36.5, 40.5], [14, 14, 14], '#475569')}
    <circle cx="30" cy="47" r="2" fill="#ef4444"/>`,

  // Administración: corona.
  admin: bg('adm', '#2b3446', '#0f141f') + `
    <path d="M13.5 41 10.5 22l10 8.5 9.5-13.5 9.5 13.5 10-8.5-3 19z" fill="#fbbf24"/>
    <rect x="13.5" y="42.5" width="33" height="5.5" rx="1.6" fill="#f59e0b"/>
    <circle cx="10.5" cy="21" r="2.3" fill="#fcd34d"/><circle cx="30" cy="15.5" r="2.3" fill="#fcd34d"/><circle cx="49.5" cy="21" r="2.3" fill="#fcd34d"/>
    <circle cx="30" cy="33" r="2.5" fill="#ef4444"/><circle cx="21" cy="35.5" r="1.7" fill="#3b82f6"/><circle cx="39" cy="35.5" r="1.7" fill="#22c55e"/>`,

  // Conectar ER:LC (solo el propietario): enchufe.
  // Mapa: plano doblado con carreteras y una chincheta.
  'erlc/mapa': bg('map', '#4ade80', '#15803d') + `
    <path d="M10 17l12-5 16 5 12-5v31l-12 5-16-5-12 5z" fill="#ecfdf5"/>
    <path d="M22 12v31M38 17v31" stroke="#a7f3d0" stroke-width="1.6"/>
    <path d="M10 33c8-1 12-7 20-6s10 7 20 5" fill="none" stroke="#fbbf24" stroke-width="3"/>
    <path d="M37 13.5c-4.4 0-8 3.4-8 7.7 0 5.6 8 13.3 8 13.3s8-7.7 8-13.3c0-4.3-3.6-7.7-8-7.7z" fill="#ef4444"/><circle cx="37" cy="21.2" r="3" fill="#fff"/>`,

  // Modo juego: la tablet pequeña encima de un mando.
  juego: bg('game', '#7c83ff', '#4338ca') + `
    <rect x="14" y="9" width="32" height="24" rx="4" fill="#fff"/><rect x="17.5" y="12.5" width="25" height="17" rx="2" fill="#c7d2fe"/>
    <circle cx="25" cy="21" r="3" fill="#4f46e5"/><rect x="30" y="18" width="10" height="2.4" rx="1.2" fill="#6366f1"/><rect x="30" y="22.2" width="7" height="2.4" rx="1.2" fill="#818cf8"/>
    <path d="M20 36h20c4 0 6.8 3 7.5 7.3l.9 5.4c.4 2.7-1.7 5-4.4 5-1.7 0-3.2-1-4-2.4L39 50H21l-1 1.3c-.8 1.4-2.3 2.4-4 2.4-2.7 0-4.8-2.3-4.4-5l.9-5.4C13.2 39 16 36 20 36z" fill="#e0e7ff"/>
    <rect x="16.5" y="42" width="7" height="2.4" rx="1" fill="#4338ca"/><rect x="18.8" y="39.7" width="2.4" height="7" rx="1" fill="#4338ca"/>
    <circle cx="39" cy="41" r="1.7" fill="#22c55e"/><circle cx="42.5" cy="44" r="1.7" fill="#ef4444"/>`,

  'erlc/conectar': bg('plug', '#6d6cf5', '#3f3cc4') + `
    <rect x="22" y="9" width="4" height="11" rx="2" fill="#e0e7ff"/><rect x="34" y="9" width="4" height="11" rx="2" fill="#e0e7ff"/>
    <path d="M17 19h26v7c0 7.2-5.8 13-13 13s-13-5.8-13-13z" fill="#fff"/>
    <rect x="27.5" y="38" width="5" height="7" fill="#fff"/><path d="M30 45v4a3 3 0 0 0 3 3h6" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
    <path d="M31.5 24.5 27 31h4l-1.5 5.5L34 30h-4z" fill="#facc15"/>`,
};
ICONS.gps = ICONS['erlc/mapa'];

/** Icono dibujado de una app, o null si no tiene (entonces se usa el de línea). */
export function appIcon(key) {
  const svg = ICONS[key];
  return svg ? raw(`<svg viewBox="0 0 60 60" class="app-svg" aria-hidden="true">${svg}</svg>`) : null;
}
