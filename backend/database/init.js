const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { createConnection, escapeId } = require('mysql2/promise');
const { serviceDatabase, databaseOptions } = require('./pool');

function dbFile(service, name) {
  return path.join(__dirname, '..', 'services', serviceDatabase[service], 'db', name + '.sql');
}

function qualified(database, table) {
  return escapeId(database, true) + '.' + escapeId(table, true);
}

async function migrateLegacy(connection, source, databases) {
  if (databases.some(({ database }) => database === source)) {
    throw new Error('Database cũ trùng với database đích.');
  }

  await connection.beginTransaction();
  try {
    for (const { database, tables } of databases) {
      // The API usage counters were introduced after the legacy single database.
      for (const table of tables.filter((name) => name !== 'external_api_usage')) {
        const target = qualified(database, table);
        const [existing] = await connection.query(`SELECT 1 FROM ${target} LIMIT 1`);
        if (existing.length) throw new Error(`Database đích đã có dữ liệu: ${database}.${table}.`);
        const [columns] = await connection.execute(
          `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
           WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND GENERATION_EXPRESSION = ''
           ORDER BY ORDINAL_POSITION`,
          [database, table]
        );
        const names = columns.map(({ COLUMN_NAME }) => escapeId(COLUMN_NAME, true)).join(', ');
        await connection.query(
          `INSERT INTO ${target} (${names}) SELECT ${names} FROM ${qualified(source, table)}`
        );
      }
    }
    await connection.commit();
    console.log('Đã sao chép dữ liệu cũ sang 7 database.');
  } catch (error) {
    await connection.rollback();
    throw error;
  }
}

async function init() {
  const databases = Object.keys(serviceDatabase).map((service) => ({
    service,
    ...databaseOptions(service)
  }));
  for (const { service, password } of databases) {
    if (!password) throw new Error(`Thiếu ${service.toUpperCase()}_MYSQL_PASSWORD.`);
  }
  const rootPassword = process.env.MYSQL_ROOT_PASSWORD;
  const passwords = [rootPassword, ...databases.map(({ password }) => password)];
  if (new Set(passwords).size !== passwords.length) {
    throw new Error('Root và từng tài khoản service cần mật khẩu MySQL khác nhau.');
  }

  const connection = await createConnection({
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT) || 3306,
    user: 'root',
    password: rootPassword,
    charset: 'utf8mb4',
    multipleStatements: true
  });

  try {
    const [[{ acquired }]] = await connection.query("SELECT GET_LOCK('angiday_database_init', 60) AS acquired");
    if (acquired !== 1) throw new Error('Một tiến trình khác đang khởi tạo database.');

    for (const config of databases) {
      const { service, database, user, password } = config;
      const schema = readFileSync(dbFile(service, 'schema'), 'utf8');
      const schemaId = escapeId(database, true);
      const account = connection.escape(user) + "@'%'";
      await connection.query(`CREATE DATABASE IF NOT EXISTS ${schemaId} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_ci`);
      await connection.query('USE ' + schemaId);
      await connection.query(schema);
      await connection.query(`CREATE USER IF NOT EXISTS ${account} IDENTIFIED BY ?`, [password]);
      await connection.query(`ALTER USER ${account} IDENTIFIED BY ?`, [password]);
      config.tables = [...schema.matchAll(/^CREATE TABLE IF NOT EXISTS (\w+)/gm)].map((match) => match[1]);
      for (const table of config.tables) {
        await connection.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${qualified(database, table)} TO ${account}`);
      }
    }

    const legacy = process.env.MYSQL_LEGACY_DATABASE;
    if (legacy) {
      await migrateLegacy(connection, legacy, databases);
    } else {
      for (const { service, database } of databases) {
        const file = dbFile(service, 'seed');
        if (!existsSync(file)) continue;
        await connection.query('USE ' + escapeId(database, true));
        await connection.query(readFileSync(file, 'utf8'));
      }
    }
    console.log('Đã khởi tạo 7 database MySQL với tài khoản riêng cho từng service.');
  } finally {
    await connection.end();
  }
}

init().catch((error) => {
  console.error('Không khởi tạo được MySQL:', error.code || error.message);
  process.exitCode = 1;
});
