import { weapons, weaponRequests } from './weapons.js';
import { support, staff } from './staff.js';
import { driving } from './driving.js';
import { push } from './push.js';
import express from 'express';
import { requireAuth } from '../auth.js';
import { q } from '../db.js';
import { permsOf } from '../perms.js';
import { poll } from '../events.js';
import { citizen } from './citizen.js';
import { alerts } from './alerts.js';
import { police } from './police.js';
import { admin } from './admin.js';
import { assets, policeAssets } from './assets.js';
import { units } from './units.js';
import { joint } from './joint.js';
import { corps } from './corps.js';
import { sections } from './sections.js';
import { characters } from './characters.js';
import { hospital } from './hospital.js';
import { complaints } from './complaints.js';
import { erlc } from './erlc.js';
import { social } from './social.js';
import { botAdmin } from './bot.js';
import { botlink } from './botlink.js';

export const api = express.Router();

api.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// Sin DNI no se entra en la tablet: hasta sacárselo solo puede ver quién es y hacer el registro.
// Vale para todos, también moderadores o policías a los que se les dio el puesto antes del DNI.
// Con varios PJ, el que aún no tiene DNI puede volver a otro de sus personajes.
const OPEN_WITHOUT_DNI = new Set(['/me', '/register', '/roblox/lookup', '/characters', '/characters/switch']);
api.use(async (req, res, next) => {
  if (!req.user || req.user.registered || OPEN_WITHOUT_DNI.has(req.path)) return next();
  // Puede que se acabe de sacar el DNI en otra copia del servidor: se recarga antes de negarlo.
  if (res.locals.recheck) {
    try {
      if (await res.locals.recheck()) {
        const fresh = q.user(req.user.id);
        if (fresh?.registered) { req.user = fresh; req.perms = permsOf(fresh); return next(); }
      }
    } catch { /* se comprueba con lo que hay */ }
  }
  res.status(403).json({ error: 'Primero tienes que sacarte el DNI.' });
});

// Entrada del bot de Discord (sin sesión: va firmada con la clave del bot)
api.use('/bot', botlink);
api.get('/events', requireAuth, poll);
api.use('/push', push);
api.use('/', citizen);
api.use('/', weapons);
api.use('/', support);
api.use('/', driving);
api.use('/', assets);
api.use('/', units);
api.use('/police', policeAssets);
api.use('/alerts', alerts);
api.use('/joint', joint);
api.use('/characters', characters);
api.use('/hospital', hospital);
api.use('/complaints', complaints);
api.use('/erlc', erlc);
api.use('/botpanel', botAdmin);
api.use('/', social);
api.use('/corps/sections', sections);
api.use('/corps', corps);
api.use('/police', police);
api.use('/admin/weapon-requests', weaponRequests);
api.use('/admin/staff', staff);
api.use('/admin', admin);

api.use((_req, res) => res.status(404).json({ error: 'No encontrado' }));
// eslint-disable-next-line no-unused-vars
api.use((err, _req, res, _next) => {
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Error interno del servidor' : err.message });
});
