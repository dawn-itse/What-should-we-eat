const MINUTE_MS = 60_000;
const ACTIVITY_MINUTES = [0, 15, 30, 45, 60];

function activityBoundaries(now) {
  return ACTIVITY_MINUTES.map((minutes) => new Date(now.getTime() + minutes * MINUTE_MS));
}

function visitBucketIndex(arrivalAt, boundaries) {
  const arrival = new Date(arrivalAt);
  const index = boundaries.findIndex((end) => arrival <= end);
  return index === -1 ? boundaries.length : index;
}

function isActiveVisit(row, now) {
  return row.status === 'ACTIVE' && new Date(row.expires_at) > now;
}

function formatVisitActivity(restaurantId, now, open, counts) {
  const buckets = ACTIVITY_MINUTES.slice(1).map((minute, index) => ({
    from_minutes: ACTIVITY_MINUTES[index], to_minutes: minute, count: counts.get(index + 1) ?? 0
  }));
  const arrivingSoon = buckets.reduce((total, bucket) => total + bucket.count, 0);
  return {
    restaurant_id: restaurantId,
    as_of: now.toISOString(),
    is_open: open,
    en_route: arrivingSoon + (counts.get(ACTIVITY_MINUTES.length) ?? 0),
    at_restaurant: counts.get(0) ?? 0,
    arriving_in_next_hour: arrivingSoon,
    arrival_buckets: buckets
  };
}

module.exports = { activityBoundaries, visitBucketIndex, isActiveVisit, formatVisitActivity };
