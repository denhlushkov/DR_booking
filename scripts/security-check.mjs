#!/usr/bin/env node
/**
 * Системна перевірка безпеки інтегрованої системи (NFR-04) на стенді docker compose.
 *
 *   npm run stack:up && npm run test:security
 *
 * Обмеження спроб входу перевіряється останнім: після нього вхід з цієї IP-адреси
 * тимчасово блокується, тож скрипт чекає, доки ліміт відновиться.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { dirname, resolve } from 'node:path';
import { connect } from 'node:tls';
import { fileURLToPath } from 'node:url';

const HOST = process.env.HOST ?? 'localhost';
const HTTPS_PORT = Number(process.env.HTTPS_PORT ?? 8443);
const HTTP_PORT = Number(process.env.HTTP_PORT ?? 8080);
const RESULTS = resolve(dirname(fileURLToPath(import.meta.url)), '../docs/results/nfr-04-security.json');

function api(method, path, { token, body, headers = {} } = {}) {
  return new Promise((resolvePromise, reject) => {
    const payload = body ? JSON.stringify(body) : undefined;
    const req = httpsRequest(
      { host: HOST, port: HTTPS_PORT, path, method, rejectUnauthorized: false, headers: {
        ...(payload ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      } },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(data); } catch { /* HTML від Nginx */ }
          resolvePromise({ status: res.statusCode, headers: res.headers, body: json });
        });
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function tlsHandshake(options) {
  return new Promise((resolvePromise) => {
    const socket = connect({ host: HOST, port: HTTPS_PORT, servername: HOST, rejectUnauthorized: false, ...options }, () => {
      const protocol = socket.getProtocol();
      socket.end();
      resolvePromise({ ok: true, protocol });
    });
    socket.on('error', (error) => resolvePromise({ ok: false, error: error.code ?? error.message }));
  });
}

function httpRedirect() {
  return new Promise((resolvePromise, reject) => {
    httpRequest({ host: HOST, port: HTTP_PORT, path: '/bookings' }, (res) => {
      res.resume();
      resolvePromise({ status: res.statusCode, location: res.headers.location });
    }).on('error', reject).end();
  });
}

const login = (email, password) => api('POST', '/api/v1/auth/login', { body: { email, password } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const check = (name, passed, details) => {
  checks.push({ name, passed: Boolean(passed), details });
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}${details !== undefined ? `  ${JSON.stringify(details)}` : ''}`);
};

// 1. Транспорт
const tls13 = await tlsHandshake({ minVersion: 'TLSv1.3' });
check('TLS 1.3 приймається', tls13.ok && tls13.protocol === 'TLSv1.3', tls13);
const tls12 = await tlsHandshake({ maxVersion: 'TLSv1.2' });
check('TLS 1.2 і нижче відхиляються', !tls12.ok, tls12);
const redirect = await httpRedirect();
check('HTTP переадресовується на HTTPS', redirect.status === 301 && redirect.location?.startsWith('https://'), redirect);

// 2. Заголовки безпеки
const index = await api('GET', '/');
const required = ['strict-transport-security', 'content-security-policy', 'x-frame-options', 'x-content-type-options'];
check('Заголовки безпеки', required.every((h) => index.headers[h]), Object.fromEntries(required.map((h) => [h, index.headers[h] ?? null])));

// 3. Зберігання паролів
let hashes = null;
try {
  hashes = execFileSync('docker', ['compose', 'exec', '-T', 'db', 'psql', '-U', 'dr_booking', '-d', 'dr_booking', '-tAc',
    "SELECT count(*) FILTER (WHERE password_hash ~ '^\\$2[aby]\\$\\d{2}\\$'), count(*) FROM users"], { encoding: 'utf8' }).trim();
} catch { /* без Docker — пропускаємо */ }
if (hashes) {
  const [bcrypt, total] = hashes.split('|').map(Number);
  check('Усі паролі в БД — bcrypt-хеші', total > 0 && bcrypt === total, { bcrypt, total });
}

// 4. Автентифікація та авторизація
const employee = await login('employee@company.com', 'Employee12345');
check('Вхід із правильним паролем', employee.status === 200 && employee.body?.token);
const token = employee.body.token;
const me = await api('GET', '/api/v1/users/me', { token });
check('Профіль не містить хешу пароля', me.status === 200 && !('passwordHash' in me.body));
const [h, p] = token.split('.');
const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url')), role: 'ADMIN' })).toString('base64url');
check('Підроблений JWT (role=ADMIN) відхиляється', (await api('GET', '/api/v1/users', { token: `${h}.${forged}.x` })).status === 401);
check('Запит без токена відхиляється', (await api('GET', '/api/v1/bookings/me')).status === 401);
check('Співробітнику заборонені адмін-маршрути', (await api('GET', '/api/v1/users', { token })).status === 403);

// 5. Ін'єкції
const injection = await api('GET', `/api/v1/resources?zone=${encodeURIComponent("' OR 1=1 --")}`, { token });
check("SQL-ін'єкція в параметрі пошуку не спрацьовує", injection.status === 200 && Array.isArray(injection.body) && injection.body.length === 0, { status: injection.status, found: injection.body?.length });
const badId = await api('GET', `/api/v1/resources/${encodeURIComponent("1' OR '1'='1")}`, { token });
check("SQL-ін'єкція в ідентифікаторі відхиляється валідацією", badId.status === 400, { status: badId.status });

// 6. Захист від перебору паролів (останнім!)
const statuses = [];
for (let i = 0; i < 30; i += 1) statuses.push((await login('employee@company.com', `wrong-${i}`)).status);
const limited = statuses.filter((s) => s === 429).length;
check('Перебір паролів обмежується (429)', limited > 0 && statuses.slice(0, 20).every((s) => s === 401), { attempts: 30, rejected401: statuses.filter((s) => s === 401).length, limited429: limited });

const started = Date.now();
let recovered = false;
while (Date.now() - started < 90_000) {
  await sleep(3000);
  if ((await login('employee@company.com', 'Employee12345')).status === 200) { recovered = true; break; }
}
check('Після паузи вхід знову доступний', recovered, { afterSeconds: Math.round((Date.now() - started) / 1000) });

mkdirSync(dirname(RESULTS), { recursive: true });
const passed = checks.every((c) => c.passed);
writeFileSync(RESULTS, `${JSON.stringify({ measuredAt: new Date().toISOString(), passed, checks }, null, 2)}\n`);
console.log(passed ? '\nУсі перевірки безпеки пройдено' : '\nЄ непройдені перевірки');
process.exit(passed ? 0 : 1);
