// testhooks.js - test mode, used only when the page is opened from this computer's own test
// server (http://localhost:<port>/?testdata, see tools/devserver.ps1).  It opens the test server's
// data folder and offers window.drawmapTest for automated checks; every check reports counts
// and timings only, never the contents of the files.

import { HttpFolder, folderFromFileList, sampleFolder } from './sources.js?v=141';
import { pageInches, pageMapArea, pagePdf } from './savemap.js?v=141';
import { utmToLatLon, latLonToUtm, geodeticDistance, coordinateLines } from './geo.js?v=141';

export function install(app) {
  const t = {
    status: 'opening',
    error: '',
    /** Google Map: the zoom in the link, and the zoom worked out independently from the map transform. */
    googleCheck() {
      const s = app.getState();
      const d = 0.005, a = s.toScreen(s.centerLon - d, s.centerLat), b = s.toScreen(s.centerLon + d, s.centerLat);
      const mpp = geodeticDistance(s.centerLat, s.centerLon - d, s.centerLat, s.centerLon + d) / ((b.x - a.x) / s.dpr);
      const expected = Math.log2(156543.03392 * Math.cos(s.centerLat * Math.PI / 180) / mpp);
      return { linkZoom: Number(s.googleUrl.replace(/.*,([\d.]+)z$/, '$1')), exactZoom: Math.round(expected * 100) / 100, metersPerCssPixel: Math.round(mpp * 100) / 100 };
    },
    /** Select by Distance, Beyond: the same searches as DrawMapPC's /beyondtest and its Cross= lines (hashes of the rows, never the rows), and the milliseconds of each. */
    async beyondCross(first = 0, last = 99) {
      const { cfg } = app.getState(), n = cfg.layers.length, lines = [], ms = [];
      const words = cfg.layers.map((lc) => ({ fields: lc.whatsHere, tips: lc.mapTipFields, label: lc.whatsHereLabel || lc.shapePath.split(/[\\/]/).pop().replace(/\.[^.]*$/, '').replace(/_/g, ' ') }));
      const hash8 = async (t) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].slice(0, 4).map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
      for (let source = first; source <= Math.min(last, n - 1); source++) {
        for (let target = 0; target < 3; target++) {
          const find = (source + target) % n, feet = [1000, 100, 500][target], t0 = performance.now();
          const of = (await app.request('nearCount', { layerIndex: source })).count, from = (target * 7919 + 101) % of;
          const r = await app.request('near', { from, find, source, feet, beyond: true, layers: words });
          ms.push(Math.round(performance.now() - t0));
          lines.push([source, find, from, feet, r.count, r.hits.length, await hash8(r.hits.map((h) => h.row.join('\t')).join('\n')), await hash8(r.hits.map((h) => h.row[0]).join('\n'))].join('|'));
        }
      }
      return { lines, ms };
    },
    /** Select by Attribute: the Cross= lines of DrawMapPC's /selecttest (counts only), and the milliseconds each layer took. */
    async selectCross(fields = 5) {
      const lines = [], ms = [];
      for (let k = 0; k < app.getState().cfg.layers.length; k++) {
        const t0 = performance.now();
        lines.push((await app.request('selectTest', { layerIndex: k, fields })).line);
        ms.push(Math.round(performance.now() - t0));
      }
      return { lines, ms };
    },
    /** The scale box, as DrawMapPC's /scaletest: type scales, click the unit, answer the warning box.  Click on the map first: the page needs the keyboard. */
    async scaleTest() {
      const $ = (id) => document.getElementById(id), f = $('scaleFeet'), u = $('scaleUnit'), d = $('scaleDlg'), out = [];
      if (!document.hasFocus()) return 'Click on the map first.';
      let checks = 0;
      const wait = () => new Promise((r) => setTimeout(r, 60));
      const feet = () => { const s = app.getState(); return 111320 / (s.toScreen(s.centerLon, s.centerLat).y - s.toScreen(s.centerLon, s.centerLat + 0.001).y) * 0.001 / 0.3048 * 96 * s.dpr; };
      const at = (ft) => Math.abs(feet() / ft - 1) < 1e-5;
      const check = (name, ok) => { checks++; if (!ok) out.push(`FAIL ${name}   box: ${f.value} ${u.textContent}, ${feet()} ft`); };
      const shows = (number, unit) => f.value === number && u.textContent === unit;
      const typing = () => document.activeElement === f;
      const start = async () => { f.focus(); await wait(); };
      const type = (keys) => {
        for (const c of keys) {
          if (!f.dispatchEvent(new InputEvent('beforeinput', { data: c, inputType: 'insertText', cancelable: true }))) continue;
          f.setRangeText(c, f.selectionStart, f.selectionEnd, 'end');
          f.dispatchEvent(new InputEvent('input'));
        }
      };
      const key = async (k) => { f.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); await wait(); };
      const enter = async (keys) => { await start(); type(keys); await key('Enter'); };
      const press = async (b) => { b.click(); await wait(); };
      const answer = async (value) => { const closed = new Promise((r) => d.addEventListener('close', r, { once: true })); d.querySelector(`[value=${value}]`).click(); await closed; await wait(); };
      const c0 = app.getState(), lon = c0.centerLon, lat = c0.centerLat;
      for (const [keys, number, unit, ft] of [['1000f', '1000', 'ft', 1000], ['1', '1', 'ft', 1], ['12000', '12000', 'ft', 12000], ['50000', '50000', 'ft', 50000], ['2.5m', '2.5', 'mi', 13200],
        ['2.25', '2.25', 'mi', 11880], ['2', '2.0', 'mi', 10560], ['.25', '0.25', 'mi', 1320], ['0.01', '0.01', 'mi', 52.8], ['99.99', '99.99', 'mi', 527947.2], ['400f', '400', 'ft', 400]]) {
        await enter(keys);
        check(`Type ${keys}`, at(ft) && shows(number, unit) && !typing() && app.getState().centerLon === lon && app.getState().centerLat === lat && f.scrollWidth <= f.clientWidth);
      }
      for (const [number, unit] of [['', 'f'], ['0', 'f'], ['50001', 'f'], ['2.5', 'f'], ['0', 'm'], ['0.00', 'm'], ['100', 'm'], ['', 'm']]) {
        await start();
        f.value = '';
        type(number + unit);
        await key('Enter');
        out.push(`     ${$('scaleDlgText').textContent.replace('\n', ' | ')}`);
        check(`Warning for '${number}' ${unit}`, d.matches(':modal') && f.value === number);
        await answer('retry');
        check('  Retry: back in the box', !d.open && typing() && f.value === number && f.selectionEnd - f.selectionStart === number.length);
        await key('Enter');
        await answer('cancel');
        check('  Cancel: the scale as it was', !d.open && !typing() && at(400) && shows('400', 'ft'));
      }
      for (const [keys, number] of [['123456', '12345'], ['2.555', '2.55'], ['1x-2 3', '123'], ['1.2.3', '1.23'], ['123.4', '1234']]) {
        await start(); type(keys);
        check(`Keys ${keys} give ${number}`, f.value === number);
        await key('Escape');
        check('  Esc', shows('400', 'ft') && at(400));
      }
      await enter('13200');
      await press(u); check('Click ft: 13200 ft is 2.5 mi, the map stays', shows('2.5', 'mi') && at(13200) && !typing());
      await press(u); check('Click mi: back to 13200 ft', shows('13200', 'ft') && at(13200));
      await press($('btnZoomOut')); check('Zoom out: still feet', shows('26400', 'ft'));
      await press($('btnZoomOut')); check('Above 50,000 ft: miles', shows('10.0', 'mi'));
      await press($('btnZoomIn')); check('Zoom back in: feet again', shows('26400', 'ft'));
      await press(u); check('Click: miles chosen', shows('5.0', 'mi'));
      for (let i = 0; i < 5; i++) await press($('btnZoomIn'));
      check('Still miles', shows('0.16', 'mi'));
      await press($('btnZoomIn')); check('Below 0.1 mi: feet', /^41[23]$/.test(f.value) && u.textContent === 'ft');
      await press(u); check('Click ft there: waits for miles', shows('0.08', 'mi') && typing());
      await key('Escape'); check('  Esc: feet again', u.textContent === 'ft' && !typing());
      await enter('50m');
      await press(u); check('Click mi at 50 mi: waits for feet, empty', shows('', 'ft') && typing() && at(264000));
      type('20000'); await key('Enter'); check('  Type 20000', shows('20000', 'ft') && at(20000));
      await start(); type('10560'); await press(u);
      check('Click while typing converts it', shows('2.0', 'mi') && typing() && at(20000));
      await key('Enter'); check('  Enter', shows('2.0', 'mi') && at(10560));
      return [...out, `${checks} checks, ${out.filter((t) => t.startsWith('FAIL')).length} failed`];
    },
    /** Load summary: per-layer counts and the extent (numbers only). */
    summary() {
      const s = app.getState();
      if (!s.data) return { status: t.status, error: t.error, statusText: document.getElementById('statusText').textContent.length };
      return {
        status: t.status,
        elapsedMs: Math.round(s.data.elapsedMs),
        searchBox: s.data.searchBox,
        layers: s.data.layers.map((l, k) => ({
          layer: s.cfg.layers[k].name, isLine: l.isLine, shapeType: l.shapeType, recordsRead: l.recordsRead,
          features: l.featureCount, vertices: l.vertexCount, symbol: l.symbolType, utmZone: l.utmZone, hasDbf: l.hasDbf,
        })),
        canvas: [s.W, s.H, s.dpr], zoom: s.zoomFactor, imageReady: !!s.mapImageView, renderBusy: s.renderBusy,
      };
    },
    /**
     * Save or Print Map: a page on each paper, both ways round, with and without a title.  For each: its size, the
     * frame's four corners, the picture inside the PDF file, unpacked and compared with the page, and the file's
     * table of object places.  Then: is everything the screen is drawn with as it was?
     */
    async pageTest(dpi = 100) {
      const state = () => { const s = app.getState(); return JSON.stringify([s.W, s.H, s.dpr, s.centerLon, s.centerLat, s.toScreen(s.centerLon, s.centerLat)]); };
      const before = state(), out = [];
      for (const paper of [0, 1, 2]) for (const landscape of [true, false]) for (const title of ['', 'A long title '.repeat(9)]) {
        const o = { title, paper, landscape, legend: true, scale: true, date: true }, size = pageInches(o), a = pageMapArea(o), t0 = performance.now();
        const page = await app.makePage(o, dpi), g = page.getContext('2d'), rgba = g.getImageData(0, 0, page.width, page.height).data;
        const dark = (x, y) => { const p = (Math.round(y * dpi) * page.width + Math.round(x * dpi)) * 4; return rgba[p] + rgba[p + 1] + rgba[p + 2] < 380; };
        const frame = dark(a.x + a.w * 0.9, a.y) && dark(a.x, a.y + a.h / 3) && dark(a.x + a.w, a.y + a.h / 3) && dark(a.x + a.w * 0.9, a.y + a.h);
        const bytes = new Uint8Array(await (await pagePdf(page, size)).arrayBuffer()), text = new TextDecoder('latin1').decode(bytes);
        const table = Number(/startxref\n(\d+)/.exec(text)[1]);
        const places = text.slice(table).match(/\d{10} 00000 n/g).map((x) => parseInt(x, 10));
        const placesOk = text.startsWith('xref', table) && places.length === 5 && places.every((p, i) => text.startsWith(`${i + 1} 0 obj`, p));
        const from = text.indexOf('stream\n', places[4]) + 7, length = Number(/\/Length (\d+)/.exec(text.slice(places[4]))[1]);
        const rgb = new Uint8Array(await new Response(new Blob([bytes.subarray(from, from + length)]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
        let differ = rgb.length === page.width * page.height * 3 ? 0 : -1;
        for (let i = 0, j = 0; differ >= 0 && i < rgba.length; i += 4, j += 3) if (rgba[i] !== rgb[j] || rgba[i + 1] !== rgb[j + 1] || rgba[i + 2] !== rgb[j + 2]) differ++;
        out.push({ page: `${page.width}x${page.height}`, sizeOk: page.width === Math.round(size.w * dpi) && page.height === Math.round(size.h * dpi), frame, placesOk, differ, ms: Math.round(performance.now() - t0), kb: Math.round(bytes.length / 1024) });
      }
      const same = before === state();
      return { pass: same && out.every((r) => r.sizeOk && r.frame && r.placesOk && r.differ === 0), screenAsBefore: same, pages: out };
    },
    /** The desktop /rendertest: a 1600 x 1000 map at zoom 1, 4, 16 and 64 (best of 3). */
    async renderTest() {
      const s = app.getState();
      const box = s.data.searchBox, width = 1600, height = 1000;
      const cosLat = Math.max(0.01, Math.cos((box.minY + box.maxY) / 2 * Math.PI / 180));
      const margin = 6 * 96 / 25.4;
      const views = [1, 4, 16, 64].map((zoom) => {
        const scale = Math.min((width - 2 * margin) / ((box.maxX - box.minX) * cosLat), (height - 2 * margin) / (box.maxY - box.minY)) * zoom;
        const cLon = (box.minX + box.maxX) / 2, cLat = (box.minY + box.maxY) / 2;
        const offX = width / 2 - (cLon - box.minX) * cosLat * scale, offY = height / 2 - (box.maxY - cLat) * scale;
        const kx = cosLat * scale;
        return { zoom, view: { kx, ky: scale, ox: offX - box.minX * kx, oy: offY + box.maxY * scale, width, height, dpr: 1 } };
      });
      const symbols = s.cfg.layers.map((lc, k) => ({
        sizePx: Math.max(s.data.layers[k].isLine ? 1 : 2, lc.symbolSizeMm * 96 / 25.4), color: lc.color,
      }));
      return (await app.request('renderTest', { views, symbols, background: s.cfg.background })).results;
    },
    /** ID lookups for features spread through every layer (see idTest in worker.js). */
    async idTest(samples = 200) {
      const s = app.getState();
      const halves = s.cfg.layers.map((lc, k) => Math.max(s.data.layers[k].isLine ? 1 : 2, lc.symbolSizeMm * 96 / 25.4) / 2);
      return (await app.request('idTest', { samples, halves })).results;
    },
    /**
     * ID with layers turned off in the legend: the same 'nearest' request the ID click sends, at a
     * grid of screen points on a 1600 x 1000 map at the given zoom, once with every layer on, once
     * with each layer off in turn, with only one layer on, and with all off.  Counts only.
     */
    async idHiddenTest(zoom = 8, onlyLayer = 0) {
      const s = app.getState();
      const n = s.cfg.layers.length, box = s.data.searchBox, width = 1600, height = 1000;
      const cosLat = Math.max(0.01, Math.cos((box.minY + box.maxY) / 2 * Math.PI / 180));
      const scale = Math.min(width / ((box.maxX - box.minX) * cosLat), height / (box.maxY - box.minY)) * zoom;
      const cLon = (box.minX + box.maxX) / 2, cLat = (box.minY + box.maxY) / 2, kx = cosLat * scale;
      const view = { kx, ky: scale, ox: width / 2 - cLon * kx, oy: height / 2 + cLat * scale, width, height, dpr: 1 };
      const halves = s.cfg.layers.map((lc, k) => Math.max(s.data.layers[k].isLine ? 1 : 2, lc.symbolSizeMm * 96 / 25.4) / 2);
      const preferPx = 25 * 0.3048 / (111320 * cosLat / kx);       // As the ID click: a point within 25 ft wins.
      const pts = [];
      for (let gy = 0; gy < 30; gy++) for (let gx = 0; gx < 50; gx++) pts.push([16 + gx * 32, 16 + gy * 33]);
      const run = async (hidden) => {
        const c = new Array(n + 1).fill(0);
        for (const [x, y] of pts) {
          const r = (await app.request('nearest', { view, x, y, halves, preferPx, hidden })).result;
          c[r ? r.layerIndex : n]++;
        }
        return c;
      };
      const out = { clicks: pts.length, allOn: await run(new Array(n).fill(false)), eachOff: [] };
      let pass = true;
      for (let k = 0; k < n; k++) {
        const hidden = new Array(n).fill(false); hidden[k] = true;
        const c = await run(hidden);
        out.eachOff.push({ layer: k + 1, foundFromHiddenLayer: c[k], counts: c });
        if (c[k] !== 0) pass = false;
      }
      const only = await run(s.cfg.layers.map((_, k) => k !== onlyLayer));
      out.onlyOneOn = { layer: onlyLayer + 1, counts: only };
      if (only.some((v, k) => k < n && k !== onlyLayer && v > 0)) pass = false;
      const none = await run(new Array(n).fill(true));
      out.allOff = none;
      if (none[n] !== pts.length) pass = false;
      out.pass = pass;
      return out;
    },
    /** Compare geo.js with reference values: lines "U,zone,E,N,lat,lon" and "D,lat1,lon1,lat2,lon2,meters". */
    geoCheck(refText) {
      let maxLatLonDiff = 0, maxRoundTripM = 0, maxDistDiffM = 0, n = 0, d = 0;
      for (const line of refText.trim().split(/\r?\n/)) {
        const f = line.split(',');
        if (f[0] === 'U') {
          const [zone, e, nn, lat, lon] = f.slice(1).map(Number);
          const [lon2, lat2] = utmToLatLon(e, nn, zone);
          maxLatLonDiff = Math.max(maxLatLonDiff, Math.abs(lat2 - lat), Math.abs(lon2 - lon));
          const [e3, n3] = latLonToUtm(lat2, lon2, zone);
          maxRoundTripM = Math.max(maxRoundTripM, Math.hypot(e3 - e, n3 - nn));
          n++;
        } else if (f[0] === 'D') {
          const [a, b, c, e, m] = f.slice(1).map(Number);
          maxDistDiffM = Math.max(maxDistDiffM, Math.abs(geodeticDistance(a, b, c, e) - m));
          d++;
        }
      }
      return { utmPoints: n, maxLatLonDiffDeg: maxLatLonDiff, maxLatLonDiffMeters: maxLatLonDiff * 111320,
        maxRoundTripMeters: maxRoundTripM, distances: d, maxDistDiffMeters: maxDistDiffM };
    },
    /** Find Address: n addresses made from the index, searched as typed text (counts only; see addressTest in worker.js). */
    async addressTest(n = 500) {
      const s = app.getState();
      const layerIndex = s.cfg.layers.findIndex((lc) => lc.address);
      if (layerIndex < 0) return { error: 'No layer has ADDRESS_RANGES.' };
      const a = s.cfg.layers[layerIndex].address;
      const built = await app.request('addressBuild', { layerIndex, ranges: a.ranges, street: a.street, town: a.town });
      const r = (await app.request('addressTest', { layerIndex, n })).result;
      return { segments: built.segments, streets: built.streets, buildMs: Math.round(built.ms), ...r };
    },
    /** Labels: placed in n views at the layer's LABEL_SCALE (counts only; see labelTest in worker.js). */
    async labelTest(n = 300) {
      const s = app.getState();
      const layerIndex = s.cfg.layers.findIndex((lc) => lc.labelFields.length > 0);
      if (layerIndex < 0) return { error: 'No layer has LABEL_FIELDS.' };
      const fields = s.cfg.layers[layerIndex].labelFields;
      // The same texts from the .DBF file and from the names file (hashes only).
      const fromDbf = await app.request('labelBuild', { layerIndex, fields, ignoreFile: true });
      const hashDbf = await app.request('labelHash', { layerIndex });
      const built = await app.request('labelBuild', { layerIndex, fields });
      const hashUsed = await app.request('labelHash', { layerIndex });
      const r = (await app.request('labelTest', { layerIndex, n, scale: s.cfg.layers[layerIndex].labelScale })).result;
      const sameTexts = hashDbf.hash === hashUsed.hash && hashDbf.withText === hashUsed.withText;
      return { features: built.features, withText: built.withText, source: built.source, bytes: built.bytes, readMs: Math.round(built.ms),
        dbfReadMs: Math.round(fromDbf.ms), sameTextsAsDbf: sameTexts, ...r, pass: r.pass && sameTexts };
    },
    /**
     * Labels: the worker draws a 1600 x 1000 view centered on lon, lat at ftPerInch, and the
     * pixels are counted: black, blue-tinted and orange-tinted (color fringes on the letters).
     * Counts only.
     */
    async labelColors(lon, lat, ftPerInch = 400) {
      const s = app.getState(), W = 1600, H = 1000, dpi = 96 * s.dpr;
      const ky = 111320 / ((ftPerInch * 0.3048) / dpi), kx = ky * Math.cos((lat * Math.PI) / 180);
      const view = { kx, ky, ox: W / 2 - lon * kx, oy: H / 2 + lat * ky, width: W, height: H, dpr: s.dpr, vis: 'test', labels: -1 };
      const bg = [255, 255, 220];
      // Only the labeled layer, so other layers' colors are not counted.
      const k = s.cfg.layers.findIndex((lc) => lc.labelFields.length > 0);
      const symbols = s.symbols.map((sym, j) => (j === k ? sym : { ...sym, hidden: true }));
      const res = await app.request('render', { view, symbols, background: bg });
      const c = new OffscreenCanvas(W, H), ctx = c.getContext('2d');
      ctx.drawImage(res.bitmap, 0, 0);
      res.bitmap.close();
      const d = ctx.getImageData(0, 0, W, H).data;
      let black = 0, blue = 0, orange = 0;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        if (r < 20 && g < 20 && b < 20) black++;
        if (b > r + 60 && b > g + 60 && r + g + b < 400) blue++;
        if (r > b + 80 && g > b + 20 && r - g < 90) orange++;
      }
      return { black, blue, orange };
    },    /** Drive-Time Area: areas from random points, checked against Find Route (counts only). */
    async driveTimeTest(n = 40) {
      return (await app.routeRequest('driveTimeTest', { n })).lines;
    },
    /** Route tool: random routes through the same code the Route tool uses (counts only). */
    async routeTest(n = 200) {
      return (await app.routeRequest('routeTest', { n })).lines;
    },
    /** One route between two {lat, lon} points: numbers only (no street names). */
    async routeOne(from, to) {
      const info = (await app.routeRequest('route', { from, to })).info;
      return { found: info.found, snapFailed: info.snapFailed, meters: +info.meters.toFixed(1), seconds: +info.seconds.toFixed(1),
        edges: info.edges, steps: info.steps.length, pathPoints: info.path.length };
    },
    /** Route state: whether the network is ready, and the route shown (numbers only). */
    routeState() {
      const s = app.getState();
      const legs = s.routeLegs.map((i) => ({ found: i.found, meters: +i.meters.toFixed(1), seconds: +i.seconds.toFixed(1), steps: i.steps.length }));
      return { ready: s.routeReady, mode: s.routeMode, startSet: !!s.routeStart, legs, route: legs[0] || null };
    },
    /** Screen position (CSS pixels on the canvas) of a {lat, lon} point, for test clicks. */
    screenPoint(p) {
      const s = app.getState(), q = s.toScreen(p.lon, p.lat);
      return { x: q.x / s.dpr, y: q.y / s.dpr };
    },
    coordinateLines,
    utmToLatLon(e, n, zone) { const [lon, lat] = utmToLatLon(e, n, zone); return { lat, lon }; },
    setView: app.setView,
    /** Open File objects the way a folder chosen in the browser is opened (tests that path). */
    async openFiles(names) {
      const files = [];
      for (const n of names) files.push(new File([await (await fetch('/testdata/' + n)).blob()], n));
      t.status = 'opening';
      await app.openFolder(folderFromFileList(files));
      t.status = 'done';
    },
  };
  window.drawmapTest = t;
  const params = new URLSearchParams(location.search);
  const sub = params.get('testdata');
  const base = '/testdata/' + (sub ? sub.replace(/^\/+|\/+$/g, '') + '/' : '');
  // ?testdata=site:maine tests with the page's own sample data, data/maine/.
  app.openFolder(sub && sub.startsWith('site:') ? sampleFolder(sub.slice(5)) : new HttpFolder(base, sub || 'testdata')).then(
    () => { t.status = 'done'; },
    (err) => { t.status = 'error'; t.error = String(err && err.message || err); });
}
