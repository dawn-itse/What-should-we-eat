CREATE TABLE IF NOT EXISTS dietary_restriction (
  restriction_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  name           VARCHAR(100) NOT NULL,
  UNIQUE KEY dietary_restriction_name_uq (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE IF NOT EXISTS dish_category (
  dish_category_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  name             VARCHAR(100) NOT NULL,
  UNIQUE KEY dish_category_name_uq (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE IF NOT EXISTS user_preference (
  user_id        CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  diet_mode      VARCHAR(20) NULL,
  transport_mode VARCHAR(20) NOT NULL DEFAULT 'FLEXIBLE',
  settings       JSON NOT NULL,
  updated_at     DATETIME(3) NOT NULL,
  CONSTRAINT user_preference_diet_ck CHECK (diet_mode IS NULL OR diet_mode IN ('VEGETARIAN')),
  CONSTRAINT user_preference_transport_ck CHECK (transport_mode IN ('WALKING', 'MOTORBIKE', 'FLEXIBLE')),
  CONSTRAINT user_preference_settings_ck CHECK (JSON_TYPE(settings) = 'OBJECT')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE IF NOT EXISTS user_restriction (
  user_id        CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  restriction_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (user_id, restriction_id),
  CONSTRAINT user_restriction_restriction_fk FOREIGN KEY (restriction_id) REFERENCES dietary_restriction(restriction_id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE IF NOT EXISTS user_favorite_dish (
  user_id          CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  dish_category_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (user_id, dish_category_id),
  CONSTRAINT user_fav_dish_cat_fk FOREIGN KEY (dish_category_id) REFERENCES dish_category(dish_category_id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;

CREATE TABLE IF NOT EXISTS favorite_restaurant (
  user_id       CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  restaurant_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at    DATETIME(3) NOT NULL,
  PRIMARY KEY (user_id, restaurant_id),
  KEY favorite_restaurant_created_ix (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;
