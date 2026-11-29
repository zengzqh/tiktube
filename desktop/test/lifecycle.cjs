const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { ProxyManager } = require("../proxy");

test("manager serializes startup, tunnels HTTP, and stops its child", { skip: process.platform === "win32" }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "liteview-lifecycle-"));
  const pm = new ProxyManager(dir, path.join(dir, "none"));
  const origin = http.createServer((_req, res) => res.end("through-proxy"));
  await new Promise(resolve => origin.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await pm.stop();
    await new Promise(resolve => origin.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.mkdirSync(pm.xrayDir);
  const executable = path.join(pm.xrayDir, "xray");
  // 这是进程生命周期测试替身，不是真正的 Xray；不验证加密隧道或外网连通性。
  const fixture = `#!/usr/bin/env node
const http = require('http');
const net = require('net');
const server = http.createServer();
server.on('connect', (req, client, head) => {
  const target = new URL('http://' + req.url);
  const upstream = net.connect(Number(target.port), target.hostname, () => {
    client.write('HTTP/1.1 200 Connection Established\\r\\n\\r\\n');
    upstream.write(head);
    client.pipe(upstream); upstream.pipe(client);
  });
  upstream.on('error', () => client.destroy());
  client.on('error', () => upstream.destroy());
});
server.listen(10809, '127.0.0.1');
net.createServer().listen(10808, '127.0.0.1');
`;
  fs.writeFileSync(executable, fixture + "\n/*" + " ".repeat(1000001) + "*/", { mode: 0o755 });
  pm.setSubscription("vless://11111111-2222-4333-8444-555555555555@example.com:443?security=tls", true);
  let prepared = 0;
  const original = pm.ensureBinary.bind(pm);
  pm.ensureBinary = () => { prepared++; return original(); };
  const results = await Promise.all([pm.start(), pm.start()]);
  assert.ok(results.every(result => result.running));
  assert.equal(prepared, 1);
  assert.equal(await pm.httpGet(`http://127.0.0.1:${origin.address().port}`), "through-proxy");
  const child = pm.proc;
  await pm.stop();
  assert.equal(pm.status().running, false);
  assert.equal(pm.proc, null);
  assert.notEqual(child.exitCode === null && child.signalCode === null, true);
});
