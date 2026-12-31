/**
 * Slot Picker, the /book page: pick a day, pick a 15 minute slot, leave
 * a name and email, get a confirmation with a cancel link.
 *
 * Talks to the API through window.SiteApi:
 *   GET  /v1/slots?from=YYYY-MM-DD&to=YYYY-MM-DD -> { slots: [ISO start, ...], slotMinutes }
 *   POST /v1/book   { name, email, note, slot, company, elapsed } -> { start, end, cancelToken }
 *   POST /v1/cancel { token } -> { ok }
 * While the API is off, the host's email fallback stays visible and the
 * picker never appears.
 *
 * Days and times are native radio groups (arrow keys, screen readers).
 * Times show in the visitor's zone with IST alongside. The cancel link
 * carries its token in the URL fragment (#cancel=...), so it is never
 * sent to any server log.
 *
 * Brief (docs/motion-zen.md section 6a): no motion of its own beyond the
 * shared 180ms snap state changes; native scroll.
 *
 * @file js/components/slot-picker.js
 */
(function () {
    'use strict';

    var DAYS = 14;
    var WAKE_MS = 80000;
    var IST = 'Asia/Kolkata';
    // Only in-flight requests are retained, in this document, never storage.
    var pendingCancels = new Map();

    function localZone() {
        try {
            return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
        } catch {
            return 'UTC';
        }
    }

    function fmt(date, opts, zone) {
        try {
            return new Intl.DateTimeFormat('en-US', Object.assign({ timeZone: zone }, opts)).format(date);
        } catch {
            return date.toISOString();
        }
    }

    function dayKey(date, zone) {
        return fmt(date, { year: 'numeric', month: '2-digit', day: '2-digit' }, zone);
    }

    function isoDate(d) {
        return d.toISOString().slice(0, 10);
    }

    function el(tag, cls, text) {
        var n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text != null) n.textContent = text;
        return n;
    }

    function cancelTokenFromHash() {
        var match = /(?:^|&)cancel=([^&]+)/.exec((window.location.hash || '').slice(1));
        if (!match) return null;
        try {
            return decodeURIComponent(match[1]);
        } catch {
            return null;
        }
    }

    function mount(host) {
        if (!window.SiteApi || !window.SiteApi.enabled()) return null;
        var zone = localZone();
        var sameZone = zone === IST;
        var off = host.querySelector('.book-off');
        var on = host.querySelector('.book-on');

        // The page lead promises what the visitor can do now: email while
        // live booking is off, picking a slot once open times load.
        function leads(live) {
            document.querySelectorAll('.book-lead-off').forEach(function (n) { n.hidden = live; });
            document.querySelectorAll('.book-lead-on').forEach(function (n) { n.hidden = !live; });
        }
        var daysEl = host.querySelector('.slot-days');
        var timesEl = host.querySelector('.slot-times');
        var tzEl = host.querySelector('.slot-tz');
        var form = host.querySelector('.book-form');
        var picked = host.querySelector('.book-picked');
        var status = host.querySelector('.book-status');
        var done = host.querySelector('.book-done');
        var cancelView = host.querySelector('.book-cancel');
        var renderedAt = Date.now();
        var byDay = {};
        var chosen = null;
        var active = true;
        var context = null;
        var savedBookView = null;
        var bookedToken = null;
        var loadSerial = 0;

        function isCurrent(view) {
            return active && host.isConnected && context === view &&
                view.hash === (window.location.hash || '') &&
                view.path === window.location.pathname + window.location.search;
        }
        /** Status line: words always, plus the Ink Status mark when a state is given. */
        function say(text, state) {
            if (!status) return;
            status.textContent = '';
            if (text) status.appendChild(document.createTextNode(text));
        }

        function showTimes(key) {
            timesEl.textContent = '';
            chosen = null;
            form.hidden = true;
            var list = byDay[key] || [];
            if (!list.length) {
                timesEl.appendChild(el('p', 'slot-empty', 'No open slots that day.'));
                return;
            }
            list.forEach(function (iso, i) {
                var d = new Date(iso);
                var id = 'slotTime' + i;
                var input = el('input');
                input.type = 'radio';
                input.name = 'slotTime';
                input.id = id;
                input.value = iso;
                var label = el('label', 'slot-pill');
                label.htmlFor = id;
                label.appendChild(el('span', 'slot-local', fmt(d, { hour: 'numeric', minute: '2-digit' }, zone)));
                if (!sameZone) label.appendChild(el('span', 'slot-ist', fmt(d, { hour: 'numeric', minute: '2-digit' }, IST) + ' IST'));
                input.addEventListener('change', function () {
                    chosen = iso;
                    picked.textContent = fmt(d, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }, zone) +
                        (sameZone ? ' IST' : ' your time (' + fmt(d, { hour: 'numeric', minute: '2-digit' }, IST) + ' IST)');
                    form.hidden = false;
                });
                timesEl.appendChild(input);
                timesEl.appendChild(label);
            });
        }

        function showDays(slots) {
            byDay = {};
            slots.forEach(function (iso) {
                var key = dayKey(new Date(iso), zone);
                (byDay[key] = byDay[key] || []).push(iso);
            });
            daysEl.textContent = '';
            var first = null;
            // Noon, one calendar day at a time: a day is not always 24 hours long.
            var today = new Date();
            for (var i = 0; i < DAYS; i++) {
                var d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i, 12);
                var key = dayKey(d, zone);
                var count = (byDay[key] || []).length;
                var id = 'slotDay' + i;
                var input = el('input');
                input.type = 'radio';
                input.name = 'slotDay';
                input.id = id;
                input.value = key;
                input.disabled = count === 0;
                var label = el('label', 'day-pill');
                label.htmlFor = id;
                label.appendChild(el('span', 'day-name', fmt(d, { weekday: 'short' }, zone)));
                label.appendChild(el('span', 'day-date', fmt(d, { day: 'numeric' }, zone)));
                label.appendChild(el('span', 'day-count', count ? count + ' open' : 'full'));
                (function (k) {
                    input.addEventListener('change', function () { showTimes(k); });
                })(key);
                daysEl.appendChild(input);
                daysEl.appendChild(label);
                if (count && !first) first = input;
            }
            if (first) {
                first.checked = true;
                showTimes(first.value);
            } else {
                timesEl.textContent = '';
                timesEl.appendChild(el('p', 'slot-empty', 'Nothing open in the next two weeks. Email hello@jayptl.me and I will make time.'));
            }
        }

        function load(opts) {
            var keepStatus = Boolean(opts && opts.preserveStatus);
            var view = context;
            var serial = ++loadSerial;
            var from = new Date();
            var to = new Date(from.getTime() + DAYS * 86400000);
            if (!keepStatus) say('Loading open times', 'loading');
            var path = '/v1/slots?from=' + isoDate(from) + '&to=' + isoDate(to);
            window.SiteApi.get(path).then(function got(data) {
                if (!isCurrent(view) || view.token || serial !== loadSerial) return;
                if (!data || !Array.isArray(data.slots)) {
                    // The free server sleeps between visits and needs up to a minute to wake.
                    if (Date.now() - from.getTime() < WAKE_MS) {
                        if (!keepStatus) say('Opening my calendar. This can take a minute', 'loading');
                        setTimeout(function () {
                            if (isCurrent(view) && !view.token && serial === loadSerial) window.SiteApi.get(path).then(got);
                        }, 4000);
                        return;
                    }
                    if (!keepStatus) say('My calendar does not open right now. Please write to me instead.');
                    return;
                }
                off.hidden = true;
                on.hidden = false;
                leads(true);
                if (!keepStatus) say('');
                showDays(data.slots);
            });
        }

        function onSubmit(e) {
            e.preventDefault();
            var view = context;
            if (!view || view.token || !isCurrent(view) || !chosen) return;
            var payload = {
                name: form.elements.name.value.trim(),
                email: form.elements.email.value.trim(),
                note: form.elements.note.value.trim(),
                company: form.elements.company.value,
                slot: chosen,
                elapsed: Date.now() - renderedAt
            };
            var emailInput = form.elements.email;
            if (!payload.name || !payload.email) {
                say('Add your name and email so the invite can reach you.');
                (payload.name ? emailInput : form.elements.name).focus();
                return;
            }
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(payload.email)) {
                emailInput.setAttribute('aria-invalid', 'true');
                say('That email does not look right. Check it and book again.');
                emailInput.focus();
                return;
            }
            emailInput.removeAttribute('aria-invalid');
            if (submitting) return;
            submitting = true;
            var btn = form.querySelector('button[type="submit"]');
            say('');
            // An answer without a time or a cancel link is no receipt: say so honestly and keep the form.
            var request = window.SiteApi.post('/v1/book', payload).then(function (res) {
                if (!res || !res.cancelToken || isNaN(Date.parse(res.start))) throw new Error('unclear answer');
                return res;
            });
            // The pill runs the ink loop, then the check or the cross.
            if (window.PillPress) window.PillPress.busy(btn, request, { loading: 'Booking your call' }).catch(function () {});
            request.then(function (res) {
                return new Promise(function (resolve) { setTimeout(function () { resolve(res); }, 700); });
            }).then(function (res) {
                submitting = false;
                if (!active || !host.isConnected) return;
                var showReceipt = context && !context.token && isCurrent(context);
                form.hidden = true;
                on.hidden = true;
                if (showReceipt) done.hidden = false;
                else if (savedBookView) {
                    // A real booking may finish while its visitor is looking at
                    // a cancel link. Preserve its receipt for Back, without
                    // replacing the active cancellation prompt.
                    savedBookView = { off: true, on: true, done: false, bookingLead: true, status: '' };
                }
                var start = new Date(res.start);
                done.querySelector('.book-when').textContent =
                    fmt(start, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }, zone) +
                    (sameZone ? ' IST' : ' your time');
                var link = done.querySelector('.book-cancel-link');
                bookedToken = res.cancelToken;
                link.href = '/book#cancel=' + encodeURIComponent(bookedToken);
                if (showReceipt) {
                    say('');
                    done.focus();
                }
                // A booked call is the site's main lead (sent only with analytics consent).
                try {
                    if (window.trackEvent) window.trackEvent('generate_lead', { method: 'booking' });
                } catch { /* noop */ }
                try {
                    if (window.SoundManager && window.SoundManager.playSuccessSound) window.SoundManager.playSuccessSound();
                } catch { /* noop */ }
            }, function (err) {
                submitting = false;
                if (!isCurrent(view)) return;
                // The API's own messages for input problems are written for
                // visitors; anything else falls back to a plain line.
                var status = err && err.status;
                var code = err && err.data && err.data.error;
                var serverMsg = err && err.data && typeof err.data.message === 'string' ? err.data.message : '';
                var msg = status === 409 ? 'Someone just took that slot. Pick another one.'
                    : code === 'too_many_upcoming' ? 'You already have two upcoming calls. Cancel one from its invite, or email hello@jayptl.me.'
                    : status === 429 ? 'Too many bookings from here today. Email hello@jayptl.me instead.'
                    : status === 400 && serverMsg ? serverMsg + '.'
                    // No answer, or the server broke off: the invite may still be out.
                    : !status || status >= 500 ? 'I could not confirm that. If an invite reaches your inbox, you are booked. If not, email hello@jayptl.me.'
                    : 'That did not go through. Try again, or email hello@jayptl.me.';
                if (code === 'email_invalid') emailInput.setAttribute('aria-invalid', 'true');
                say(msg);
                if (err && err.status === 409) load({ preserveStatus: true });
            });
        }

        var cancelBtn = cancelView ? cancelView.querySelector('button') : null;
        var template = cancelBtn && cancelBtn.cloneNode(true);
        var cancelMsg = cancelView && cancelView.querySelector('.book-cancel-msg');
        var initialCancelMsg = cancelMsg && cancelMsg.textContent;

        // A new hash gets a new confirmation button. The old button may be
        // armed or busy in PillPress; neither state authorizes a new token.
        function freshCancelButton(view) {
            if (!cancelBtn) return;
            var wasFocused = document.activeElement === cancelBtn;
            cancelBtn.removeEventListener('click', onCancel);
            var next = template.cloneNode(true);
            cancelBtn.replaceWith(next);
            cancelBtn = next;
            if (view) {
                cancelBtn.addEventListener('click', onCancel);
                var previous = pendingCancels.get(view.token);
                cancelBtn.disabled = Boolean(previous);
                if (previous) {
                    // A route remount or A→B→A can encounter an earlier
                    // request. Unlock this new confirmation when it settles,
                    // without interpreting the older request's result.
                    function unlock() {
                        if (isCurrent(view) && cancelBtn === next && !view.completed) next.disabled = false;
                    }
                    previous.then(unlock, unlock);
                }
                if (wasFocused && !cancelBtn.disabled) cancelBtn.focus();
            }
        }

        function onCancel() {
            var view = context;
            if (!view || !view.token || !isCurrent(view) || view.completed ||
                cancelTokenFromHash() !== view.token || pendingCancels.has(view.token)) return;
            var token = view.token;
            var button = cancelBtn;
            var request = Promise.resolve().then(function () {
                return window.SiteApi.post('/v1/cancel', { token: token });
            }).then(function (res) {
                // A successful HTTP response with malformed JSON is not a receipt.
                if (!res || res.ok !== true) throw new Error('No cancellation receipt');
                return res;
            });
            pendingCancels.set(token, request);
            button.disabled = true;
            if (window.PillPress) window.PillPress.busy(button, request, { loading: 'Cancelling your call' }).catch(function () {});
            function release() {
                if (pendingCancels.get(token) === request) pendingCancels.delete(token);
                // Restore the current button's ability to act, not the old result.
                if (context && isCurrent(context) && context.token === token && !context.completed) {
                    cancelBtn.disabled = false;
                }
            }
            request.then(function () {
                release();
                if (bookedToken === token) bookedToken = null;
                if (!isCurrent(view) || cancelTokenFromHash() !== token) return;
                view.completed = true;
                cancelMsg.textContent = 'Cancelled. The invite is gone from both calendars.';
                button.hidden = true;
                var keepEl = cancelView.querySelector('.book-cancel-keep');
                var hintEl = cancelView.querySelector('.book-cancel-hint');
                if (keepEl) keepEl.hidden = true;
                if (hintEl) hintEl.hidden = true;
                try {
                    history.replaceState(history.state, '', view.path);
                    view.hash = window.location.hash || '';
                } catch { /* noop */ }
            }, function () {
                release();
                if (!isCurrent(view) || cancelTokenFromHash() !== token) return;
                cancelMsg.textContent = 'That link did not work. It may already be cancelled, or email hello@jayptl.me.';
            });
        }

        function cancelFlow(view) {
            if (!cancelView || !cancelBtn) return;
            if (!savedBookView) {
                savedBookView = { off: off.hidden, on: on.hidden, done: done.hidden,
                    bookingLead: off.hidden, status: status.textContent };
            }
            off.hidden = true;
            on.hidden = true;
            done.hidden = true;
            // Neither booking promise describes the destructive prompt.
            document.querySelectorAll('.book-lead-on, .book-lead-off').forEach(function (n) { n.hidden = true; });
            say('');
            cancelView.hidden = false;
            cancelMsg.textContent = initialCancelMsg;
            freshCancelButton(view);
        }

        function backToBooking() {
            cancelView.hidden = true;
            freshCancelButton(null);
            if (!savedBookView) {
                load();
                return;
            }
            var was = savedBookView;
            savedBookView = null;
            // Preserve the unsent form/draft. If the prior view was a cancelled
            // booking, or an unfinished slots request, fetch current slots.
            if (was.done === false && !bookedToken) {
                done.hidden = true;
                off.hidden = false;
                on.hidden = true;
                leads(false);
                load();
                return;
            }
            off.hidden = was.off;
            on.hidden = was.on;
            done.hidden = was.done;
            leads(was.bookingLead);
            say(was.status);
            if (!was.off && was.on && was.done) load();
        }

        if (tzEl) {
            tzEl.textContent = sameZone ? 'Times in IST (UTC+5:30)' : 'Times in your zone, ' + zone.replace(/_/g, ' ') + ', with IST alongside';
        }
        var submitting = false;
        form.addEventListener('submit', onSubmit);
        function onEmailInput() {
            form.elements.email.removeAttribute('aria-invalid');
        }
        form.elements.email.addEventListener('input', onEmailInput);

        function onHashChange(e) {
            var hash = window.location.hash || '';
            var nextToken = cancelTokenFromHash();
            var intermediate = e && e.newURL && e.oldURL && e.newURL !== e.oldURL &&
                new URL(e.newURL).hash !== hash;
            if (context && context.hash === hash && !intermediate) return;
            if (context && !context.token && !nextToken) {
                // Ordinary in-page anchors should not discard a booking draft.
                context.hash = hash;
                return;
            }
            var wasCancel = context && context.token;
            context = { hash: hash, path: window.location.pathname + window.location.search, token: nextToken, completed: false };
            if (nextToken) cancelFlow(context);
            else if (wasCancel) backToBooking();
            else load();
        }
        function onCancelKeydown(e) {
            if (e.key === 'Escape' && context && context.token && !context.completed) {
                if (e.defaultPrevented || document.querySelector('dialog[open]') || pendingCancels.has(context.token)) return;
                e.preventDefault();
                try { history.replaceState(history.state, '', context.path); } catch { /* noop */ }
                context = { hash: '', path: context.path, token: null, completed: false };
                backToBooking();
                var target = (form && !off.hidden ? form.querySelector('input,button,[tabindex]') : null) || (!on.hidden ? on.querySelector('button,a') : null);
                if (target && typeof target.focus === 'function') target.focus();
            }
        }
        window.addEventListener('keydown', onCancelKeydown);
        window.addEventListener('hashchange', onHashChange);
        onHashChange();
        return { dispose: function () {
            active = false;
            context = null;
            window.removeEventListener('keydown', onCancelKeydown);
            window.removeEventListener('hashchange', onHashChange);
            form.removeEventListener('submit', onSubmit);
            form.elements.email.removeEventListener('input', onEmailInput);
            freshCancelButton(null);
        } };
    }

    function unmount(_host, state) {
        if (state) state.dispose();
    }

    if (window.Mount) {
        window.Mount.register('slot-picker', { mount: mount, unmount: unmount });
    }
})();
