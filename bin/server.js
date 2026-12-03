#!/usr/bin/env node
// @ts-check
// stdio 서버. 표준출력에는 JSON-RPC 메시지만 쓰고, 진단은 표준에러로 보낸다(입력값은 기록하지 않는다).
import { createInterface } from 'node:readline';
import { createHandler } from '../src/rpc.js';

/** @param {any} m */
const send = m => process.stdout.write(JSON.stringify(m) + '\n');

const handle = createHandler({ send });
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async line => {
  if (!line.trim()) return;
  try {
    let msg;
    try { msg = JSON.parse(line); } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return; }
    if (Array.isArray(msg)) {
      const rs = (await Promise.all(msg.map(handle))).filter(Boolean);
      if (rs.length) send(rs);
    } else {
      const r = await handle(msg);
      if (r) send(r);
    }
  } catch {
    process.stderr.write('server error\n');
  }
});
