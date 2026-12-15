INSERT INTO search_area
  (area_id, name, short_label, anchor_address, anchor_latitude, anchor_longitude, anchor_place_id, display_order, is_active)
VALUES
  ('18000000-0000-4000-8000-000000000004', 'Đại học Tôn Đức Thắng, Quận 7', 'ĐH Tôn Đức Thắng (Q7)', '19 Nguyễn Hữu Thọ, Tân Phong, Quận 7, TP.HCM',       10.7326689, 106.6997696, NULL, 0, 1),
  ('18000000-0000-4000-8000-000000000005', 'Quận 4 — Công viên Khánh Hội',  'Quận 4 (Khánh Hội)',    '229 Đường Số 48, Vĩnh Hội, Quận 4, TP.HCM',         10.7572321, 106.6985583, NULL, 1, 1),
  ('18000000-0000-4000-8000-000000000006', 'Quận 3 — Hồ Con Rùa',           'Quận 3 (Hồ Con Rùa)',   'Công trường Quốc Tế, Hồ Con Rùa, Quận 3, TP.HCM',   10.7826608, 106.6959150, NULL, 2, 1),
  ('18000000-0000-4000-8000-000000000007', 'Quận 5 — ĐH Sư phạm TP.HCM',    'Quận 5 (An Dương Vương)', '280 An Dương Vương, Chợ Quán, Quận 5, TP.HCM',   10.7613940, 106.6821834, NULL, 3, 1),
  ('18000000-0000-4000-8000-000000000001', 'Lê Văn Lương, Hà Nội',          'Lê Văn Lương',          '68 Lê Văn Lương, Hà Nội',                            21.0048000, 105.8042000, NULL, 4, 1),
  ('18000000-0000-4000-8000-000000000002', 'Đại học Bách Khoa, Hà Nội',     'ĐH Bách Khoa',          '1 Đại Cồ Việt, Hà Nội',                              21.0051000, 105.8432000, NULL, 5, 1),
  ('18000000-0000-4000-8000-000000000003', 'Duy Tân, Hà Nội',               'Duy Tân',               '78 Duy Tân, Hà Nội',                                 21.0312000, 105.7829000, NULL, 6, 1)
ON DUPLICATE KEY UPDATE
  anchor_latitude = VALUES(anchor_latitude),
  anchor_longitude = VALUES(anchor_longitude),
  display_order = VALUES(display_order);
