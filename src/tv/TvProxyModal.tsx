import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Link2,
  Power,
  QrCode,
  RefreshCw,
  Shield,
  Trash2,
  X,
} from "lucide-react";
import { useLayer } from "../lib/nav";
import {
  clearVlessData,
  mergeVlessNodes,
  saveVlessSubscription,
  setPrefs,
  setVlessActive,
  updateVlessLatency,
  usePrefs,
} from "../lib/store";
import {
  applyVlessToNative,
  fetchSubscription,
  onQrPushReceived,
  parseSubscriptionText,
  startQrPushServer,
  stopQrPushServer,
  testVlessNode,
  type QrPushInfo,
  type VlessNode,
} from "../lib/vless";
import { focusFirstInScope } from "./focus";
import { generateQrMatrix } from "./qr";

function QrSvg({ value }: { value: string }) {
  const mat = useMemo(() => {
    try {
      return generateQrMatrix(value);
    } catch {
      return null;
    }
  }, [value]);

  if (!mat) return null;
  const quiet = 4;
  const dim = mat.size + quiet * 2;

  return (
    <svg
      viewBox={`0 0 ${dim} ${dim}`}
      className="h-44 w-44 rounded-2xl bg-white p-2 shadow-lg"
      role="img"
      aria-label="扫码推送订阅链接二维码"
    >
      <rect width={dim} height={dim} fill="#ffffff" />
      {mat.modules.map((row, r) =>
        row.map((dark, c) =>
          dark ? <rect key={`${r}-${c}`} x={c + quiet} y={r + quiet} width={1} height={1} fill="#111111" /> : null
        )
      )}
    </svg>
  );
}

