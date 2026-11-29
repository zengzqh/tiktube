const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
process.env.LITE_TEST = "1";
const { ProxyManager, _test } = require("../proxy");
const { parseSubscription, buildConfig, requestText } = _test;
const link = "vless://11111111-2222-4333-8444-555555555555@example.com:443?security=reality&type=tcp&flow=xtls-rprx-vision&sni=www.example.com&fp=chrome&pbk=testkey&sid=abcd#Example";

async function serve(t, handler) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("VLESS Reality uses realitySettings, not tlsSettings", async () => {
  const [node] = await parseSubscription(link);
  const config = buildConfig(node);
  const out = config.outbounds[0];
  assert.equal(out.protocol, "vless");
  assert.equal(out.settings.vnext[0].users[0].flow, "xtls-rprx-vision");
  assert.equal(out.streamSettings.realitySettings.publicKey, "testkey");
  assert.equal(out.streamSettings.realitySettings.shortId, "abcd");
  assert.equal(out.streamSettings.tlsSettings, undefined);
  assert.equal(config.inbounds[0].listen, "127.0.0.1");
  assert.equal(config.inbounds[1].listen, "127.0.0.1");
});

test("VLESS TLS + WS / gRPC / IPv6", async () => {
  const [node] = await parseSubscription("vless://id@[2001:db8::1]:443?security=tls&type=ws&path=%2Fvideo&host=edge.example&sni=tls.example&alpn=h2%2Chttp%2F1.1");
  assert.equal(node.address, "2001:db8::1");
  const { streamSettings } = buildConfig(node).outbounds[0];
  assert.equal(streamSettings.wsSettings.path, "/video");
  assert.equal(streamSettings.tlsSettings.serverName, "tls.example");
  assert.deepEqual(streamSettings.tlsSettings.alpn, ["h2", "http/1.1"]);
  const [grpc] = await parseSubscription("vless://id@host:443?security=tls&type=grpc&serviceName=video");
  assert.equal(buildConfig(grpc).outbounds[0].streamSettings.grpcSettings.serviceName, "video");
});

test("plain, base64 and URL-safe base64 subscriptions; skip bad nodes", async () => {
  const input = `# comment\n${link}\nvless://bad@host:99999\nnot-a-node\n${link}`;
  assert.equal((await parseSubscription(input)).length, 2);
  assert.equal((await parseSubscription(Buffer.from(input).toString("base64"))).length, 2);
  assert.equal((await parseSubscription(Buffer.from(input).toString("base64url"))).length, 2);
  assert.deepEqual(await parseSubscription("vless://invalid"), []);
});

test("VMess, Trojan, Shadowsocks use Xray protocol names", async () => {
  const vmess = "vmess://" + Buffer.from(JSON.stringify({ add: "host", port: 443, id: "id", net: "ws", tls: "tls" })).toString("base64");
  const [vm] = await parseSubscription(vmess);
  assert.equal(buildConfig(vm).outbounds[0].protocol, "vmess");
  const [tr] = await parseSubscription("trojan://pass@host:443?sni=edge.example");
  assert.equal(buildConfig(tr).outbounds[0].settings.servers[0].password, "pass");
  for (const uri of ["ss://aes-256-gcm:pass@host:8388", "ss://" + Buffer.from("aes-256-gcm:pass@host:8388").toString("base64")]) {
    const [ss] = await parseSubscription(uri);
    assert.equal(buildConfig(ss).outbounds[0].protocol, "shadowsocks");
    assert.equal(ss.port, 8388);
  }
});

test("fetch a subscription through redirects", async t => {
  const url = await serve(t, (req, res) => {
    if (req.url === "/sub") { res.writeHead(302, { Location: "/content" }); res.end(); }
    else res.end(Buffer.from(link).toString("base64"));
  });
  assert.equal((await parseSubscription(url + "/sub"))[0].address, "example.com");
});

test("HTTP errors and redirect loops reject instead of returning empty data", async t => {
  const url = await serve(t, (req, res) => {
    if (req.url === "/loop") res.writeHead(302, { Location: "/loop" });
    else res.writeHead(503);
    res.end();
  });
  await assert.rejects(requestText(url), /503/);
  await assert.rejects(requestText(url + "/loop"), /重定向过多/);
  await assert.rejects(requestText("file:///etc/passwd"), /HTTP/);
});

test("redirects do not leak cookies / authorization across origins", async t => {
  const dest = await serve(t, (req, res) => res.end(JSON.stringify(req.headers)));
  const source = await serve(t, (_req, res) => { res.writeHead(302, { Location: dest }); res.end(); });
  const headers = JSON.parse(await requestText(source, { headers: { Authorization: "secret", Cookie: "secret" } }));
  assert.equal(headers.authorization, undefined);
  assert.equal(headers.cookie, undefined);
});

test("desktop native HTTP works directly without a configured proxy", async t => {
  const url = await serve(t, (req, res) => {
    let body = "";
    req.on("data", chunk => body += chunk);
    req.on("end", () => res.end(req.method === "POST" ? body : "direct"));
  });
  const pm = new ProxyManager(os.tmpdir());
  assert.equal(await pm.httpGet(url), "direct");
  assert.equal(await pm.httpPost(url, { "Content-Type": "application/json" }, { hello: true }), '{"hello":true}');
});

test("preferences persist and offline cached binary is reused", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "liteview-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pm = new ProxyManager(dir, path.join(dir, "no-bundled-core"));
  pm.setSubscription(link, false);
  const restored = new ProxyManager(dir, path.join(dir, "no-bundled-core"));
  assert.equal(restored.loadConfig().subscription, link);
  assert.equal(restored.config.autoConnect, false);
  fs.mkdirSync(pm.xrayDir);
  const bin = path.join(pm.xrayDir, process.platform === "win32" ? "xray.exe" : "xray");
  fs.writeFileSync(bin, Buffer.alloc(1000001));
  assert.equal(await restored.ensureBinary(), bin);
});

test("missing bundled/cached core gives an actionable error", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "liteview-missing-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pm = new ProxyManager(dir, path.join(dir, "no-bundled-core"));
  await assert.rejects(pm.ensureBinary(), /未找到 Xray/);
});
