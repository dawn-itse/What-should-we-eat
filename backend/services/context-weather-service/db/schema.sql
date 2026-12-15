CREATE TABLE IF NOT EXISTS weather_cache (
  latitude DECIMAL(6,3) NOT NULL,
  longitude DECIMAL(6,3) NOT NULL,
  payload JSON NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  PRIMARY KEY (latitude, longitude),
  KEY weather_cache_expiry_ix (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS external_api_usage (
  usage_day DATE NOT NULL PRIMARY KEY,
  calls BIGINT UNSIGNED NOT NULL DEFAULT 0
) ENGINE=InnoDB;
