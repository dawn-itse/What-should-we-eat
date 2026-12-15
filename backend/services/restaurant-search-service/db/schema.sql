CREATE TABLE IF NOT EXISTS restaurant (
  restaurant_id     CHAR(36)      NOT NULL,
  name              VARCHAR(200)  NOT NULL,
  description       VARCHAR(500)  NULL,
  phone             VARCHAR(30)   NULL,
  owner_user_id     CHAR(36)      NULL,
  owner_display_name VARCHAR(200) NULL,
  has_parking       TINYINT(1)    NULL,
  capacity          INT          NULL,
  temp_closed_until DATETIME(3)   NULL,
  temp_closed_reason VARCHAR(200) NULL,
  closed_by         ENUM('OWNER', 'ADMIN') NULL,
  visibility_status VARCHAR(20)   NOT NULL DEFAULT 'PENDING',
  verified_at       DATETIME(3)   NULL,
  verified_by       CHAR(36)      NULL,
  source_type       VARCHAR(30)   NOT NULL,
  source_ref        VARCHAR(512)  NULL,
  created_at        DATETIME(3)   NOT NULL,
  updated_at        DATETIME(3)   NOT NULL,
  PRIMARY KEY (restaurant_id),
  CONSTRAINT restaurant_status_ck CHECK (visibility_status IN ('PENDING', 'PUBLISHED', 'REJECTED', 'SUSPENDED', 'CLOSED')),
  CONSTRAINT restaurant_verified_ck CHECK ((verified_at IS NULL) = (verified_by IS NULL)),
  CONSTRAINT restaurant_parking_ck CHECK (has_parking IN (0, 1)),
  CONSTRAINT restaurant_capacity_ck CHECK (capacity >= 0),
  KEY restaurant_status_ix (visibility_status),
  KEY restaurant_owner_ix (owner_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE IF NOT EXISTS restaurant_hours (
  restaurant_id CHAR(36) NOT NULL,
  weekday       TINYINT UNSIGNED NOT NULL,
  open_time     TIME NOT NULL,
  close_time    TIME NOT NULL,
  PRIMARY KEY (restaurant_id, weekday, open_time, close_time),
  CONSTRAINT restaurant_hours_restaurant_fk FOREIGN KEY (restaurant_id) REFERENCES restaurant (restaurant_id) ON DELETE RESTRICT,
  CONSTRAINT restaurant_hours_weekday_ck CHECK (weekday BETWEEN 1 AND 7),
  CONSTRAINT restaurant_hours_time_ck CHECK (
    open_time BETWEEN '00:00:00' AND '23:59:00' AND close_time BETWEEN '00:00:00' AND '23:59:00'
    AND SECOND(open_time) = 0 AND SECOND(close_time) = 0
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE IF NOT EXISTS owner_application (
  application_id     CHAR(36) PRIMARY KEY,
  user_id            CHAR(36) NOT NULL,
  restaurant_id      CHAR(36) NOT NULL,
  owner_display_name VARCHAR(200) NOT NULL,
  phone              VARCHAR(30) NOT NULL,
  id_number_masked   CHAR(8) NOT NULL,
  license_file       VARCHAR(255) NOT NULL,
  id_file            VARCHAR(255) NOT NULL,
  status             ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
  reject_reason      VARCHAR(500) NULL,
  reviewed_by        CHAR(36) NULL,
  reviewed_at        DATETIME(3) NULL,
  created_at         DATETIME(3) NOT NULL,
  pending_restaurant_id CHAR(36) GENERATED ALWAYS AS (IF(status = 'PENDING', restaurant_id, NULL)) STORED,
  pending_user_id CHAR(36) GENERATED ALWAYS AS (IF(status = 'PENDING', user_id, NULL)) STORED,
  UNIQUE KEY owner_application_pending_restaurant_uq (pending_restaurant_id),
  UNIQUE KEY owner_application_pending_user_uq (pending_user_id),
  KEY owner_application_user_ix (user_id, created_at),
  CONSTRAINT owner_application_mask_ck CHECK (id_number_masked REGEXP '^[*]{4}[0-9]{4}$'),
  CONSTRAINT owner_application_restaurant_fk FOREIGN KEY (restaurant_id) REFERENCES restaurant (restaurant_id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE IF NOT EXISTS visit_intent (
  intent_id     CHAR(36) PRIMARY KEY,
  restaurant_id CHAR(36) NOT NULL,
  user_id       CHAR(36) NOT NULL,
  created_at    DATETIME(3) NOT NULL,
  arrival_at    DATETIME(3) NOT NULL,
  expires_at    DATETIME(3) NOT NULL,
  dwell_minutes TINYINT UNSIGNED NOT NULL,
  status        ENUM('ACTIVE', 'COMPLETED', 'CANCELLED', 'EXPIRED') NOT NULL DEFAULT 'ACTIVE',
  active_user_id CHAR(36) GENERATED ALWAYS AS (IF(status = 'ACTIVE', user_id, NULL)) STORED,
  UNIQUE KEY visit_intent_active_user_uq (active_user_id),
  KEY visit_intent_restaurant_ix (restaurant_id, status, expires_at),
  KEY visit_intent_user_ix (user_id),
  CONSTRAINT visit_intent_dwell_ck CHECK (dwell_minutes IN (15, 30, 45, 60)),
  CONSTRAINT visit_intent_restaurant_fk FOREIGN KEY (restaurant_id) REFERENCES restaurant (restaurant_id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE IF NOT EXISTS restaurant_location (
  location_id             CHAR(36)      NOT NULL,
  restaurant_id           CHAR(36)      NOT NULL,
  address_text            VARCHAR(500)  NOT NULL,
  latitude                DECIMAL(10,7) NOT NULL,
  longitude               DECIMAL(10,7) NOT NULL,
  provider                VARCHAR(10)   NOT NULL,
  provider_place_id       VARCHAR(512)  NULL,
  commune                 VARCHAR(100)  NULL,
  province                VARCHAR(100)  NULL,
  deprecated_address_text VARCHAR(500)  NULL,
  geocoded_at             DATETIME(3)   NULL,
  is_primary              TINYINT(1)    NOT NULL DEFAULT 0,
  primary_restaurant_id   CHAR(36) GENERATED ALWAYS AS (IF(is_primary = 1, restaurant_id, NULL)) STORED,
  PRIMARY KEY (location_id),
  CONSTRAINT restaurant_location_restaurant_fk FOREIGN KEY (restaurant_id) REFERENCES restaurant (restaurant_id) ON DELETE RESTRICT,
  CONSTRAINT restaurant_location_lat_ck CHECK (latitude BETWEEN -90 AND 90),
  CONSTRAINT restaurant_location_lng_ck CHECK (longitude BETWEEN -180 AND 180),
  CONSTRAINT restaurant_location_provider_ck CHECK (
    (provider = 'GOONG'  AND NULLIF(TRIM(provider_place_id), '') IS NOT NULL AND geocoded_at IS NOT NULL)
    OR (provider = 'MANUAL' AND provider_place_id IS NULL)
    OR (provider = 'OSM'    AND NULLIF(TRIM(provider_place_id), '') IS NOT NULL)
  ),
  UNIQUE KEY restaurant_location_provider_place_uq (provider, provider_place_id),
  UNIQUE KEY restaurant_location_primary_uq (primary_restaurant_id),
  KEY restaurant_location_restaurant_ix (restaurant_id),
  KEY restaurant_location_coord_ix (latitude, longitude)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE IF NOT EXISTS restaurant_discovery (
  location_id   CHAR(36)     NOT NULL,
  dish_keyword  VARCHAR(100) NOT NULL,
  discovered_at DATETIME(3)  NOT NULL,
  PRIMARY KEY (location_id, dish_keyword),
  KEY restaurant_discovery_keyword_ix (dish_keyword, location_id),
  CONSTRAINT restaurant_discovery_location_fk
    FOREIGN KEY (location_id) REFERENCES restaurant_location (location_id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE IF NOT EXISTS cuisine (
  cuisine_id CHAR(36)     NOT NULL,
  name       VARCHAR(100) NOT NULL,
  PRIMARY KEY (cuisine_id),
  UNIQUE KEY cuisine_name_uq (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE IF NOT EXISTS restaurant_cuisine (
  restaurant_id CHAR(36) NOT NULL,
  cuisine_id    CHAR(36) NOT NULL,
  PRIMARY KEY (restaurant_id, cuisine_id),
  CONSTRAINT restaurant_cuisine_restaurant_fk FOREIGN KEY (restaurant_id) REFERENCES restaurant (restaurant_id) ON DELETE RESTRICT,
  CONSTRAINT restaurant_cuisine_cuisine_fk FOREIGN KEY (cuisine_id) REFERENCES cuisine (cuisine_id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE IF NOT EXISTS menu_item (
  menu_item_id    CHAR(36)     NOT NULL,
  restaurant_id   CHAR(36)     NOT NULL,
  name            VARCHAR(200) NOT NULL,
  name_normalized VARCHAR(200) NOT NULL,
  description     VARCHAR(500) NULL,
  status          VARCHAR(20)  NOT NULL DEFAULT 'ACTIVE',
  created_at      DATETIME(3)  NOT NULL,
  updated_at      DATETIME(3)  NOT NULL,
  PRIMARY KEY (menu_item_id),
  CONSTRAINT menu_item_restaurant_fk FOREIGN KEY (restaurant_id) REFERENCES restaurant (restaurant_id) ON DELETE RESTRICT,
  KEY menu_item_restaurant_ix (restaurant_id),
  KEY menu_item_name_ix (name_normalized)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE IF NOT EXISTS price_assertion (
  price_assertion_id   CHAR(36)      NOT NULL,
  menu_item_id         CHAR(36)      NOT NULL,
  min_price            DECIMAL(12,0) NOT NULL,
  max_price            DECIMAL(12,0) NOT NULL,
  currency             CHAR(3)       NOT NULL DEFAULT 'VND',
  is_current           TINYINT(1)    NOT NULL DEFAULT 0,
  source_type          VARCHAR(30)   NOT NULL,
  source_reference     VARCHAR(255)  NULL,
  created_at           DATETIME(3)   NOT NULL,
  current_menu_item_id CHAR(36) GENERATED ALWAYS AS (IF(is_current = 1, menu_item_id, NULL)) STORED,
  PRIMARY KEY (price_assertion_id),
  CONSTRAINT price_assertion_menu_item_fk FOREIGN KEY (menu_item_id) REFERENCES menu_item (menu_item_id) ON DELETE RESTRICT,
  CONSTRAINT price_assertion_range_ck CHECK (min_price >= 0 AND max_price >= min_price),
  UNIQUE KEY price_assertion_current_uq (current_menu_item_id),
  KEY price_assertion_history_ix (menu_item_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;
