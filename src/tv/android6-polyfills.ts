/**
 * Runtime polyfills for Android 6.0 (API 23 / Xiaomi TV MIUI TV WebView, Chromium 44–66).
 * Safe no-ops on modern browsers and newer Android versions.
 */
(function installAndroid6Polyfills() {
  if (typeof window === "undefined") return;

  const g = window as any;
  if (typeof g.globalThis === "undefined") {
    g.globalThis = window;
  }

  // Flag ancient WebViews missing CSS Grid / Gap / aspect-ratio so fallback layout rules always apply
  try {
    const docEl = document.documentElement;
    const cssApi = typeof CSS !== "undefined" && typeof CSS.supports === "function";
    const supportsModernLayout =
      cssApi &&
      CSS.supports("display", "grid") &&
      CSS.supports("aspect-ratio", "1 / 1") &&
      CSS.supports("gap", "1px");
    if (!supportsModernLayout && docEl && docEl.classList) {
      docEl.classList.add("tv-legacy");
    }
  } catch {
    try {
      document.documentElement.classList.add("tv-legacy");
    } catch {
      /* ignore */
    }
  }

  // Chrome 45+ Object.assign
  if (typeof Object.assign !== "function") {
    Object.assign = function (target: any) {
      if (target == null) throw new TypeError("Cannot convert undefined or null to object");
      const to = Object(target);
      for (let i = 1; i < arguments.length; i++) {
        const nextSource = arguments[i];
        if (nextSource != null) {
          for (const nextKey in nextSource) {
            if (Object.prototype.hasOwnProperty.call(nextSource, nextKey)) {
              to[nextKey] = nextSource[nextKey];
            }
          }
        }
      }
      return to;
    };
  }

  // Chrome 45+ Array.from
  if (typeof Array.from !== "function") {
    Array.from = function (arrayLike: any, mapFn?: (v: any, k: number) => any, thisArg?: any) {
      const out: any[] = [];
      if (arrayLike == null) return out;
      if (typeof Symbol !== "undefined" && arrayLike[Symbol.iterator]) {
        let idx = 0;
        for (const item of arrayLike) {
          out.push(mapFn ? mapFn.call(thisArg, item, idx++) : item);
        }
        return out;
      }
      const len = arrayLike.length >>> 0;
      for (let i = 0; i < len; i++) {
        out.push(mapFn ? mapFn.call(thisArg, arrayLike[i], i) : arrayLike[i]);
      }
      return out;
    };
  }

  // Chrome 45+ Array.prototype.fill / find / findIndex
  if (!Array.prototype.fill) {
    Array.prototype.fill = function (value: any, start?: number, end?: number) {
      const o = Object(this);
      const len = o.length >>> 0;
      const relStart = (start ?? 0) >> 0;
      let k = relStart < 0 ? Math.max(len + relStart, 0) : Math.min(relStart, len);
      const relEnd = end === undefined ? len : end >> 0;
      const finalEnd = relEnd < 0 ? Math.max(len + relEnd, 0) : Math.min(relEnd, len);
      while (k < finalEnd) {
        o[k] = value;
        k++;
      }
      return o;
    };
  }

  if (!Array.prototype.find) {
    Array.prototype.find = function (predicate: any, thisArg?: any) {
      const o = Object(this);
      const len = o.length >>> 0;
      for (let i = 0; i < len; i++) {
        const val = o[i];
        if (predicate.call(thisArg, val, i, o)) return val;
      }
      return undefined;
    };
  }

  if (!Array.prototype.findIndex) {
    Array.prototype.findIndex = function (predicate: any, thisArg?: any) {
      const o = Object(this);
      const len = o.length >>> 0;
      for (let i = 0; i < len; i++) {
        if (predicate.call(thisArg, o[i], i, o)) return i;
      }
      return -1;
    };
  }

  // Chrome 57+ String.prototype.padStart / padEnd (used by tiktokSign, formatClock, formatWebDuration)
  if (!String.prototype.padStart) {
    String.prototype.padStart = function (targetLength: number, padString?: string) {
      const str = String(this);
      const len = targetLength >> 0;
      if (str.length >= len) return str;
      const pad = padString !== undefined ? String(padString) : " ";
      if (!pad) return str;
      const need = len - str.length;
      let prefix = "";
      while (prefix.length < need) prefix += pad;
      return prefix.slice(0, need) + str;
    };
  }

  if (!String.prototype.padEnd) {
    String.prototype.padEnd = function (targetLength: number, padString?: string) {
      const str = String(this);
      const len = targetLength >> 0;
      if (str.length >= len) return str;
      const pad = padString !== undefined ? String(padString) : " ";
      if (!pad) return str;
      const need = len - str.length;
      let suffix = "";
      while (suffix.length < need) suffix += pad;
      return str + suffix.slice(0, need);
    };
  }

  if (!(String.prototype as any).trimStart) {
    (String.prototype as any).trimStart = function () {
      return String(this).replace(/^\s+/, "");
    };
  }
  if (!(String.prototype as any).trimEnd) {
    (String.prototype as any).trimEnd = function () {
      return String(this).replace(/\s+$/, "");
    };
  }

  if (typeof g.queueMicrotask !== "function") {
    g.queueMicrotask = function (cb: () => void) {
      Promise.resolve().then(cb);
    };
  }

  if (typeof Promise !== "undefined" && typeof Promise.prototype.finally !== "function") {
    Promise.prototype.finally = function (onFinally?: (() => void) | null) {
      const P = (this as any).constructor || Promise;
      if (typeof onFinally !== "function") return this;
      return this.then(
        (val) => P.resolve(onFinally()).then(() => val),
        (err) => P.resolve(onFinally()).then(() => { throw err; })
      );
    };
  }

  if (typeof Promise !== "undefined" && typeof (Promise as any).allSettled !== "function") {
    (Promise as any).allSettled = function (promises: Iterable<any>) {
      const list = Array.from(promises || []);
      return Promise.all(
        list.map((item) =>
          Promise.resolve(item).then(
            (value) => ({ status: "fulfilled", value }),
            (reason) => ({ status: "rejected", reason })
          )
        )
      );
    };
  }

  if (typeof Object.entries !== "function") {
    Object.entries = function (obj: any) {
      const keys = Object.keys(obj);
      const out = new Array(keys.length);
      for (let i = 0; i < keys.length; i++) out[i] = [keys[i], obj[keys[i]]];
      return out;
    };
  }

  if (typeof Object.values !== "function") {
    Object.values = function (obj: any) {
      const keys = Object.keys(obj);
      const out = new Array(keys.length);
      for (let i = 0; i < keys.length; i++) out[i] = obj[keys[i]];
      return out;
    };
  }

  if (typeof Object.fromEntries !== "function") {
    Object.fromEntries = function (entries: Iterable<[PropertyKey, any]>) {
      const out: Record<string, any> = {};
      for (const pair of entries as any) {
        if (pair) out[String(pair[0])] = pair[1];
      }
      return out;
    };
  }

  if (typeof (Object as any).hasOwn !== "function") {
    (Object as any).hasOwn = function (obj: any, key: PropertyKey) {
      return Object.prototype.hasOwnProperty.call(obj, key);
    };
  }

  if (!(Array.prototype as any).at) {
    (Array.prototype as any).at = function (n: number) {
      const idx = n >= 0 ? n : this.length + n;
      return idx >= 0 && idx < this.length ? this[idx] : undefined;
    };
  }

  if (!Array.prototype.includes) {
    Array.prototype.includes = function (search: any, fromIndex = 0) {
      const len = this.length >>> 0;
      if (len === 0) return false;
      let k = Math.max(fromIndex >= 0 ? fromIndex : len + fromIndex, 0);
      while (k < len) {
        if (this[k] === search || (Number.isNaN(this[k]) && Number.isNaN(search))) return true;
        k++;
      }
      return false;
    };
  }

  if (!(Array.prototype as any).flat) {
    (Array.prototype as any).flat = function (depth = 1) {
      const out: any[] = [];
      const flatten = (arr: any[], d: number) => {
        for (let i = 0; i < arr.length; i++) {
          if (Array.isArray(arr[i]) && d > 0) flatten(arr[i], d - 1);
          else out.push(arr[i]);
        }
      };
      flatten(this, depth);
      return out;
    };
  }

  if (!(Array.prototype as any).flatMap) {
    (Array.prototype as any).flatMap = function (cb: (val: any, idx: number, arr: any[]) => any, thisArg?: any) {
      const out: any[] = [];
      for (let i = 0; i < this.length; i++) {
        if (!(i in this)) continue;
        const mapped = cb.call(thisArg, this[i], i, this);
        if (Array.isArray(mapped)) {
          for (let j = 0; j < mapped.length; j++) out.push(mapped[j]);
        } else {
          out.push(mapped);
        }
      }
      return out;
    };
  }

  if (!(String.prototype as any).matchAll) {
    (String.prototype as any).matchAll = function (rx: RegExp | string) {
      const src = String(this);
      const flags = rx instanceof RegExp ? (rx.flags.indexOf("g") >= 0 ? rx.flags : rx.flags + "g") : "g";
      const re = new RegExp(rx instanceof RegExp ? rx.source : String(rx), flags);
      if (rx instanceof RegExp) re.lastIndex = rx.lastIndex;
      const matches: RegExpExecArray[] = [];
      let m: RegExpExecArray | null;
      while ((m = re.exec(src)) !== null) {
        matches.push(m);
        if (m[0] === "") re.lastIndex++;
      }
      return matches[Symbol.iterator]();
    };
  }

  if (typeof g.URLSearchParams === "undefined") {
    g.URLSearchParams = class SimpleURLSearchParams {
      private pairs: Array<[string, string]> = [];
      constructor(init?: string | Record<string, string> | Array<[string, string]>) {
        if (!init) return;
        if (typeof init === "string") {
          const qs = init.charAt(0) === "?" ? init.slice(1) : init;
          if (!qs) return;
          for (const part of qs.split("&")) {
            if (!part) continue;
            const eq = part.indexOf("=");
            const k = eq >= 0 ? part.slice(0, eq) : part;
            const v = eq >= 0 ? part.slice(eq + 1) : "";
            this.pairs.push([decodeURIComponent(k.replace(/\+/g, " ")), decodeURIComponent(v.replace(/\+/g, " "))]);
          }
        } else if (Array.isArray(init)) {
          for (const [k, v] of init) this.pairs.push([String(k), String(v)]);
        } else if (typeof init === "object") {
          for (const k of Object.keys(init)) this.pairs.push([k, String(init[k])]);
        }
      }
      append(k: string, v: string) { this.pairs.push([String(k), String(v)]); }
      set(k: string, v: string) {
        const key = String(k);
        this.pairs = this.pairs.filter(([p]) => p !== key);
        this.pairs.push([key, String(v)]);
      }
      has(k: string) { return this.pairs.some(([p]) => p === String(k)); }
      get(k: string) {
        const hit = this.pairs.find(([p]) => p === String(k));
        return hit ? hit[1] : null;
      }
      delete(k: string) { this.pairs = this.pairs.filter(([p]) => p !== String(k)); }
      toString() {
        return this.pairs
          .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
          .join("&");
      }
    };
  }

  if (typeof g.ResizeObserver === "undefined") {
    g.ResizeObserver = class SimpleResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }

  if (!(String.prototype as any).replaceAll) {
    (String.prototype as any).replaceAll = function (search: string | RegExp, replacement: string) {
      if (search instanceof RegExp) {
        return this.replace(search.global ? search : new RegExp(search.source, search.flags + "g"), replacement);
      }
      return this.split(search).join(replacement);
    };
  }

  if (typeof NodeList !== "undefined" && !NodeList.prototype.forEach) {
    (NodeList.prototype as any).forEach = Array.prototype.forEach;
  }

  if (typeof g.AbortController === "undefined") {
    class SimpleAbortSignal {
      aborted = false;
      reason: any = undefined;
      private listeners: Array<() => void> = [];
      addEventListener(type: string, fn: () => void) {
        if (type === "abort") this.listeners.push(fn);
      }
      removeEventListener(type: string, fn: () => void) {
        if (type === "abort") this.listeners = this.listeners.filter((f) => f !== fn);
      }
      _dispatchAbort() {
        if (this.aborted) return;
        this.aborted = true;
        for (const fn of [...this.listeners]) {
          try { fn(); } catch { /* ignore */ }
        }
      }
    }
    g.AbortSignal = SimpleAbortSignal;
    g.AbortController = class SimpleAbortController {
      signal = new SimpleAbortSignal();
      abort(reason?: any) {
        this.signal.reason = reason;
        this.signal._dispatchAbort();
      }
    };
  }
})();
