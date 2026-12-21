import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import express from 'express';
import { isLoopback, localOnly } from '../server/security.js';

/** `fetch` does not allow overriding `Host`, so go through node:http. */
function status(port: number, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: '/', headers }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      })
      .on('error', reject);
  });
}

async function listen(bindHost: string): Promise<http.Server> {
  const app = express();
  app.use(localOnly(bindHost));
  app.get('/', (_req, res) => void res.json({ ok: true }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

const portOf = (server: http.Server): number => (server.address() as AddressInfo).port;

let local: http.Server;
let exposed: http.Server;

before(async () => {
  local = await listen('127.0.0.1');
  exposed = await listen('0.0.0.0');
});

after(() => {
  local.close();
  exposed.close();
});

test('isLoopback recognises the loopback names only', () => {
  for (const name of ['localhost', '127.0.0.1', '::1', '[::1]']) assert.ok(isLoopback(name), name);
  for (const name of ['0.0.0.0', '192.168.0.10', 'localhost.evil.com']) {
    assert.ok(!isLoopback(name), name);
  }
});

test('loopback hosts pass on any port, including the Vite dev proxy', async () => {
  const port = portOf(local);
  for (const host of [`127.0.0.1:${port}`, 'localhost', '[::1]:4000']) {
    assert.equal(await status(port, { Host: host }), 200, host);
  }
  const dev = { Host: 'localhost:5173', Origin: 'http://localhost:5173' };
  assert.equal(await status(port, dev), 200);
});

test('a rebound domain is rejected even when it resolves to loopback', async () => {
  const port = portOf(local);
  const evil = `evil.example:${port}`;
  assert.equal(await status(port, { Host: evil }), 403);
  assert.equal(await status(port, { Host: evil, Origin: `http://${evil}` }), 403);
});

test('requests from another origin are rejected', async () => {
  const port = portOf(local);
  const Host = `localhost:${port}`;
  for (const Origin of ['https://evil.example', 'http://localhost:9999', 'null']) {
    assert.equal(await status(port, { Host, Origin }), 403, Origin);
  }
});

test('an explicit HOST override accepts other names but still checks the origin', async () => {
  const port = portOf(exposed);
  const Host = 'my-machine.lan:4000';
  assert.equal(await status(port, { Host }), 200);
  assert.equal(await status(port, { Host, Origin: `http://${Host}` }), 200);
  assert.equal(await status(port, { Host, Origin: 'https://evil.example' }), 403);
});
