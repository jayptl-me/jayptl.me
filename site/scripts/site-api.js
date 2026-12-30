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
    // A booking or cancel really happens on a calendar: giving up early would
    // call it failed while it goes through. The API's own limits end sooner.
    var POST_TIMEOUT_MS = 45000;

    function fail(reason, status, error, data) {
        return {
            ok: false,
            status: status,
            reason: reason,
            error: error,
            data: data
        };
    }

    // The deadline includes body parsing, not only the response headers. Even if an older
    // browser cannot abort a fetch, callers receive a bounded result rather than hanging.
    function requestResult(method, path, body) {
        if (!API_BASE) return Promise.resolve(fail('disabled', null, 'API is disabled', null));
        var controller = null;
        try { controller = new AbortController(); } catch { controller = null; }
        var opts = {
            method: method,
            mode: 'cors',
            credentials: 'omit',
            headers: { Accept: 'application/json' }
        };
        try {
            if (body !== undefined) {
                opts.headers['Content-Type'] = 'application/json';
                opts.body = JSON.stringify(body);
            }
        } catch (err) {
            return Promise.resolve(fail('request_error', null, (err && err.message) || 'Invalid request', null));
        }
        if (controller) opts.signal = controller.signal;
        var timer = null;
        var timedOut = false;
        var deadline = new Promise(function (resolve) {
            timer = setTimeout(function () {
                timedOut = true;
                if (controller) controller.abort();
                resolve(fail('timeout', null, 'Request timed out', null));
            }, method === 'POST' ? POST_TIMEOUT_MS : TIMEOUT_MS);
        });
        var request = Promise.resolve().then(function () {
            return fetch(API_BASE + path, opts);
        }).then(function (res) {
            return Promise.resolve().then(function () { return res.json(); }).then(function (data) {
                if (!res.ok) return fail('http_error', res.status, (data && data.error) || ('HTTP ' + res.status), data);
                return { ok: true, status: res.status, reason: null, error: null, data: data };
            }, function (err) {
                if (timedOut) return fail('timeout', null, 'Request timed out', null);
                if (!res.ok) return fail('http_error', res.status, 'HTTP ' + res.status, {});
                return fail('parse_error', res.status, (err && err.message) || 'Invalid JSON response', null);
            });
        }, function (err) {
            return timedOut ? fail('timeout', null, 'Request timed out', null)
                : fail('offline', null, (err && err.message) || 'Network error', null);
        });
        return Promise.race([request, deadline]).finally(function () {
            if (timer !== null) clearTimeout(timer);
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
                return result.ok ? result.data : (result.reason === "parse_error" ? {} : null);
            });
        },
        post: function (path, body) {
            return postResult(path, body).then(function (result) {
                if (result.ok) return result.data;
                // Preserve pre-existing wrappers for successful HTTP with malformed JSON. New callers can
                // use postResult to distinguish an ambiguous successful HTTP response from an offline request.
                if (result.reason === 'parse_error') return {};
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
