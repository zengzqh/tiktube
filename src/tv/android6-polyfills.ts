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
