import { q, wantedInfo, log } from '../db.js';
import { toPolice, sendTo } from '../events.js';
import { personSummary } from './common.js';

const fmt = (n) => new Intl.NumberFormat('es-ES').format(n) + ' €';

/** Avisa a la policía si alguien entra o sale de busca y captura. */
export function notifyWantedChange(userId, wasWanted, actor = null) {
  const u = q.user(userId);
  if (!u) return;
  const w = wantedInfo(u);
  if (w.wanted && !wasWanted) {
    const reason = w.manual ? w.reason : `Multas sin pagar: ${fmt(w.unpaid)}`;
    toPolice('wanted:new', { person: personSummary(u), reason });
    sendTo(u.id, 'me:update', { message: 'Se ha emitido una orden de BUSCA Y CAPTURA contra ti.', kind: 'danger' });
    log(actor, 'busca_y_captura', u, reason);
  } else if (!w.wanted && wasWanted) {
    toPolice('wanted:clear', { person: personSummary(u) });
    sendTo(u.id, 'me:update', { message: 'Ya no estás en busca y captura.', kind: 'success' });
    log(actor, 'fin_busca_y_captura', u, null);
  }
}
