/**
 * Site API client, the one place the static site talks to the API
 * service (services/api). Page views, uptime, bookings and "now playing"
 * all go through here.
 *
 * API_BASE stays empty until the service is deployed. While it is empty
 * every call resolves to null, so the site shows no counter, no status
 * and a plain email fallback, never fake numbers. When you deploy:
 *   1. set API_BASE below (e.g. 'https://api.jayptl.me'),
 *   2. add the same origin to connect-src in scripts/security-headers.js
 *      (tests/security-headers.test.mjs checks they match).
 *
 * @file js/components/site-api.js
 */
(function () {
    'use strict';

    if (window.SiteApi) return;

    var API_BASE = 'https://api.jayptl.me';
    var TIMEOUT_MS = 8000;

    function fail(reason, status, error, data) {
        return {
            ok: false,
            status: status,
            reason: reason,
            error: error,
            data: data
        };
    }

    function requestResult(method, path, body) {
        if (!API_BASE) {
            return Promise.resolve(fail('disabled', null, 'API is disabled', null));
        }
        var controller = null;
        var timedOut = false;
        try { controller = new AbortController(); } catch { controller = null; }
        var timer = controller ? setTimeout(function () {
            timedOut = true;
            controller.abort();
        }, TIMEOUT_MS) : null;
        var opts = {
            method: method,
            mode: 'cors',
            credentials: 'omit',
            headers: { Accept: 'application/json' }
        };
        if (body !== undefined) {
            opts.headers['Content-Type'] = 'application/json';
            opts.body = JSON.stringify(body);
        }
        if (controller) opts.signal = controller.signal;
        var req;
        try {
            req = fetch(API_BASE + path, opts);
        } catch (err) {
            if (timer) clearTimeout(timer);
            return Promise.resolve(
                timedOut
                    ? fail('timeout', null, 'Request timed out', null)
                    : fail('offline', null, (err && err.message) || 'Network error', null)
            );
        }
        return Promise.resolve(req).then(function (res) {
            if (timer) clearTimeout(timer);
            if (!res.ok) {
                return Promise.resolve().then(function () {
                    return res.json();
                }).catch(function () {
                    return {};
                }).then(function (parsed) {
                    var data = parsed && typeof parsed === 'object' ? parsed : {};
                    var message = (data && data.error) || ('HTTP ' + res.status);
                    return fail('http_error', res.status, message, data);
                });
            }
            return Promise.resolve().then(function () {
                return res.json();
            }).then(function (data) {
                return {
                    ok: true,
                    status: res.status,
                    reason: null,
                    error: null,
                    data: data
                };
            }, function (err) {
                return fail('parse_error', res.status, (err && err.message) || 'Invalid JSON response', null);
            });
        }, function (err) {
            if (timer) clearTimeout(timer);
            if (timedOut) {
                return fail('timeout', null, 'Request timed out', null);
            }
            return fail('offline', null, (err && err.message) || 'Network error', null);
        });
    }

    function getResult(path) {
        return requestResult('GET', path);
    }

    function postResult(path, body) {
        return requestResult('POST', path, body);
    }

    window.SiteApi = {
        base: API_BASE,
        enabled: function () { return Boolean(API_BASE); },
        getResult: getResult,
        postResult: postResult,
        get: function (path) {
            return getResult(path).then(function (result) {
                return result.ok ? result.data : null;
            });
        },
        post: function (path, body) {
            return postResult(path, body).then(function (result) {
                if (result.ok) return result.data;
                if (result.reason === 'disabled') return null;
                var err = new Error(result.error || 'Request failed');
                err.status = result.status;
                err.data = result.data;
                err.reason = result.reason;
                throw err;
            });
        }
    };
})();
