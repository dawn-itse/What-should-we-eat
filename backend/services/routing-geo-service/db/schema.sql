CREATE TABLE IF NOT EXISTS search_area (
  area_id          CHAR(36)      NOT NULL,
  name             VARCHAR(100)  NOT NULL,
  short_label      VARCHAR(40)   NOT NULL,
  anchor_address   VARCHAR(500)  NOT NULL,
  anchor_latitude  DECIMAL(10,7) NOT NULL,
  anchor_longitude DECIMAL(10,7) NOT NULL,
  anchor_place_id  VARCHAR(512)  NULL,
  display_order    INT           NOT NULL DEFAULT 0,
  is_active        TINYINT(1)    NOT NULL DEFAULT 1,
  PRIMARY KEY (area_id),
  UNIQUE KEY search_area_name_uq (name),
  KEY search_area_active_order_ix (is_active, display_order),
  CONSTRAINT search_area_lat_ck CHECK (anchor_latitude BETWEEN -90 AND 90),
  CONSTRAINT search_area_lng_ck CHECK (anchor_longitude BETWEEN -180 AND 180),
  CONSTRAINT search_area_order_ck CHECK (display_order BETWEEN 0 AND 10000),
  CONSTRAINT search_area_active_ck CHECK (is_active IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE IF NOT EXISTS external_api_usage (
  usage_day DATE NOT NULL PRIMARY KEY,
  calls BIGINT UNSIGNED NOT NULL DEFAULT 0
) ENGINE=InnoDB;
