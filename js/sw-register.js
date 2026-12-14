// The service worker (sw.js), which keeps the site for fast repeat visits and offline use. A plain script, apart
// from the app's modules, so a broken publication can still be replaced by the next one.
// Registered only on the site's own host and on localhost: never on an IPFS gateway, where other sites share the
// origin. Without service workers (the Q-P1NG app turns them off and keeps its own copy) nothing happens.
(() => {
    'use strict';
    const sw = navigator.serviceWorker;
    if (!sw || !window.isSecureContext || !['globe.qp1ng.com', 'localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return;
    // Do not call skipWaiting or reload a controlled page: other tabs may still
    // be using the same worker. Let the browser activate when all old clients close.
    // The existing notice area is used only when no other message is visible.
    let announced = false;
    const watched = new WeakSet();
    function notify(reg, worker = reg.waiting) {
        if (announced || !worker || !reg.active || !sw.controller) return;
        const box = document.getElementById?.('globeNotice');
        if (!box || !box.hidden) return;
        const italian = /^it(?:-|$)/i.test(new URL(location.href).searchParams.get('hl') || navigator.language || '');
        const message = document.createElement('p');
        message.textContent = italian
            ? 'Aggiornamento disponibile. Chiudi tutte le schede Q-Globe e riaprilo per usare la nuova versione.'
            : 'Update available. Close all Q-Globe tabs and reopen to use the new version.';
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'icon-btn';
        close.textContent = '×';
        close.setAttribute('aria-label', italian ? 'Chiudi avviso' : 'Dismiss notice');
        close.onclick = () => { box.hidden = true; };
        box.replaceChildren(message, close);
        box.hidden = false;
        announced = true;
    }
    function watch(reg) {
        if (!reg) return;
        notify(reg);
        if (watched.has(reg)) return;
        watched.add(reg);
        const installing = () => {
            const worker = reg.installing;
            if (!worker) return;
            const installed = () => { if (worker.state === 'installed') notify(reg, worker); };
            worker.addEventListener('statechange', installed);
            installed();
        };
        reg.addEventListener?.('updatefound', installing);
        installing();
    }
    sw.getRegistration().then(watch).catch(() => {});

    // Registered once the globe shows its layer and the page is idle, so installing (which takes the files from the
    // browser's cache where it can, at low priority) never competes with the start; 20 s after load at the latest.
    let started = false;
    const register = () => {
        if (started) return;
        started = true;
        sw.register(new URL('sw.js', document.baseURI), { updateViaCache: 'none' }).then(watch).catch(() => { /* the site works without it */ });
    };
    const whenIdle = () => typeof requestIdleCallback === 'function' ? requestIdleCallback(register, { timeout: 5000 }) : setTimeout(register, 2000);
    try {
        new PerformanceObserver((list, observer) => {
            if (list.getEntriesByName('qglobe:layer-ready').length) { observer.disconnect(); whenIdle(); }
        }).observe({ type: 'mark', buffered: true });
    } catch { /* no observer: the timer below */ }
    addEventListener('load', () => setTimeout(register, 20000), { once: true });
})();
