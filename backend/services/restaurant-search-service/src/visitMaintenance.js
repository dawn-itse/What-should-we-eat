const { Gauge } = require('prom-client');
const { getServiceMetrics } = require('../../../lib/metrics');

const DAY_MS = 24 * 60 * 60 * 1000;
const RETENTION_DAYS = 7;
const BATCH_SIZE = 500;
const MAX_BATCHES = 20;

async function pruneVisits(repository, now = new Date()) {
  const cutoff = new Date(now.getTime() - RETENTION_DAYS * DAY_MS);
  let deleted = 0;
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const count = await repository.deleteOldVisits(cutoff, BATCH_SIZE);
    deleted += count;
    if (count < BATCH_SIZE) break;
  }
  return deleted;
}

function startVisitMaintenance(getContext, logger = console) {
  const run = async () => {
    try {
      const { repository } = await getContext();
      const deleted = await pruneVisits(repository);
      if (deleted) logger.log?.(`[restaurant-search] Đã dọn ${deleted} lượt ăn cũ.`);
    } catch (error) {
      logger.warn?.('[restaurant-search] Chưa dọn được lượt ăn cũ:', error.code ?? error.message);
    } finally {
      setTimeout(run, DAY_MS).unref();
    }
  };
  void run();
}

function registerVisitMetrics(getContext) {
  const { register } = getServiceMetrics('restaurant-search-service');
  const gauge = (name, help, query) => new Gauge({
    name, help, registers: [register],
    async collect() {
      try {
        const { repository } = await getContext();
        this.set(await query(repository));
      } catch {
        this.set(NaN);
      }
    }
  });
  gauge('angiday_pending_owner_applications', 'Owner applications awaiting review', (repo) => repo.countPendingOwnerApplications());
  gauge('angiday_active_visit_intents', 'Active and unexpired dining intents across the catalog', (repo) => repo.countActiveVisits(new Date()));
}

module.exports = { pruneVisits, startVisitMaintenance, registerVisitMetrics };
