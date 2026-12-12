// Carnet de conducir: examen teórico tipo test en la PDA. Cada examen saca preguntas al azar del banco,
// con las respuestas desordenadas; las correctas nunca salen del servidor hasta corregir.
import express from 'express';
import { rules } from '../config.js';
import { db, q, tx, addTransaction, log } from '../db.js';
import { requireAuth, requireRegistered } from '../auth.js';
import { sendTo } from '../events.js';
import { bad, HttpError } from '../util.js';
import { hasCarnet, licenseOf } from '../license.js';

const fmt = (n) => new Intl.NumberFormat('es-ES').format(n) + ' €';

// [pregunta, [respuestas...], índice de la correcta]
export const QUESTIONS = [
  ['¿Cuál es la velocidad máxima en una vía urbana de un solo carril por sentido?', ['30 km/h', '50 km/h', '60 km/h', '20 km/h'], 0],
  ['¿Cuál es la velocidad máxima de un turismo en autovía o autopista?', ['100 km/h', '110 km/h', '120 km/h', '130 km/h'], 2],
  ['Un semáforo en ámbar fijo significa...', ['Acelerar para pasar antes del rojo', 'Detenerse si se puede hacer con seguridad', 'Que se puede girar siempre', 'Lo mismo que el verde'], 1],
  ['Oyes la sirena y ves las luces de una ambulancia detrás de ti. ¿Qué haces?', ['Sigo igual, tengo preferencia', 'Freno de golpe donde esté', 'Me aparto a la derecha con cuidado y le dejo pasar', 'Acelero para que no me alcance'], 2],
  ['¿Qué significa una señal de STOP?', ['Ceder el paso solo si viene alguien', 'Detenerse por completo siempre y ceder el paso', 'Reducir la velocidad a 20 km/h', 'Prohibido girar'], 1],
  ['¿Cuál es la tasa máxima de alcohol en aire espirado para un conductor general?', ['0,15 mg/l', '0,25 mg/l', '0,50 mg/l', '0,80 mg/l'], 1],
  ['¿Cuántos puntos tiene el carnet de un conductor con experiencia en Castelldefels RP?', ['8', '10', '12', '15'], 2],
  ['La policía te da el alto con las luces y la sirena. ¿Qué haces?', ['Paro en un sitio seguro, apago el motor y espero sus indicaciones', 'Sigo hasta casa y allí paro', 'Bajo del coche y voy hacia el agente', 'Acelero, no he hecho nada'], 0],
  ['En una rotonda, ¿quién tiene preferencia?', ['Quien quiere entrar', 'Quien ya está circulando dentro', 'El vehículo más grande', 'Quien va más rápido'], 1],
  ['¿Es obligatorio llevar el cinturón de seguridad en ciudad?', ['No, solo en carretera', 'Solo el conductor', 'Sí, todos los ocupantes', 'Solo de noche'], 2],
  ['¿Se puede usar el móvil con la mano mientras se conduce?', ['Sí, si vas despacio', 'No, está prohibido', 'Solo en semáforos en rojo con el motor encendido', 'Sí, para llamar al 112'], 1],
  ['Una línea continua en el centro de la calzada significa que...', ['Se puede adelantar con cuidado', 'No se puede pisar ni cruzar', 'Es un carril bus', 'Solo se puede cruzar de noche'], 1],
  ['¿Qué distancia de seguridad hay que dejar con el vehículo de delante?', ['La suficiente para poder frenar sin chocar', 'Un metro', 'Ninguna en ciudad', 'Lo que mida tu coche'], 0],
  ['Ves a un peatón esperando en un paso de cebra. ¿Qué haces?', ['Toco el claxon para que espere', 'Paso rápido antes de que cruce', 'Me detengo y le dejo cruzar', 'Solo paro si es mayor'], 2],
  ['Si te quedas sin puntos del carnet...', ['No pasa nada', 'Te retiran el carnet hasta pagar la multa de recuperación', 'Te dan puntos nuevos al día siguiente', 'Solo puedes conducir de noche'], 1],
  ['¿Cuándo hay que poner el intermitente?', ['Solo en autopista', 'Antes de girar, cambiar de carril o incorporarse', 'Cuando ya has girado', 'Nunca en ciudad'], 1],
  ['Por la noche, en una calle bien iluminada, ¿qué luces llevas?', ['Ninguna', 'Las largas', 'Las de cruce (cortas)', 'Las antiniebla'], 2],
  ['¿Dónde está prohibido aparcar?', ['En una plaza libre', 'En un paso de peatones o delante de un vado', 'En un parking', 'En la calle de tu casa'], 1],
  ['Tienes un accidente leve sin heridos. ¿Qué haces primero?', ['Me voy del lugar', 'Señalizo, me pongo el chaleco y aparto los coches si se puede', 'Discuto con el otro conductor en medio de la calzada', 'Llamo a la grúa sin parar'], 1],
  ['En un cruce sin señales, ¿quién tiene preferencia?', ['El que viene por la izquierda', 'El que viene por la derecha', 'El más rápido', 'El que toque antes el claxon'], 1],
  ['¿Qué hay que llevar encima al conducir en el servidor?', ['Nada', 'El DNI y el carnet de conducir (en la PDA)', 'Solo dinero', 'Un arma'], 1],
  ['La velocidad máxima en una carretera convencional para un turismo es...', ['70 km/h', '90 km/h', '110 km/h', '120 km/h'], 1],
  ['¿Qué significa un semáforo en rojo intermitente o con aspa roja?', ['Paso libre', 'Prohibido pasar', 'Paso con precaución', 'Solo para motos'], 1],
  ['¿Puedes adelantar a un vehículo por la derecha en carretera?', ['Sí, siempre', 'No, salvo casos concretos (como que gire a la izquierda)', 'Solo si va lento', 'Solo de noche'], 1],
  ['Un agente de tráfico te hace señales con el brazo levantado. Eso significa...', ['Acelerar', 'Detenerse', 'Girar a la derecha', 'Nada'], 1],
  ['¿Qué haces si un vehículo de bomberos con sirena viene de frente en una calle estrecha?', ['Me paro en medio', 'Me aparto todo lo que pueda y le dejo pasar', 'Le pito para que se aparte', 'Sigo recto'], 1],
  ['¿Está permitido conducir tras haber consumido drogas?', ['Sí, si me encuentro bien', 'No, nunca', 'Solo trayectos cortos', 'Sí, de día'], 1],
  ['Para conducir una moto, ¿es obligatorio el casco?', ['Solo en carretera', 'Sí, siempre, conductor y pasajero', 'Solo el conductor', 'No'], 1],
  ['¿Qué haces con la grúa si tu coche se avería en la calzada?', ['Lo dejo ahí y me voy', 'Lo señalizo y pido la grúa desde la PDA (app Grúa)', 'Lo empujo hasta casa por la autopista', 'Nada'], 1],
  ['¿Qué significa una señal triangular con borde rojo?', ['Obligación', 'Peligro (advertencia)', 'Prohibición', 'Información'], 1],
  ['¿Qué significa una señal redonda con fondo azul?', ['Prohibición', 'Obligación', 'Peligro', 'Fin de prohibición'], 1],
  ['Si haces una huida a la policía con el coche...', ['No tiene consecuencias', 'Puede acabar en multa, pérdida de puntos y detención', 'Te suben puntos', 'Solo es un aviso'], 1],
];

