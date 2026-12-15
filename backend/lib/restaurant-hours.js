const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const SLOT_FIELDS = new Set(['weekday', 'open_time', 'close_time']);

function parseRestaurantHours(hours, invalid = (message) => new Error(message)) {
  if (!Array.isArray(hours) || hours.length > 70) throw invalid('Lịch mở cửa tối đa 70 ca.');
  const seen = new Set();
  return hours.map((slot) => {
    if (!slot || typeof slot !== 'object' || Array.isArray(slot) || Object.keys(slot).some((key) => !SLOT_FIELDS.has(key))) {
      throw invalid('Ca mở cửa chỉ gồm ngày, giờ mở và giờ đóng.');
    }
    const { weekday, open_time, close_time } = slot;
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) throw invalid('Ngày trong tuần phải từ 1 (Thứ hai) đến 7 (Chủ nhật).');
    if (typeof open_time !== 'string' || typeof close_time !== 'string' || !CLOCK.test(open_time) || !CLOCK.test(close_time)) {
      throw invalid('Giờ mở và đóng cửa phải có dạng HH:mm từ 00:00 đến 23:59.');
    }
    const key = `${weekday} ${open_time} ${close_time}`;
    if (seen.has(key)) throw invalid('Lịch mở cửa có ca trùng lặp.');
    seen.add(key);
    return { weekday, open_time, close_time };
  });
}

module.exports = { parseRestaurantHours };