export function TvProxyModal({ onClose }: { onClose: () => void }) {
  useLayer(true, onClose);
  const p = usePrefs();

  const [input, setInput] = useState(p.vlessSubUrl || "");
  const [busy, setBusy] = useState(false);
  const [testingId, setTestingId] = useState<string>("");
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [pushInfo, setPushInfo] = useState<QrPushInfo>(() => startQrPushServer());

  const activeNode = useMemo(
    () => p.vlessNodes.find((n) => n.id === p.vlessActiveId),
    [p.vlessNodes, p.vlessActiveId]
  );

  useEffect(() => {
    const t = window.setTimeout(() => focusFirstInScope("[data-tv-proxy-focus]"), 40);
    return () => window.clearTimeout(t);
  }, []);

  const handleImportedPayload = useCallback(async (rawText: string, fromPush = false) => {
    const t = rawText.trim();
    if (!t) return;
    setBusy(true);
    setNotice({ ok: true, text: fromPush ? "收到手机推送，正在解析..." : "正在导入..." });
    try {
      if (/^https?:\/\/\S+$/i.test(t)) {
        setInput(t);
        const nodes = await fetchSubscription(t);
        saveVlessSubscription(nodes, t);
        const firstSupported = nodes.find((n) => !n.unsupportedReason);
        if (firstSupported) {
          setVlessActive(firstSupported.id, true);
          applyVlessToNative(true, firstSupported);
        }
        setNotice({
          ok: true,
          text: `${fromPush ? "扫码推送成功！" : "订阅更新成功！"}共解析 ${nodes.length} 个 VLESS 节点`,
        });
      } else {
        const nodes = parseSubscriptionText(t);
        if (nodes.length === 0) {
          throw new Error("未识别到有效的 vless:// 链接或订阅内容");
        }
        mergeVlessNodes(nodes);
        const firstSupported = nodes.find((n) => !n.unsupportedReason);
        if (firstSupported) {
          setVlessActive(firstSupported.id, true);
          applyVlessToNative(true, firstSupported);
        }
        setNotice({
          ok: true,
          text: `${fromPush ? "扫码推送成功！" : "导入成功！"}新增 ${nodes.length} 个 VLESS 节点`,
        });
      }
    } catch (err: any) {
      setNotice({ ok: false, text: err?.message || "导入失败" });
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const off = onQrPushReceived((payload) => {
      void handleImportedPayload(payload, true);
    });
    return () => {
      off();
      stopQrPushServer();
    };
  }, [handleImportedPayload]);

  const toggleProxy = () => {
    if (!p.vlessEnabled) {
      const target = activeNode && !activeNode.unsupportedReason
        ? activeNode
        : p.vlessNodes.find((n) => !n.unsupportedReason);
      if (!target) {
        setNotice({ ok: false, text: "请先扫码推送或导入至少一个可用的 TCP/WS VLESS 节点" });
        return;
      }
      setVlessActive(target.id, true);
      applyVlessToNative(true, target);
      setNotice({ ok: true, text: `应用内 VLESS 代理已开启：${target.name}` });
    } else {
      setPrefs({ vlessEnabled: false });
      applyVlessToNative(false);
      setNotice({ ok: true, text: "已关闭应用内代理，恢复直连" });
    }
  };

  const selectNode = (node: VlessNode) => {
    if (node.unsupportedReason) {
      setNotice({ ok: false, text: node.unsupportedReason });
      return;
    }
    setVlessActive(node.id, true);
    applyVlessToNative(true, node);
    setNotice({ ok: true, text: `已切换并启用节点：${node.name}` });
  };

  const runTest = async (node: VlessNode) => {
    setTestingId(node.id);
    const res = await testVlessNode(node);
    setTestingId("");
    if (res.ok && res.latencyMs) {
      updateVlessLatency(node.id, res.latencyMs);
      setNotice({ ok: true, text: `${node.name} 延迟 ${res.latencyMs} ms` });
    } else {
      updateVlessLatency(node.id, undefined);
      setNotice({ ok: false, text: `${node.name} 测速失败：${res.error || "超时"}` });
    }
  };

  return (
    <div
      role="dialog"
      aria-label="VLESS 轻量代理"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6 backdrop-blur-md"
    >
      <div className="flex h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl bg-[#12141c] ring-1 ring-white/15">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-7 py-5">
          <div className="flex items-center gap-4">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-cyan-500/20 text-cyan-300">
              <Shield className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-3">
                <h2 className="text-xl font-extrabold">应用内 VLESS 轻量代理</h2>
                <span
                  className={`rounded-full px-3 py-0.5 text-xs font-semibold ${
                    p.vlessEnabled && activeNode
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-white/10 text-white/60"
                  }`}
                >
                  {p.vlessEnabled && activeNode ? `已开启 · ${activeNode.name}` : "未开启（直连）"}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-white/50">
                纯内存零 VPN 权限内核 · 支持 TCP / WebSocket + TLS · 手机扫码直推订阅链接
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              data-tv-proxy-focus=""
              onClick={toggleProxy}
              className={`flex items-center gap-2 rounded-2xl px-5 py-2.5 text-sm font-bold ${
                p.vlessEnabled ? "bg-emerald-500 text-black" : "bg-white/15 text-white"
              }`}
            >
              <Power className="h-4 w-4" />
              {p.vlessEnabled ? "关闭代理" : "开启代理"}
            </button>
            <button
              onClick={onClose}
              className="flex items-center gap-2 rounded-2xl bg-white/10 px-4 py-2.5 text-sm font-medium"
            >
              <X className="h-4 w-4" /> 返回
            </button>
          </div>
        </div>

        {notice && (
          <div
            className={`shrink-0 px-7 py-2.5 text-sm font-medium ${
              notice.ok ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"
            }`}
          >
            {notice.text}
          </div>
        )}

        {/* Content */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-6 overflow-y-auto p-7 lg:grid-cols-12">
          {/* Left: QR Push + Subscription Input */}
          <div className="space-y-5 lg:col-span-5">
            <div className="rounded-3xl bg-white/[0.05] p-5 ring-1 ring-white/10">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2 text-base font-bold">
                  <QrCode className="h-5 w-5 text-cyan-300" /> 手机扫码推送订阅链接
                </div>
                <button
                  onClick={() => setPushInfo(startQrPushServer())}
                  className="flex items-center gap-1 rounded-xl bg-white/10 px-3 py-1.5 text-xs text-white/80"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> 刷新码
                </button>
              </div>

              {pushInfo.ok && pushInfo.url ? (
                <div className="flex flex-col items-center gap-3 text-center">
                  <QrSvg value={pushInfo.url} />
                  <div className="w-full rounded-xl bg-black/40 px-3 py-2 font-mono text-xs text-cyan-300 break-all">
                    {pushInfo.url}
                  </div>
                  <p className="text-xs leading-relaxed text-white/55">
                    手机与电视连接同一 Wi-Fi，用手机相机或浏览器扫描二维码，粘贴订阅链接或 <code className="text-white/80">vless://</code> 即可推送到电视。
                  </p>
                </div>
              ) : (
                <div className="space-y-3 rounded-2xl bg-black/30 p-4 text-xs leading-relaxed text-white/70">
                  <p>{pushInfo.error || "局域网推送服务未启动"}</p>
                </div>
              )}
            </div>

            <div className="space-y-3 rounded-3xl bg-white/[0.05] p-5 ring-1 ring-white/10">
              <div className="flex items-center gap-2 text-base font-bold">
                <Link2 className="h-5 w-5 text-rose-400" /> 订阅链接 / 手动导入
              </div>
              <input
                aria-label="订阅链接或 vless 节点"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="https://... 订阅链接 或 vless://..."
                className="w-full rounded-2xl bg-black/45 px-4 py-3 text-sm text-white placeholder-white/35 ring-1 ring-white/15 outline-none"
              />
              <div className="flex flex-wrap gap-2.5">
                <button
                  disabled={busy || !input.trim()}
                  onClick={() => void handleImportedPayload(input)}
                  className="flex-1 rounded-2xl bg-rose-500 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-45"
                >
                  {busy ? "处理中..." : "拉取 / 导入"}
                </button>
                {p.vlessSubUrl && (
                  <button
                    disabled={busy}
                    onClick={() => void handleImportedPayload(p.vlessSubUrl)}
                    className="flex items-center gap-1.5 rounded-2xl bg-white/15 px-4 py-2.5 text-sm font-medium disabled:opacity-45"
                  >
                    <RefreshCw className="h-4 w-4" /> 更新订阅
                  </button>
                )}
                {p.vlessNodes.length > 0 && (
                  <button
                    onClick={() => {
                      clearVlessData();
                      applyVlessToNative(false);
                      setInput("");
                      setNotice({ ok: true, text: "已清空全部 VLESS 节点与订阅" });
                    }}
                    className="flex items-center gap-1.5 rounded-2xl bg-white/10 px-4 py-2.5 text-sm text-white/75"
                  >
                    <Trash2 className="h-4 w-4" /> 清空
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Right: Node List */}
          <div className="flex flex-col rounded-3xl bg-white/[0.04] p-5 ring-1 ring-white/10 lg:col-span-7">
            <div className="mb-4 flex items-center justify-between">
              <div className="text-base font-bold">
                节点列表 <span className="text-sm font-normal text-white/50">({p.vlessNodes.length})</span>
              </div>
              <div className="text-xs text-white/45">
                已支持 TCP / WS + TLS；Reality/gRPC 节点暂标记不可用
              </div>
            </div>

            {p.vlessNodes.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center rounded-2xl bg-black/25 p-8 text-center text-sm text-white/50">
                <QrCode className="mb-3 h-10 w-10 text-white/25" />
                暂无节点，请使用左侧二维码手机推送或粘贴订阅链接
              </div>
            ) : (
              <div className="space-y-3 overflow-y-auto pr-1">
                {p.vlessNodes.map((n) => {
                  const isActive = n.id === p.vlessActiveId && p.vlessEnabled;
                  const protoTag = `${n.network.toUpperCase()}${n.security !== "none" ? "+" + n.security.toUpperCase() : ""}`;
                  return (
                    <div
                      key={n.id}
                      className={`flex items-center justify-between gap-4 rounded-2xl p-4 ring-1 ${
                        isActive ? "bg-cyan-500/15 ring-cyan-400/50" : "bg-white/[0.05] ring-white/10"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-base font-bold">{n.name}</span>
                          <span className="shrink-0 rounded-md bg-white/10 px-2 py-0.5 text-[11px] font-mono text-white/75">
                            {protoTag}
                          </span>
                          {n.latencyMs !== undefined && (
                            <span className="shrink-0 rounded-md bg-emerald-500/20 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                              {n.latencyMs} ms
                            </span>
                          )}
                        </div>
                        <div className="mt-1 truncate text-xs text-white/50">
                          {n.host}:{n.port}
                          {n.unsupportedReason && (
                            <span className="ml-2 text-amber-300">· {n.unsupportedReason}</span>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          disabled={testingId === n.id || Boolean(n.unsupportedReason)}
                          onClick={() => void runTest(n)}
                          className="flex items-center gap-1 rounded-xl bg-white/10 px-3 py-2 text-xs font-medium disabled:opacity-40"
                        >
                          <Activity className="h-3.5 w-3.5" />
                          {testingId === n.id ? "测速中" : "测速"}
                        </button>
                        <button
                          disabled={Boolean(n.unsupportedReason)}
                          onClick={() => selectNode(n)}
                          className={`flex items-center gap-1 rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-40 ${
                            isActive ? "bg-emerald-500 text-black" : "bg-white text-black"
                          }`}
                        >
                          {isActive && <CheckCircle2 className="h-3.5 w-3.5" />}
                          {isActive ? "使用中" : "启用"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