const shuffle = (a) => { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
const examMs = () => rules.examMinutes * 60 * 1000;
const retryMs = () => rules.examRetryMinutes * 60 * 1000;

const current = (u) => db.prepare('SELECT * FROM driving_exams WHERE user_id = ? AND finished_at IS NULL ORDER BY id DESC LIMIT 1').get(u.id);
const lastFail = (u) => db.prepare('SELECT * FROM driving_exams WHERE user_id = ? AND passed = 0 ORDER BY id DESC LIMIT 1').get(u.id);

/** Preguntas del examen tal como las ve el alumno (sin la correcta). */
const forStudent = (e) => ({
  id: e.id, startedAt: e.started_at, endsAt: e.started_at + examMs(),
  questions: JSON.parse(e.questions).map((x, i) => ({ n: i, text: QUESTIONS[x.q][0], options: x.o.map((oi) => QUESTIONS[x.q][1][oi]) })),
});

function status(u) {
  const now = Date.now();
  const open = current(u);
  const fail = lastFail(u);
  const retryAt = fail && fail.finished_at + retryMs() > now ? fail.finished_at + retryMs() : null;
  const history = db.prepare('SELECT * FROM driving_exams WHERE user_id = ? AND finished_at IS NOT NULL ORDER BY id DESC LIMIT 10').all(u.id)
    .map((e) => ({ id: e.id, at: e.finished_at, score: e.score, total: JSON.parse(e.questions).length, passed: !!e.passed }));
  return {
    license: licenseOf(u), has: hasCarnet(u), money: u.money,
    rules: { fee: rules.examFee, questions: rules.examQuestions, pass: rules.examPass, minutes: rules.examMinutes, retryMinutes: rules.examRetryMinutes },
    exam: open && open.started_at + examMs() > now ? forStudent(open) : null,
    retryAt, history,
  };
}

/** Corrige (también si se acabó el tiempo: lo que no contestó cuenta como fallo). */
function grade(u, e, answers) {
  const qs = JSON.parse(e.questions);
  const detail = qs.map((x, i) => {
    const picked = Number.isInteger(answers?.[i]) ? answers[i] : null;
    const okShown = x.o.indexOf(QUESTIONS[x.q][2]);
    return { n: i, text: QUESTIONS[x.q][0], options: x.o.map((oi) => QUESTIONS[x.q][1][oi]), picked, correct: okShown, ok: picked === okShown };
  });
  const score = detail.filter((d) => d.ok).length;
  const passed = score >= rules.examPass;
  const now = Date.now();
  tx(() => {
    db.prepare('UPDATE driving_exams SET finished_at = ?, score = ?, passed = ? WHERE id = ?').run(now, score, passed ? 1 : 0, e.id);
    if (passed && !hasCarnet(q.user(u.id))) db.prepare('UPDATE users SET license_since = ? WHERE id = ?').run(now, u.id);
  });
  log(u, passed ? 'carnet_aprobado' : 'carnet_suspendido', u, `${score}/${qs.length}`);
  if (passed) sendTo(u.id, 'me:update', { title: 'Carnet de conducir', message: `¡Aprobado con ${score}/${qs.length}! Ya tienes tu carnet de conducir.`, kind: 'success', refresh: true });
  return { score, total: qs.length, passed, detail, retryAt: passed ? null : now + retryMs() };
}

export const driving = express.Router();
driving.use('/my/carnet', requireAuth, requireRegistered, (req, res, next) => { if (req.method !== 'GET') res.locals.saveNow = true; next(); });

driving.get('/my/carnet', (req, res) => res.json(status(req.user)));

driving.post('/my/carnet/exam', (req, res) => {
  const u = q.user(req.user.id);
  if (hasCarnet(u)) throw bad('Ya tienes el carnet de conducir.');
  const open = current(u);
  if (open && open.started_at + examMs() > Date.now()) return res.json(status(u));
  if (open) grade(u, open, []); // se le acabó el tiempo a uno que dejó a medias
  const fail = lastFail(u);
  if (fail && fail.finished_at + retryMs() > Date.now()) throw bad(`Has suspendido hace poco. Podrás repetir el examen en ${Math.ceil((fail.finished_at + retryMs() - Date.now()) / 60000)} min.`);
  const picks = shuffle(QUESTIONS.map((_, i) => i)).slice(0, rules.examQuestions).map((qi) => ({ q: qi, o: shuffle(QUESTIONS[qi][1].map((_, i) => i)) }));
  tx(() => {
    const fresh = q.user(u.id);
    if (fresh.money < rules.examFee) throw bad(`No tienes saldo: la tasa del examen son ${fmt(rules.examFee)}.`);
    db.prepare('UPDATE users SET money = money - ? WHERE id = ?').run(rules.examFee, u.id);
    addTransaction(u.id, -rules.examFee, 'tasa', 'DGT · Examen teórico del carnet de conducir');
    db.prepare('INSERT INTO driving_exams (user_id, questions, started_at) VALUES (?, ?, ?)').run(u.id, JSON.stringify(picks), Date.now());
  });
  log(u, 'carnet_examen', u, `Tasa ${fmt(rules.examFee)}`);
  res.json(status(q.user(u.id)));
});

driving.post('/my/carnet/exam/:id/submit', (req, res) => {
  const u = q.user(req.user.id);
  const e = db.prepare('SELECT * FROM driving_exams WHERE id = ? AND user_id = ?').get(Number(req.params.id), u.id);
  if (!e) throw new HttpError(404, 'Examen no encontrado.');
  if (e.finished_at) throw bad('Este examen ya está corregido.');
  const answers = Array.isArray(req.body?.answers) ? req.body.answers.map((x) => (x == null ? null : Number(x))) : [];
  // Fuera de tiempo (con un minuto de margen por la conexión): solo cuenta lo que ya había.
  const late = Date.now() > e.started_at + examMs() + 60 * 1000;
  const result = grade(u, e, late ? [] : answers);
  res.json({ ...result, late, status: status(q.user(u.id)) });
});
