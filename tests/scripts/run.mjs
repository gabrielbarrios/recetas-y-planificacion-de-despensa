#!/usr/bin/env node
// Self-contained runner for the API and E2E suites (docs/TESTING_STRATEGY.md §3).
//
//   node scripts/run.mjs api [vitest args…]
//   node scripts/run.mjs e2e [playwright args…]
//
// It checks that the Docker services answer, recreates the test database,
// builds what the suite needs, starts the test backend(s) (and the static web
// for E2E), runs the suite and stops everything it started, also on failure
// or Ctrl+C. It never touches the developer's own servers (ports 1337, 3000).
//
// Environment switches:
//   DESPENSA_SKIP_BUILD=1   reuse the existing builds (faster local reruns)
//   DESPENSA_KEEP_DB=1      do not recreate the test database
/* global console, fetch, setTimeout, URL */
import { spawn, spawnSync } from 'node:child_process';
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const testsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rootDir = path.resolve(testsDir, '..');
const backendDir = path.join(rootDir, 'apps', 'backend');
const webOutDir = path.join(rootDir, 'apps', 'web', 'out');
const logDir = path.join(testsDir, '.tmp');

const PORTS = { api: 1338, apiLimited: 1339, web: 3100, postgres: 5433, mailpit: 8025 };
const TEST_DATABASE = 'despensa_test';
const WEB_ORIGIN = `http://localhost:${PORTS.web}`;

const suite = process.argv[2];
const passthrough = process.argv.slice(3);
if (suite !== 'api' && suite !== 'e2e') {
  console.error('Usage: node scripts/run.mjs <api|e2e> [runner args…]');
  process.exit(2);
}

/** Things to undo, newest first. */
const cleanups = [];
let cleaning = false;

async function cleanup() {
  if (cleaning) return;
  cleaning = true;
  for (const undo of cleanups.reverse()) {
    try {
      await undo();
    } catch (error) {
      console.error(`[run] cleanup failed: ${error instanceof Error ? error.message : error}`);
    }
  }
}

function fail(message) {
  console.error(`\n[run] ${message}\n`);
  return new Error(message);
}

const log = (message) => console.log(`[run] ${message}`);

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

function portOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    socket.setTimeout(1500);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    const no = () => {
      socket.destroy();
      resolve(false);
    };
    socket.once('error', no);
    socket.once('timeout', no);
  });
}

async function assertDockerServices() {
  const hint = 'Start them with `docker compose up -d` at the repository root and try again.';
  if (!(await portOpen(PORTS.postgres))) {
    throw fail(`PostgreSQL does not answer on localhost:${PORTS.postgres}. ${hint}`);
  }
  const mailpitOk = await fetch(`http://localhost:${PORTS.mailpit}/api/v1/messages?limit=1`).then(
    (response) => response.ok,
    () => false,
  );
  if (!mailpitOk) throw fail(`Mailpit does not answer on localhost:${PORTS.mailpit}. ${hint}`);

  const probe = spawnSync(
    'docker',
    ['compose', 'exec', '-T', 'postgres', 'pg_isready', '-U', 'despensa'],
    {
      cwd: rootDir,
      encoding: 'utf8',
    },
  );
  if (probe.status !== 0) {
    throw fail(
      `\`docker compose exec postgres\` failed (${(probe.stderr || probe.stdout || '').trim()}). ${hint}`,
    );
  }
}

async function assertPortsFree(ports) {
  for (const port of ports) {
    if (await portOpen(port)) {
      throw fail(
        `Port ${port} is already in use. A previous test run may still be alive; ` +
          `stop it (lsof -nP -iTCP:${port} -sTCP:LISTEN) and try again.`,
      );
    }
  }
}

/**
 * One run at a time. Both suites share the test database and port 1338, and
 * the ports are only taken after a build that lasts minutes: without this, a
 * second run started meanwhile passes the port check, and then each run drops
 * the database the other one is using.
 */
function acquireRunLock() {
  mkdirSync(logDir, { recursive: true });
  const lockFile = path.join(logDir, 'run.lock');
  const isRunning = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error.code === 'EPERM';
    }
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(lockFile, `${process.pid} ${suite}\n`, { flag: 'wx' });
      cleanups.push(() => rmSync(lockFile, { force: true }));
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let owner = '';
      try {
        owner = readFileSync(lockFile, 'utf8').trim();
      } catch {
        // Removed between the two calls: try again.
      }
      const pid = Number.parseInt(owner, 10);
      if (Number.isInteger(pid) && isRunning(pid)) {
        throw fail(
          `Another test run is in progress (${owner.replace(' ', ', suite ')}). ` +
            'Wait for it to finish: both suites share the test database and port 1338.',
        );
      }
      // Left behind by a run that was killed.
      rmSync(lockFile, { force: true });
    }
  }
  throw fail('Could not take tests/.tmp/run.lock.');
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: rootDir, stdio: 'inherit', ...options });
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
}

