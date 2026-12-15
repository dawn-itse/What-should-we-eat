const { send } = require('../http');

function createActorRateLimit({ limit, windowMs = 60_000, maxActors = 10_000, now = Date.now }) {
  const actors = new Map();
  let nextSweep = 0;
  return (req, res, next) => {
    const timestamp = now();
    if (timestamp >= nextSweep) {
      for (const [id, entry] of actors) if (entry.until <= timestamp) actors.delete(id);
      nextSweep = timestamp + windowMs;
    }

    const id = res.locals.actor.user_id;
    let entry = actors.get(id);
    if (!entry || entry.until <= timestamp) {
      if (!entry && actors.size >= maxActors) return reject(res, nextSweep - timestamp);
      entry = { count: 0, until: timestamp + windowMs };
      actors.set(id, entry);
    }
    if (entry.count >= limit) return reject(res, entry.until - timestamp);
    entry.count++;
    next();
  };
}

function reject(res, remainingMs) {
  return send(res, 429, { success: false, code: 'RATE_LIMITED', error: 'Thao tác quá thường xuyên. Vui lòng thử lại sau.' },
    { 'Retry-After': String(Math.max(1, Math.ceil(remainingMs / 1000))) });
}

module.exports = { createActorRateLimit };
