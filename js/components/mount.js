/**
 * Component Mount Registry, one contract for every bespoke component.
 *
 * Components register once by name. Hosts are found by
 * [data-component~="name"] (or a custom selector) and mounted on
 * DOMContentLoaded and again after every router swap (page:ready).
 * A host is never mounted twice, and hosts the router removed are
 * unmounted so observers and listeners never leak.
 *
 * Global chrome (palette, dock, edge band) registers with global: true:
 * it mounts once per document and gets refresh() on every page:ready.
 *
 * Usage:
 *   window.Mount.register('role-ledger', {
 *     mount: function (el) { ...; return state; },
 *     unmount: function (el, state) { ... }
 *   });
 *
 * @file js/components/mount.js
 */
(function () {
    'use strict';

    const w = window;
    const d = document;
    if (w.Mount) return;

    const registry = {};
    const lazy = {};
    const pending = {};
    let live = [];
    const mounted = new WeakMap();

    const isReady = () => d.readyState[0] !== 'l';
    const isLocal = (s) => typeof s === 'string' && /^\/[^/]/.test(s);
    const selectorFor = (name, def) => def?.selector || `[data-component~="${name}"]`;
    const qsa = (root, sel) => {
        try { return (root || d).querySelectorAll(sel); } catch { return []; }
    };

    const safe = (fn, a, b) => {
        if (typeof fn !== 'function') return;
        try { return fn(a, b); } catch (e) { w.console?.error?.('[mount]', e); }
    };

    const loadScript = (src, name) => {
        if (!isLocal(src)) return null;
        if (qsa(d, `script[src="${src}"]`).length) return null;
        return pending[src] || (pending[src] = new Promise((res, rej) => {
            const s = d.createElement('script');
            s.src = src;
            s.async = false;
            s.onload = () => {
                delete pending[src];
                if (name && !registry[name]) s.remove();
                res(src);
            };
            s.onerror = () => {
                delete pending[src];
                s.remove();
                rej();
            };
            (d.head || d.documentElement).appendChild(s);
        })).catch(() => {});
    };

    const sweep = () => {
        live = live.filter((rec) => {
            if (rec.e.isConnected) return true;
            const def = registry[rec.n];
            if (def) safe(def.unmount, rec.e, rec.s);
            const flags = mounted.get(rec.e);
            if (flags) delete flags[rec.n];
            return false;
        });
        for (const name in lazy) {
            const entry = lazy[name];
            for (const el of entry.s) {
                if (!el.isConnected) {
                    entry.o?.unobserve(el);
                    entry.s.delete(el);
                }
            }
        }
    };

    const observeLazy = (name, root) => {
        const entry = lazy[name];
        if (!entry || registry[name]) return;
        const hosts = qsa(root, entry.q);
        if (!hosts.length) return;
        if (!w.IntersectionObserver) {
            loadScript(entry.u, name);
            return;
        }
        entry.o ||= new w.IntersectionObserver((entries) => {
            if (entries.some((e) => e.isIntersecting && entry.s.has(e.target) && e.target.isConnected)) {
                loadScript(entry.u, name);
            }
        }, { rootMargin: entry.m });
        for (const el of hosts) {
            if (!entry.s.has(el)) {
                entry.s.add(el);
                entry.o.observe(el);
            }
        }
    };

    const mountOne = (name, root) => {
        const def = registry[name];
        if (!def) return;
        if (def.global) {
            if (!def._m) {
                def._m = true;
                safe(def.mount, d);
            } else if (root === d) {
                safe(def.refresh, d);
            }
            return;
        }
        for (const el of qsa(root, selectorFor(name, def))) {
            let flags = mounted.get(el);
            if (flags?.[name]) continue;
            if (!flags) mounted.set(el, (flags = {}));
            flags[name] = true;
            live.push({ e: el, n: name, s: safe(def.mount, el) });
        }
    };

    const scan = (root) => {
        sweep();
        const target = root || d;
        for (const name in registry) mountOne(name, target);
        for (const name in lazy) observeLazy(name, target);
    };

    const register = (name, def) => {
        if (!name || !def || registry[name]) return;
        const entry = lazy[name];
        if (entry) {
            entry.o?.disconnect();
            entry.s.clear();
            delete lazy[name];
        }
        registry[name] = def;
        if (isReady()) mountOne(name, d);
    };

    const registerLazy = (name, src, opts) => {
        if (!name || !isLocal(src) || registry[name] || lazy[name]) return;
        lazy[name] = {
            u: src,
            q: selectorFor(name, opts),
            m: opts?.rootMargin || '300px 0px',
            o: null,
            s: new Set()
        };
        if (isReady()) observeLazy(name, d);
    };

    if (!isReady()) d.addEventListener('DOMContentLoaded', () => scan(d));
    w.addEventListener('page:ready', () => scan(d));

    window.Mount = { register, registerLazy, scan };
    registerLazy('footer-landscape', '/js/components/footer-landscape.js');
})();
