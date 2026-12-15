const { existsSync } = require('node:fs');
const path = require('node:path');

const envFile = path.join(__dirname, '.env');
if (process.env.SKIP_ENV_FILE !== '1' && existsSync(envFile)) process.loadEnvFile(envFile);
