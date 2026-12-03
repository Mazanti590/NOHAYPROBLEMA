// Envía las notificaciones push. Lo llama la base de datos (Supabase, pg_net) cuando pasa algo.
// No guarda secretos: la clave privada llega en cada pedido y solo se acepta si corresponde a la clave pública de la página.
import webpush from 'web-push';
import crypto from 'node:crypto';

const VAPID_PUBLIC = 'BEo2OvGuUx8Eq1AC2eEBDsnGbV3cM3Y1vYOjsxczxVRcEAWs_NI1izcT-2QgtNERJbOVwgS7mxCeVlymJLmBajs';

function publicFromPrivate(priv) {
  try {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey(Buffer.from(priv, 'base64url'));
    return ecdh.getPublicKey().toString('base64url');
  } catch { return ''; }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('método no permitido');
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  if (!b.vapid || publicFromPrivate(b.vapid) !== VAPID_PUBLIC) return res.status(401).send('no autorizado');
  webpush.setVapidDetails('mailto:avisos@nohayproblema.app', VAPID_PUBLIC, b.vapid);
  const payload = JSON.stringify({ title: b.title || 'No Hay Problema', body: b.body || '', url: b.url || '/' });
  const subs = Array.isArray(b.subs) ? b.subs.slice(0, 200) : [];
  let sent = 0; const dead = [];
  await Promise.all(subs.map(async s => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600, urgency: 'high' });
      sent++;
    } catch (e) {
      if (e && (e.statusCode === 404 || e.statusCode === 410)) dead.push(s.endpoint);
    }
  }));
  res.status(200).json({ sent, dead });
}
