const DAY = 24 * 60;
const SOON_MINUTES = 60;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const localClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const timeLabel = (minute) => {
  const local = minute % DAY;
  return `${String(Math.floor(local / 60)).padStart(2, '0')}:${String(local % 60).padStart(2, '0')}`;
};

function hoursView(rows) {
  return rows.map(({ weekday, open_time, close_time }) => ({
    weekday, open_time: open_time.slice(0, 5), close_time: close_time.slice(0, 5)
  })).sort((a, b) => a.weekday - b.weekday || a.open_time.localeCompare(b.open_time) ||
    a.close_time.localeCompare(b.close_time));
}

function scheduleClock(now) {
  const clock = Object.fromEntries(localClock.formatToParts(now).map(({ type, value }) => [type, value]));
  const today = WEEKDAYS.indexOf(clock.weekday);
  const current = Number(clock.hour) * 60 + Number(clock.minute);
  return { weekday: today + 1, previousWeekday: (today + 6) % 7 + 1, current, time: timeLabel(current) };
}

function openingWindow(hours, now) {
  const { weekday: today, current } = scheduleClock(now);
  const intervals = [];
  for (let offset = -1; offset <= 7; offset++) {
    const weekday = (today - 1 + offset + 7) % 7 + 1;
    for (const slot of hours) {
      if (slot.weekday !== weekday) continue;
      const start = minutes(slot.open_time);
      const end = minutes(slot.close_time);
      // Hai giờ bằng nhau là 24 tiếng từ giờ mở. Cả ngày theo lịch dùng 00:00–00:00.
      intervals.push([offset * DAY + start, offset * DAY + end + (end <= start ? DAY : 0)]);
    }
  }
  intervals.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const interval of intervals) {
    const previous = merged.at(-1);
    if (previous && interval[0] <= previous[1]) previous[1] = Math.max(previous[1], interval[1]);
    else merged.push(interval);
  }
  const active = merged.find(([start, end]) => start <= current && current < end);
  return { active, current, next: merged.find(([start]) => start > current) };
}

function visitClosingTime(row, hours, now) {
  if (row?.visibility_status !== 'PUBLISHED' || (row.temp_closed_until && new Date(row.temp_closed_until) > now) || !hours.length) return null;
  const { active, current } = openingWindow(hours, now);
  if (!active) return null;
  return Math.floor(now.getTime() / 60000) * 60000 + (active[1] - current) * 60000;
}

function openingStatus(hours, now) {
  if (hours.length === 0) return { opening_status: 'UNKNOWN', openUntil: null };
  const { active, current, next } = openingWindow(hours, now);
  if (active) {
    const [start, end] = active;
    return { opening_status: 'OPEN', openUntil: start <= 0 && end >= DAY ? '24:00' : timeLabel(end) };
  }
  if (next && next[0] - current <= SOON_MINUTES) {
    return { opening_status: 'OPENING_SOON', openUntil: null, next_open_time: timeLabel(next[0]) };
  }
  return { opening_status: 'CLOSED', openUntil: null };
}

function operationalView(row, hours, now) {
  const until = row.temp_closed_until ? new Date(row.temp_closed_until) : null;
  const isTempClosed = row.visibility_status !== 'CLOSED' && until !== null && until > now;
  const schedule = hoursView(hours);
  let status;
  if (row.visibility_status === 'CLOSED') status = { opening_status: 'CLOSED', openUntil: null };
  else if (isTempClosed) status = { opening_status: 'TEMPORARILY_CLOSED', openUntil: null };
  else status = openingStatus(schedule, now);

  return {
    owner_display_name: row.owner_display_name ?? null,
    has_parking: row.has_parking == null ? null : Boolean(row.has_parking),
    capacity: row.capacity ?? null,
    temp_closed_until: isTempClosed ? until.toISOString() : null,
    temp_closed_reason: isTempClosed ? row.temp_closed_reason ?? null : null,
    is_temporarily_closed: isTempClosed,
    hours: schedule,
    ...status
  };
}

module.exports = { hoursView, operationalView, visitClosingTime, scheduleClock };
