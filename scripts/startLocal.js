import { existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { createLocalEnv } from './createLocalEnv.js';

process.umask(0o077);
if (!existsSync('.env')) createLocalEnv();
process.loadEnvFile('.env');
const url = new URL(process.env.DATABASE_URL);
if (url.hostname !== '127.0.0.1' || url.pathname !== '/postgres') {
  throw new Error('Для собственной базы используйте npm run start:external.');
}
mkdirSync('.local', { recursive: true });
const databaseDir = resolve('.local/postgres');
const database = new EmbeddedPostgres({
  databaseDir, user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
  port: Number(url.port), persistent: true, authMethod: 'scram-sha-256',
  autoRehydrateSymlinks: true,
  postgresFlags: ['-h', '127.0.0.1', '-c', "unix_socket_directories="],
  initdbFlags: ['--encoding=UTF8', '--locale=C']
});
let ownsDatabaseProcess = false;
try {
  if (!existsSync(resolve(databaseDir, 'PG_VERSION'))) await database.initialise();
  const client = database.getPgClient('postgres', '127.0.0.1');
  let databaseAvailable = false;
  try {
    await client.connect();
    databaseAvailable = true;
  } catch (error) {
    if (error.code !== 'ECONNREFUSED') throw error;
  } finally {
    await client.end().catch(() => {});
  }
  if (!databaseAvailable) {
    await database.start();
    ownsDatabaseProcess = true;
  }
  const cli = resolve('node_modules/prisma/build/index.js');
  execFileSync(process.execPath, [cli, 'generate'], { stdio: 'inherit' });
  execFileSync(process.execPath, [cli, 'migrate', 'deploy'], { stdio: 'inherit' });
  if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD &&
      process.env.DEMO_EMAIL && process.env.DEMO_PASSWORD) {
    execFileSync(process.execPath, ['scripts/seedDatabase.js'], { stdio: 'inherit' });
  } else {
    console.warn('Начальное заполнение пропущено: в .env не заданы реквизиты учебных аккаунтов.');
  }
  await import('../server.js');
} catch (error) {
  if (ownsDatabaseProcess) await database.stop();
  throw error;
}
