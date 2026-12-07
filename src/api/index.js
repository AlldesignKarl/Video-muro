import express from 'express';
import { requireAuth } from '../auth.js';
import { poll } from '../events.js';
import { citizen } from './citizen.js';
import { alerts } from './alerts.js';
import { police } from './police.js';
import { admin } from './admin.js';
import { assets, policeAssets } from './assets.js';
import { units } from './units.js';
import { joint } from './joint.js';
import { corps } from './corps.js';

export const api = express.Router();

api.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
api.get('/events', requireAuth, poll);
api.use('/', citizen);
api.use('/', assets);
api.use('/', units);
api.use('/police', policeAssets);
api.use('/alerts', alerts);
api.use('/joint', joint);
api.use('/corps', corps);
api.use('/police', police);
api.use('/admin', admin);

api.use((_req, res) => res.status(404).json({ error: 'No encontrado' }));
// eslint-disable-next-line no-unused-vars
api.use((err, _req, res, _next) => {
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Error interno del servidor' : err.message });
});
