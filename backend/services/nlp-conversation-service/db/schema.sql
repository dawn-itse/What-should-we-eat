CREATE TABLE IF NOT EXISTS nlp_dish_alias (
  alias_normalized VARCHAR(150) COLLATE utf8mb4_0900_as_cs PRIMARY KEY,
  canonical_dish VARCHAR(100) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
