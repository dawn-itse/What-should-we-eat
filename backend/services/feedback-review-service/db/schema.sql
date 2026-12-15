CREATE TABLE IF NOT EXISTS review (
  review_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  restaurant_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  author_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  rating TINYINT NOT NULL,
  body VARCHAR(1000) NOT NULL,
  status ENUM('PENDING', 'PUBLISHED', 'REJECTED', 'HIDDEN') NOT NULL DEFAULT 'PUBLISHED',
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  UNIQUE KEY review_restaurant_author_uq (restaurant_id, author_user_id),
  KEY review_restaurant_status_created_ix (restaurant_id, status, created_at),
  CONSTRAINT review_rating_ck CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT review_body_ck CHECK (CHAR_LENGTH(TRIM(body)) > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE IF NOT EXISTS price_report (
  price_report_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  restaurant_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  menu_item_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  price_assertion_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  submitted_by CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  report_type ENUM('WRONG_PRICE', 'MISSING_PRICE') NOT NULL,
  observed_price DECIMAL(12,0) NULL,
  comment VARCHAR(500) NULL,
  evidence_uri VARCHAR(512) NULL,
  moderation_status ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
  reviewed_by CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  review_note VARCHAR(500) NULL,
  submitted_at DATETIME(3) NOT NULL,
  reviewed_at DATETIME(3) NULL,
  KEY price_report_status_submitted_ix (moderation_status, submitted_at),
  KEY price_report_menu_item_ix (menu_item_id, submitted_at),
  KEY price_report_restaurant_ix (restaurant_id),
  CONSTRAINT price_report_type_ck CHECK (
    (report_type = 'WRONG_PRICE' AND price_assertion_id IS NOT NULL)
    OR (report_type = 'MISSING_PRICE' AND price_assertion_id IS NULL)
  ),
  CONSTRAINT price_report_observed_price_ck CHECK (observed_price IS NULL OR observed_price >= 0),
  CONSTRAINT price_report_review_ck CHECK (
    (moderation_status = 'PENDING' AND reviewed_at IS NULL)
    OR (moderation_status IN ('APPROVED', 'REJECTED') AND reviewed_at IS NOT NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE IF NOT EXISTS contribution (
  contribution_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  submitted_by CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  restaurant_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  contribution_type ENUM('NEW_RESTAURANT', 'RESTAURANT_CORRECTION', 'MENU_CORRECTION', 'CLOSED_REPORT', 'OPERATIONAL_INFO_REPORT') NOT NULL,
  payload JSON NOT NULL,
  evidence_uri VARCHAR(512) NULL,
  status ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
  reviewed_by CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  review_note VARCHAR(500) NULL,
  submitted_at DATETIME(3) NOT NULL,
  reviewed_at DATETIME(3) NULL,
  KEY contribution_status_submitted_ix (status, submitted_at),
  KEY contribution_restaurant_ix (restaurant_id),
  CONSTRAINT contribution_payload_object_ck CHECK (JSON_TYPE(payload) = 'OBJECT'),
  CONSTRAINT contribution_restaurant_ref_ck CHECK (
    contribution_type = 'NEW_RESTAURANT' OR restaurant_id IS NOT NULL
  ),
  CONSTRAINT contribution_review_ck CHECK (
    (status = 'PENDING' AND reviewed_at IS NULL)
    OR (status IN ('APPROVED', 'REJECTED') AND reviewed_at IS NOT NULL)
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE IF NOT EXISTS audit_event (
  audit_event_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  actor_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  entity_type VARCHAR(40) NOT NULL,
  entity_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  action VARCHAR(80) NOT NULL,
  before_data JSON NULL,
  after_data JSON NULL,
  occurred_at DATETIME(3) NOT NULL,
  KEY audit_event_occurred_ix (occurred_at),
  KEY audit_event_entity_ix (entity_type, entity_id, occurred_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;