function psql(database, sql) {
  const result = spawnSync(
    'docker',
    [
      'compose',
      'exec',
      '-T',
      'postgres',
      'psql',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'despensa',
      '-d',
      database,
      '-c',
      sql,
    ],
    { cwd: rootDir, encoding: 'utf8' },
  );
  if (result.status !== 0) throw fail(`psql failed: ${(result.stderr || result.stdout).trim()}`);
}

function resetDatabase() {
  log(`recreating database ${TEST_DATABASE}`);
  psql('postgres', `DROP DATABASE IF EXISTS ${TEST_DATABASE} WITH (FORCE)`);
  psql('postgres', `CREATE DATABASE ${TEST_DATABASE} OWNER despensa`);
  psql(TEST_DATABASE, 'CREATE EXTENSION IF NOT EXISTS unaccent');
}

async function build(steps) {
  if (process.env.DESPENSA_SKIP_BUILD === '1') {
    log('DESPENSA_SKIP_BUILD=1: reusing existing builds');
    return;
  }
  for (const { label, args, env } of steps) {
    log(`building ${label}`);
    const code = await run('pnpm', args, { env: { ...process.env, ...env } });
    if (code !== 0) throw fail(`Build failed: ${label}`);
  }
}

async function waitFor(label, check, timeoutMs, isAlive) {
  const startedAt = Date.now();
  for (;;) {
    if (await check()) return;
    if (!isAlive()) throw fail(`${label} exited before it was ready. See its log in tests/.tmp/.`);
    if (Date.now() - startedAt > timeoutMs)
      throw fail(`${label} was not ready after ${timeoutMs / 1000} s.`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** Starts a Strapi process of the built backend against the test database. */
async function startBackend(name, port, extraEnv) {
  if (!existsSync(path.join(backendDir, 'dist'))) {
    throw fail('apps/backend/dist does not exist: run without DESPENSA_SKIP_BUILD.');
  }
  mkdirSync(logDir, { recursive: true });
  const logFile = path.join(logDir, `${name}.log`);
  const out = createWriteStream(logFile);
  log(`starting ${name} on :${port} (log: ${path.relative(rootDir, logFile)})`);

  // Process env wins over apps/backend/.env, whose secrets are reused untouched.
  const child = spawn('pnpm', ['exec', 'strapi', 'start'], {
    cwd: backendDir,
    detached: true, // own process group, so the whole tree can be stopped
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(port),
      DATABASE_NAME: TEST_DATABASE,
      CORS_ORIGINS: WEB_ORIGIN,
      WEB_URL: WEB_ORIGIN,
      // The refresh cookie must work over plain http://localhost.
      REFRESH_COOKIE_SECURE: 'false',
      STRAPI_TELEMETRY_DISABLED: 'true',
      ...extraEnv,
    },
  });
  child.stdout.pipe(out);
  child.stderr.pipe(out);

  let alive = true;
  child.once('exit', () => {
    alive = false;
  });
  cleanups.push(async () => {
    if (!alive) return;
    log(`stopping ${name}`);
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      return;
    }
    const deadline = Date.now() + 8000;
    while (alive && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
    if (alive) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // already gone
      }
    }
  });

  await waitFor(
    name,
    async () => {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/_health`);
        return response.status === 204;
      } catch {
        return false;
      }
    },
    120_000,
    () => alive,
  );
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.map': 'application/json',
};

/** Minimal static host for the exported web app, the way a CDN would serve it. */
async function startStaticWeb() {
  if (!existsSync(path.join(webOutDir, 'index.html'))) {
    throw fail('apps/web/out does not exist: run without DESPENSA_SKIP_BUILD.');
  }
  const isFile = (file) => existsSync(file) && statSync(file).isFile();

  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', WEB_ORIGIN);
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      pathname = '/';
    }
    const requested = path.join(webOutDir, path.normalize(pathname));
    if (!requested.startsWith(webOutDir)) {
      response.writeHead(403).end();
      return;
    }

    let file;
    let status = 200;
    if (pathname.endsWith('/') && isFile(path.join(requested, 'index.html'))) {
      file = path.join(requested, 'index.html');
    } else if (isFile(requested)) {
      file = requested;
    } else if (isFile(path.join(requested, 'index.html'))) {
      // /recetas -> /recetas/ (the export uses trailingSlash).
      response.writeHead(308, { Location: `${pathname}/${url.search}` }).end();
      return;
    } else {
      file = path.join(webOutDir, '404.html');
      status = 404;
    }

    response.writeHead(status, {
      'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream',
      // Always revalidate: tests rebuild the app between runs.
      'Cache-Control': 'no-cache',
    });
    if (request.method === 'HEAD') response.end();
    else createReadStream(file).pipe(response);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORTS.web, '127.0.0.1', resolve);
  });
  log(`serving apps/web/out on ${WEB_ORIGIN}`);
  cleanups.push(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  await assertDockerServices();
  acquireRunLock();
  const ports = suite === 'api' ? [PORTS.api, PORTS.apiLimited] : [PORTS.api, PORTS.web];
  await assertPortsFree(ports);

  const apiUrl = `http://localhost:${PORTS.api}/api`;
  const buildSteps = [
    { label: 'packages', args: ['run', 'build:packages'] },
    { label: 'backend', args: ['--filter', '@despensa/backend', 'run', 'build'] },
  ];
  if (suite === 'e2e') {
    buildSteps.push({
      label: `web (NEXT_PUBLIC_API_URL=${apiUrl})`,
      args: ['--filter', '@despensa/web', 'run', 'build'],
      env: { NEXT_PUBLIC_API_URL: apiUrl },
    });
  }
  await build(buildSteps);

  // Again after the build, which takes minutes: never drop a database that a
  // backend started meanwhile is serving.
  await assertPortsFree(ports);
  if (process.env.DESPENSA_KEEP_DB !== '1') resetDatabase();

  // Limits far above anything the suites do; the dedicated rate-limit tests use the second instance.
  await startBackend('backend-test', PORTS.api, {
    AUTH_RATE_LIMIT_MAX: '100000',
    WRITE_RATE_LIMIT_MAX: '100000',
    SEARCH_RATE_LIMIT_MAX: '100000',
    // Per IP: every test shares 127.0.0.1.
    SHARED_RECIPE_RATE_LIMIT_MAX: '100000',
  });

  const env = {
    ...process.env,
    DESPENSA_API_URL: apiUrl,
    DESPENSA_WEB_URL: WEB_ORIGIN,
    DESPENSA_MAILPIT_URL: `http://localhost:${PORTS.mailpit}`,
  };

  let command;
  if (suite === 'api') {
    // Second instance, started after the first one finished creating the schema.
    await startBackend('backend-limited', PORTS.apiLimited, {
      AUTH_RATE_LIMIT_MAX: '3',
      AUTH_RATE_LIMIT_WINDOW_MINUTES: '1',
      WRITE_RATE_LIMIT_MAX: '5',
      WRITE_RATE_LIMIT_WINDOW_SECONDS: '60',
      SEARCH_RATE_LIMIT_MAX: '5',
      SEARCH_RATE_LIMIT_WINDOW_SECONDS: '60',
      SHARED_RECIPE_RATE_LIMIT_MAX: '5',
      SHARED_RECIPE_RATE_LIMIT_WINDOW_SECONDS: '60',
    });
    env.DESPENSA_LIMITED_API_URL = `http://localhost:${PORTS.apiLimited}/api`;
    env.DESPENSA_LIMITED_AUTH_MAX = '3';
    env.DESPENSA_LIMITED_WRITE_MAX = '5';
    command = ['exec', 'vitest', 'run', ...passthrough];
  } else {
    await startStaticWeb();
    const install = await run('pnpm', ['exec', 'playwright', 'install', 'chromium'], {
      cwd: testsDir,
    });
    if (install !== 0) throw fail('Could not install Chromium for Playwright.');
    command = ['exec', 'playwright', 'test', ...passthrough];
  }

  log(`running: pnpm ${command.join(' ')}`);
  return run('pnpm', command, { cwd: testsDir, env });
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    void cleanup().then(() => process.exit(130));
  });
}

const exitCode = await main().catch((error) => {
  // Errors built by fail() were already printed.
  if (!(error instanceof Error) || !String(error.stack).includes('fail')) console.error(error);
  return 1;
});
await cleanup();
process.exit(exitCode);
