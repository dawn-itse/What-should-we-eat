require('../config');
const mysql = require('mysql2/promise');

const serviceDatabase = {
  auth: 'auth-service',
  weather: 'context-weather-service',
  nlp: 'nlp-conversation-service',
  search: 'restaurant-search-service',
  geo: 'routing-geo-service',
  feedback: 'feedback-review-service',
  preference: 'user-preference-service'
};

function databaseOptions(service, env = process.env) {
  if (!Object.hasOwn(serviceDatabase, service)) throw new Error('Service MySQL không hợp lệ.');
  const prefix = service.toUpperCase() + '_MYSQL_';
  const database = 'angiday_' + service;
  return {
    host: env[prefix + 'HOST'] || env.MYSQL_HOST || '127.0.0.1',
    port: Number(env[prefix + 'PORT'] || env.MYSQL_PORT) || 3306,
    database,
    user: database,
    password: env[prefix + 'PASSWORD'],
    charset: 'utf8mb4',
    timezone: 'Z',
    connectTimeout: 5000
  };
}

function usesMysql(service, env = process.env) {
  return env.DATABASE_MODE === 'mysql' ||
    (env.DATABASE_MODE !== 'memory' && Boolean(databaseOptions(service, env).password));
}

function createServicePool(service, env = process.env) {
  return mysql.createPool({ ...databaseOptions(service, env), connectionLimit: 8, queueLimit: 32 });
}

module.exports = { serviceDatabase, databaseOptions, usesMysql, createServicePool };
