/**
 * Deterministic browser smoke test — runs in CI against the BUILT bundle.
 *
 * Everything here is network-free (an `empty` basemap plus inline GeoJSON), so
 * it can fail only because map0 is broken, never because a service is down.
 * It covers what unit tests structurally cannot: the custom-element lifecycle,
 * the shadow DOM, and the built file layout (several of this repo's worst bugs
 * existed only in the bundle — see docs/09-engineering-notes.md §4.3, §4.4).
 *
 *   pnpm build && node e2e/smoke.mjs
 */
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { reviewRegressions } from "./review-regressions.mjs";
import { encodeMvt, rangeResponse, wholeTile, writePmtiles } from "../packages/core/src/testing/vector-tiles.mjs";

const DIST = new URL("../packages/ui/dist/", import.meta.url);

/* two opaque fills over the same extent: whichever is on top owns the centre
   pixel, which is the requirement (F2.1) expressed as something a browser can
   answer. "top" is first in the list, so it must win. */
const square = (color, id, title) => ({
  type: "geojson",
  id,
  title,
  data: {
    type: "Feature",
    properties: { label: `${title} square` },
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-10, -10],
          [10, -10],
          [10, 10],
          [-10, 10],
          [-10, -10],
        ],
      ],
    },
  },
  style: [{ type: "fill", paint: { "fill-color": color, "fill-opacity": 1 } }],
});

const CONFIG = {
  version: 1,
  map: { center: [0, 0], zoom: 3 },
  basemaps: [{ type: "empty", title: "None" }],
  layers: [square("#ff0000", "top", "Top"), square("#0000ff", "bottom", "Bottom")],
  permalink: true,
  /* C5: a key from a hypothetical newer map0 — must warn, must not refuse */
  futureKey: { something: true },
};

/** served at /data/vienna.geojson — what the add-layer dialog's GeoJSON kind fetches */
const VIENNA_GEOJSON = {
  type: "FeatureCollection",
  features: [
    { type: "Feature", properties: { name: "Stephansdom" }, geometry: { type: "Point", coordinates: [16.3738, 48.2085] } },
    { type: "Feature", properties: { name: "Rathaus" }, geometry: { type: "Point", coordinates: [16.3573, 48.2108] } },
  ],
};

/** served at /config.json for the `config-src` path */
const SRC_CONFIG = {
  version: 1,
  map: { center: [0, 0], zoom: 3 },
  basemaps: [{ type: "empty", title: "None" }],
  layers: [square("#00ff00", "from-src", "From src")],
  controls: { layerSwitcher: { allowAdd: false } },
};

const INVALID_CONFIG = { version: 1, basemaps: [{ type: "wms", url: "https://e.org/x" }] };

/* For the highlight, served at /data/highlight.geojson: areas across the tile edges at
   0° east and north. The first two are named the way a GeoServer WFS does it — MapLibre
   reads both ids as 0 — and the last two share one id. */
const area = (id, name, west, south, east, north) => ({
  type: "Feature", id, properties: { name },
  geometry: { type: "Polygon", coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] },
});
const HIGHLIGHT_GEOJSON = {
  type: "FeatureCollection",
  features: [
    area("layer.1", "one", -15, -8, 15, 8), area("layer.2", "two", -15, 9, 15, 14),
    area(5, "three", -15, -14, -1, -9), area(5, "four", 1, -14, 15, -9),
  ],
};

/* A PMTiles archive for the host API (getTile, setFilter, setFeatureState), served
   with HTTP Range like any static host: at every zoom up to 14 the tile around
   PARCEL_AT holds parcel 17 over the whole tile; at 14 also parcel 23 in one corner.
   `key` is for promoteId: nothing like the ids the features have in the tile. */
const PARCEL_AT = [16.358642578125, 48.20270976533689];
const tileOf = ([lng, lat], z) => {
  const n = 2 ** z;
  const phi = (lat * Math.PI) / 180;
  return [Math.floor(((lng + 180) / 360) * n), Math.floor(((1 - Math.asinh(Math.tan(phi)) / Math.PI) / 2) * n)];
};
const ARCHIVE = writePmtiles(
  Object.fromEntries(
    Array.from({ length: 15 }, (_, z) => {
      const parcels = [{ id: 17, type: 3, properties: { number: 17, key: "P17" }, rings: wholeTile() }];
      if (z === 14) parcels.push({ id: 23, type: 3, properties: { number: 23, key: "P23" }, rings: [[[0, 0], [512, 0], [512, 512], [0, 512]]] });
      return [`${z}/${tileOf(PARCEL_AT, z).join("/")}`, encodeMvt([{ name: "parcels", features: parcels }])];
    }),
  ),
  { minZoom: 0, maxZoom: 14 },
);
/** the Range header of every request for the archive, in order */
const archiveRequests = [];
/** every request for MapLibre's worker, as the browser sent it (path and query) */
const workerRequests = [];

const HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>map0 smoke</title>
<style>
  html, body { margin: 0; height: 100%; background: #fff; }
  #host { width: 640px; height: 400px; }
  body.mobile #host { width: 100vw; height: 100vh; }
  map0-viewer { display: block; width: 100%; height: 100%; }
</style></head>
<body>
<div id="host"><map0-viewer loading="eager"></map0-viewer></div>
<script type="module">
  import "/map0.js";
</script>
<script>
  /* the property is assigned BEFORE the module finishes loading on purpose:
     an upgraded element has to pick up pre-upgrade properties */
  window.__events = [];
  window.__config = ${JSON.stringify(CONFIG)};
  const params = new URLSearchParams(location.search);
  if (params.get("mobile")) document.body.classList.add("mobile");
  const el = document.querySelector("map0-viewer");
  for (const type of ["map0:ready", "map0:error"]) {
    el.addEventListener(type, (e) => window.__events.push({ type, detail: e.detail?.message ?? null }));
  }
  /* a host page's own place search (searchProvider), handed over before the
     element upgrades; the config has no search key */
  window.__places = [
    { label: "Kirchdorf an der Krems", detail: "Gemeinde · Bezirk Kirchdorf", center: [14.12, 47.9],
      bbox: [14.08, 47.87, 14.16, 47.93], value: { kind: "gemeinde", id: "40909" } },
    { label: "Kirchdorf", detail: "Katastralgemeinde 41010 · Kirchdorf an der Krems", center: [14.12, 47.905],
      bbox: [14.1, 47.89, 14.14, 47.92], value: { kind: "kg", id: "41010" } },
  ];
  /** how many features map0 shows as selected: by state, or by a copy */
  window.__highlighted = () => {
    const { map } = document.querySelector("map0-viewer").api;
    const marks = map.getLayersOrder().filter((id) => id.startsWith("m0h-"));
    const states = marks.length > 0 ? map.queryRenderedFeatures({ layers: marks }).filter((f) => f.state["map0-selected"]) : [];
    return states.length + (map.getSource("m0s-highlight")?.serialize().data.features.length ?? 0);
  };
  window.__hostCalls = [];
  window.__searchEvents = [];
  window.__hostSearch = (query, context) => {
    window.__hostCalls.push({ query, limit: context.limit, aborted: context.signal.aborted });
    const q = query.toLowerCase();
    return window.__places.filter((p) => p.label.toLowerCase().includes(q) || p.value.id === query);
  };
  if (params.get("hostsearch")) {
    el.searchProvider = window.__hostSearch;
    el.addEventListener("map0:search", (e) => window.__searchEvents.push({ type: "search", value: e.detail.result.value }));
    el.addEventListener("map0:searchclear", () => window.__searchEvents.push({ type: "clear" }));
  }
  if (params.get("src")) el.setAttribute("config-src", "/config.json");
  else el.config = params.get("invalid") ? ${JSON.stringify(INVALID_CONFIG)} : window.__config;
</script>
</body></html>`;

const MIME = {
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".map": "application/json",
  ".wasm": "application/wasm",
  ".json": "application/json",
};

const server = createServer((req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  if (path === "/" || path === "/smoke.html") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(HTML);
  }
  if (path === "/config.json") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify(SRC_CONFIG));
  }
  if (path === "/data/vienna.geojson") {
    res.writeHead(200, { "content-type": "application/geo+json" });
    return res.end(JSON.stringify(VIENNA_GEOJSON));
  }
  if (path === "/data/highlight.geojson") {
    res.writeHead(200, { "content-type": "application/geo+json" });
    return res.end(JSON.stringify(HIGHLIGHT_GEOJSON));
  }
  if (path === "/tiles/parcels.pmtiles") {
    archiveRequests.push(req.headers.range ?? "");
    const { status, headers, body } = rangeResponse(ARCHIVE, req.headers.range ?? null);
    res.writeHead(status, { ...headers, "content-type": "application/octet-stream" });
    return res.end(body);
  }
  if (path === "/maplibre-gl-worker.mjs") workerRequests.push(req.url);
  readFile(new URL(`.${path}`, DIST))
    .then((body) => {
      res.writeHead(200, { "content-type": MIME[extname(path)] ?? "application/octet-stream" });
      res.end(body);
    })
    .catch(() => {
      res.writeHead(404).end("not found");
    });
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const BASE = `http://127.0.0.1:${server.address().port}`;

/* prefer a system browser locally; CI has the bundled one */
async function launchBrowser() {
  const args = ["--enable-unsafe-swiftshader"]; // headless WebGL2 without a GPU
  for (const opts of [{}, { channel: "chrome" }, { channel: "msedge" }]) {
    try {
      return await chromium.launch({ ...opts, args });
    } catch {
      /* try next */
    }
  }
  throw new Error("no browser available — run `npx playwright install chromium`");
}

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "  ok  " : " FAIL "} ${name}${detail ? ` — ${detail}` : ""}`);
};

/* ------------------------------------------------------------ SSR (no browser) */

/* The package must be importable where there is no DOM: bundlers and frameworks
   evaluate it during prerendering long before anything renders. The browser
   entry cannot be — it declares a custom element — which is why there are two. */
const ssr = await import(new URL("./map0-ssr.js", DIST).href).catch((e) => e);
check(
  "the SSR entry imports in Node",
  !(ssr instanceof Error),
  ssr instanceof Error ? ssr.message : "",
);
if (!(ssr instanceof Error)) {
  check("it knows there is no DOM instead of throwing", ssr.canDefineElements() === false);
  check("defineMap0Viewer() is a no-op on the server", (await ssr.defineMap0Viewer()) === false);
  check(
    "and the config schema works there",
    ssr.validateConfig(CONFIG).valid === true && ssr.validateConfig({}).valid === false,
  );
}
const pkg = JSON.parse(
  await readFile(new URL("../packages/map0/package.json", import.meta.url), "utf8"),
);
const dot = pkg.exports?.["."] ?? {};
const ssrExport = pkg.exports?.["./ssr"] ?? {};
check(
  'the npm package resolves "node" to the SSR entry',
  dot.node?.default === "./dist/map0-ssr.js" && ssrExport.default === "./dist/map0-ssr.js",
  JSON.stringify(dot),
);
/* TypeScript takes the first condition that matches, so "types" has to come first
   in every branch — listed after "default" it is never reached (N11) */
check(
  "every export lists its declarations first",
  [dot.node, dot.default, ssrExport].every(
    (c) => Object.keys(c ?? {})[0] === "types" && String(c.types).endsWith(".d.ts"),
  ) && pkg.types === dot.default?.types,
  JSON.stringify({ node: dot.node, default: dot.default, ssr: ssrExport, types: pkg.types }),
);

const browser = await launchBrowser();
const context = await browser.newContext({ viewport: { width: 800, height: 600 } });

/** console noise is a failure here: this page talks to nothing */
function watchConsole(page, sink, warnings) {
  page.on("console", (m) => {
    const text = m.text();
    if (m.type() === "error" && !text.includes("Lit is in dev mode")) sink.push(text.slice(0, 200));
    if (m.type() === "warning" && warnings) warnings.push(text.slice(0, 200));
  });
  page.on("pageerror", (e) => sink.push(`pageerror: ${String(e).slice(0, 200)}`));
}

const ready = (page) =>
  page.waitForFunction(
    () => {
      const el = document.querySelector("map0-viewer");
      return (
        window.__events.some((e) => e.type === "map0:ready") &&
        !!el?.api?.map &&
        el.api.layers.state.value.length > 0
      );
    },
    { timeout: 60_000 },
  );

/**
 * The status of a layer whose data does not come (F2.5): a failed source stays in
 * error, whatever MapLibre reports about it; a tiled layer gets over a failed tile.
 */
async function layerStatus(ctx) {
  const page = await ctx.newPage();
  /* the first tile fails, the others wait until the page has seen that */
  let tiles = 0;
  let release;
  const released = new Promise((done) => { release = done; });
  const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await page.route("**/tiles/flaky/**", async (route) => {
    if (tiles++ === 0) return route.fulfill({ status: 500 });
    await released;
    return route.fulfill({ contentType: "image/png", body: pixel });
  });
  await page.goto(`${BASE}/smoke.html`, { waitUntil: "domcontentloaded" });
  await ready(page);
  await page.evaluate(() => {
    const el = document.querySelector("map0-viewer");
    window.__toasts = [];
    const notify = el.notify.bind(el);
    el.notify = (kind, text) => { window.__toasts.push(text); notify(kind, text); };
    /** every status the layer panel has shown, per layer */
    window.__statuses = {};
    el.api.layers.state.subscribe((layers) => {
      for (const { id, status } of layers) {
        const seen = (window.__statuses[id] ??= []);
        if (seen.at(-1) !== status) seen.push(status);
      }
    });
  });
  const add = (layer) => page.evaluate((l) => document.querySelector("map0-viewer").api.addLayer(l), layer);
  const reaches = (id, status) =>
    page.waitForFunction(([i, s]) => window.__statuses[i]?.at(-1) === s, [id, status], { timeout: 10_000 }).catch(() => {});

  const gone = {
    geojson: { type: "geojson", id: "gone-geojson", title: "Gone GeoJSON", data: "/data/gone.geojson" },
    vector: {
      type: "vector", id: "gone-vector", title: "Gone vector", url: `${BASE}/tiles/gone.json`, sourceLayer: "a",
      style: [{ type: "fill", paint: { "fill-color": "#ff0000" } }],
    },
  };
  for (const [type, layer] of Object.entries(gone)) {
    await add(layer);
    await reaches(layer.id, "error");
    const seen = await page.evaluate(async ({ id, title }) => {
      const { api } = document.querySelector("map0-viewer");
      const settled = () => new Promise((done) => { api.map.once("idle", done); api.map.triggerRepaint(); });
      await settled();
      for (const visible of [false, true]) {
        api.setLayerVisibility(id, visible);
        await settled();
      }
      return { statuses: window.__statuses[id].join(), toasts: window.__toasts.filter((t) => t.startsWith(title)).length };
    }, layer);
    check(
      `a ${type} layer whose source fails stays in error, hidden and shown again, and says so once`,
      seen.statuses === "loading,error" && seen.toasts === 1,
      JSON.stringify(seen),
    );
  }

  await add({ type: "raster", id: "flaky", title: "Flaky", url: `${BASE}/tiles/flaky/{z}/{x}/{y}.png` });
  await reaches("flaky", "error");
  release();
  await reaches("flaky", "ready");
  const flaky = await page.evaluate(() => window.__statuses.flaky.join());
  check("a tiled layer is ready again when its other tiles load after a failed one", flaky === "loading,error,ready", flaky);
  await page.close();
}

/**
 * Feature state through `api.layers` (issue 21) on a PMTiles layer whose ids come
 * from `promoteId`: parcels are blue, and red while their state says `marked`.
 */
async function featureState(ctx) {
  const noise = [];
  const page = await ctx.newPage();
  watchConsole(page, noise);
  await page.goto(`${BASE}/smoke.html`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!document.querySelector("map0-viewer")?.api);
  await page.evaluate(() => {
    document.querySelector("map0-viewer").config = {
      version: 1,
      map: { center: [16.353, 48.206], zoom: 14 }, // parcel 23 sits in the north-west corner of the tile
      basemaps: [{ type: "empty", id: "one", title: "One" }, { type: "empty", id: "two", title: "Two" }],
      controls: { layerSwitcher: false }, search: { enabled: false }, permalink: false,
      layers: [{
        id: "parcels", type: "vector", title: "Parcels", sourceLayer: "parcels", promoteId: "key", popup: false,
        url: `pmtiles://${location.origin}/tiles/parcels.pmtiles`,
        style: [{ type: "fill", paint: {
          "fill-antialias": false,
          "fill-color": ["case", ["boolean", ["feature-state", "marked"], false], "#ff0000", "#0000ff"],
        } }],
      }],
    };
  });
  await page.waitForFunction(() => {
    const api = document.querySelector("map0-viewer")?.api;
    return api?.config.layers[0]?.promoteId === "key" && api.map.loaded() && api.layers.state.value[0]?.status === "ready";
  }, null, { timeout: 30_000 });
  await page.evaluate(() => {
    const { api } = document.querySelector("map0-viewer");
    const at = { P17: [16.358642578125, 48.20270976533689], P23: [16.34903, 48.20893] };
    /* tiles MapLibre has laid out (again) since the last look */
    let tiles = 0;
    api.map.on("data", (e) => { if (e.dataType === "source" && e.tile) tiles++; });
    const read = () => {
      const gl = api.map.getCanvas();
      const copy = document.createElement("canvas");
      [copy.width, copy.height] = [gl.width, gl.height];
      const pixels = copy.getContext("2d");
      pixels.drawImage(gl, 0, 0);
      const ratio = gl.width / gl.clientWidth;
      return Object.keys(at).filter((key) => {
        const { x, y } = api.map.project(at[key]);
        const [r, , b] = pixels.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data;
        return r > 200 && b < 50;
      }).join();
    };
    /** the parcels that are red — in the very next frame, or once the map has settled */
    window.__marked = (event = "render") => new Promise((done) => {
      const answer = () => { clearTimeout(timer); done(read()); };
      const timer = setTimeout(answer, 5_000);
      api.map.once(event, answer);
      api.map.triggerRepaint();
    });
    window.__tiles = () => { const n = tiles; tiles = 0; return n; };
  });

  const marking = await page.evaluate(async () => {
    const { layers } = document.querySelector("map0-viewer").api;
    const before = await window.__marked("idle");
    window.__tiles();
    const ok = layers.setFeatureState("parcels", "P17", { marked: true });
    const nextFrame = await window.__marked();
    const settled = await window.__marked("idle");
    return { before, ok, nextFrame, settled, tiles: window.__tiles() };
  });
  const requestsBefore = archiveRequests.length;
  check(
    "setFeatureState paints a parcel found by its promoteId property in the next frame",
    marking.before === "" && marking.ok && marking.nextFrame === "P17" && marking.settled === "P17",
    JSON.stringify(marking),
  );
  /* the filter is the counter-check: the same counter sees what a filter costs */
  const filtered = await page.evaluate(async () => {
    const { layers } = document.querySelector("map0-viewer").api;
    layers.setFilter("parcels", ["has", "key"]);
    await window.__marked("idle");
    layers.setFilter("parcels", null);
    await window.__marked("idle");
    return window.__tiles();
  });
  check(
    "…and no tile is laid out again or requested for it, unlike for a filter",
    marking.tiles === 0 && filtered > 0 && archiveRequests.length === requestsBefore,
    `state: ${marking.tiles} tiles, filter: ${filtered} tiles`,
  );

  /* a pointer crosses two parcels within one frame: clear and mark again before MapLibre draws */
  const quick = await page.evaluate(async () => {
    const { layers } = document.querySelector("map0-viewer").api;
    layers.removeFeatureState("parcels");
    const cleared = await window.__marked();
    layers.setFeatureState("parcels", "P17", { marked: true });
    layers.removeFeatureState("parcels");
    layers.setFeatureState("parcels", "P23", { marked: true });
    return { cleared, marked: await window.__marked("idle") };
  });
  check(
    "marking A, clearing and marking B in one frame leaves only B marked",
    quick.cleared === "" && quick.marked === "P23",
    JSON.stringify(quick),
  );

  const switched = await page.evaluate(async () => {
    const { api } = document.querySelector("map0-viewer");
    await api.basemaps.switchTo("two");
    /* setStyle() has been called, the new style is not there yet */
    const during = { gap: !api.map.getSource("m0s-parcels"), ok: api.layers.setFeatureState("parcels", "P17", { marked: true }) };
    await new Promise((done) => api.map.once("style.load", done));
    const both = await window.__marked("idle");
    api.layers.removeFeatureState("parcels", "P23");
    api.setBasemap("one");
    await new Promise((done) => api.map.once("style.load", done));
    return { during, both, one: await window.__marked("idle") };
  });
  check(
    "feature state survives a basemap switch, also when it is set during one",
    switched.during.ok && switched.both === "P17,P23" && switched.one === "P17",
    JSON.stringify(switched),
  );

  /* the print renders a copy of the map, which starts without any state */
  const printed = await page.evaluate(async () => {
    const viewer = document.querySelector("map0-viewer");
    void viewer.openDialog("print");
    let dialog;
    while (!(dialog = viewer.shadowRoot.querySelector("map0-print"))?.core) await new Promise((r) => setTimeout(r, 50));
    const sheet = await dialog.compose();
    const { data } = sheet.getContext("2d").getImageData(0, 0, sheet.width, sheet.height);
    const share = { red: 0, blue: 0 };
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 200 && data[i + 1] < 50 && data[i + 2] < 50) share.red++;
      if (data[i] < 50 && data[i + 1] < 50 && data[i + 2] > 200) share.blue++;
    }
    return share;
  });
  check(
    "…and is printed",
    printed.red > 10 * printed.blue && printed.blue > 0,
    JSON.stringify(printed),
  );

  const quiet = noise.length === 0;
  const refused = await page.evaluate(() => {
    const { layers } = document.querySelector("map0-viewer").api;
    const from = window.__events.length;
    const answers = [layers.setFeatureState("typo", "P17", { marked: true }), layers.setFeatureState("parcels", undefined, { marked: true })];
    return { answers, errors: window.__events.slice(from).filter((e) => e.type === "map0:error").map((e) => e.detail) };
  });
  check(
    "setFeatureState answers false for an unknown layer or a feature without an id, and map0:error says why",
    refused.answers.every((a) => a === false) && refused.errors.length === 2 && /typo/.test(refused.errors[0]) && /promoteId/.test(refused.errors[1]),
    JSON.stringify(refused),
  );
  check("no console errors while setting feature state", quiet, noise.join(" | "));
  await page.close();
}

/**
 * Selection and hover highlight (issue 22) on blue areas that cross tile edges,
 * loaded from a URL. The highlight is red; it is looked for on the outlines.
 */
async function featureHighlight(ctx) {
  const noise = [];
  const page = await ctx.newPage();
  watchConsole(page, noise);
  await page.goto(`${BASE}/smoke.html`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!document.querySelector("map0-viewer")?.api);
  await page.evaluate(() => {
    const lid = { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[-16, -7], [-13, -7], [-13, -4], [-16, -4], [-16, -7]]] } };
    document.querySelector("map0-viewer").config = {
      version: 1, map: { center: [0, 0], zoom: 3 }, theme: { primary: "#ff0000" }, i18n: { locale: "en" },
      basemaps: [{ type: "empty", id: "one", title: "One" }, { type: "empty", id: "two", title: "Two" }],
      controls: { layerSwitcher: false, navigation: false, scale: false }, search: { enabled: false }, permalink: false,
      layers: [
        /* lies over the west edge of area "one" */
        { id: "lid", type: "geojson", title: "Lid", popup: false, data: lid, style: [{ type: "fill", paint: { "fill-color": "#00ff00" } }] },
        { id: "areas", type: "geojson", title: "Areas", data: "/data/highlight.geojson", popup: { title: "{{name}}" },
          hover: { highlight: true }, style: [{ type: "fill", paint: { "fill-color": "#0000ff" } }] },
      ],
    };
  });
  await page.waitForFunction(() => {
    const api = document.querySelector("map0-viewer")?.api;
    return api?.config.layers[0]?.id === "lid" && api.map.loaded() && api.layers.state.value.every((l) => l.status === "ready");
  }, null, { timeout: 30_000 });
  await page.evaluate(() => {
    const { api } = document.querySelector("map0-viewer");
    let tiles = 0;
    api.map.on("data", (e) => { if (e.dataType === "source" && e.sourceId === "m0s-areas" && e.tile) tiles++; });
    window.__tiles = () => { const n = tiles; tiles = 0; return n; };
    /** what is drawn at each place once the map has settled: the reddest pixel within 3 px tells */
    window.__colours = (places) => new Promise((done) => {
      const read = () => {
        clearTimeout(timer);
        const gl = api.map.getCanvas();
        const copy = document.createElement("canvas");
        [copy.width, copy.height] = [gl.width, gl.height];
        const pixels = copy.getContext("2d");
        pixels.drawImage(gl, 0, 0);
        const ratio = gl.width / gl.clientWidth;
        done(places.map((at) => {
          const { x, y } = api.map.project(at);
          const { data } = pixels.getImageData(Math.round((x - 3) * ratio), Math.round((y - 3) * ratio), Math.round(6 * ratio), Math.round(6 * ratio));
          let red = 0;
          let green = 0;
          for (let i = 0; i < data.length; i += 4) {
            const [r, g, b] = data.subarray(i, i + 3);
            red = Math.max(red, r - Math.max(g, b)); // the background is white
            green = Math.max(green, g - Math.max(r, b));
          }
          return red > 200 ? "selected" : red > 80 ? "hover" : green > 200 ? "covered" : "plain";
        }));
      };
      const timer = setTimeout(read, 5_000);
      api.map.once("idle", read);
      api.map.triggerRepaint();
    });
  });
  const at = (place) => page.evaluate((p) => {
    const { map } = document.querySelector("map0-viewer").api;
    const box = map.getCanvas().getBoundingClientRect();
    const { x, y } = map.project(p);
    return [box.x + x, box.y + y];
  }, place);
  const colours = (...places) => page.evaluate((p) => window.__colours(p), places);
  const tiles = () => page.evaluate(() => window.__tiles());
  const popup = () => page.waitForFunction(() => document.querySelector("map0-viewer").shadowRoot.querySelector(".maplibregl-popup"), null, { timeout: 10_000 });
  const NORTH_WEST = [-15, 5], SOUTH_EAST = [15, -5], TILE_EDGE = [0, 5], UNDER_LID = [-15, -5.5], TWO = [-15, 12], FOUR = [15, -12];
  const away = async () => page.mouse.move(...(await at([0, 17])));

  await page.mouse.move(...(await at([-7, 5])));
  const hovered = await colours(NORTH_WEST, SOUTH_EAST, TWO);
  await away();
  const left = await colours(NORTH_WEST, SOUTH_EAST);
  check(
    "hover.highlight marks the whole feature under the pointer, across tiles, and only while it is there",
    hovered.join() === "hover,hover,plain" && left.join() === "plain,plain",
    JSON.stringify({ hovered, left }),
  );

  await tiles();
  await page.mouse.click(...(await at([-7, 5])));
  await popup();
  await away();
  const clicked = await colours(NORTH_WEST, SOUTH_EAST, TILE_EDGE);
  check(
    "a click highlights the whole feature, not the part in the clicked tile",
    clicked.join() === "selected,selected,plain",
    JSON.stringify(clicked),
  );
  const others = await colours(UNDER_LID, TWO);
  check("…below the layers above its own", others[0] === "covered", others[0]);
  check("…and no other feature, although MapLibre reads their text ids as the same number", others[1] === "plain", others[1]);
  const relaid = await tiles();
  check("…without laying out a tile again", relaid === 0, `${relaid} tiles`);

  const kept = await page.evaluate(async ([a, b]) => {
    const { api } = document.querySelector("map0-viewer");
    api.setBasemap("two");
    await new Promise((done) => api.map.once("style.load", done));
    const switched = await window.__colours([a, b]);
    api.map.jumpTo({ center: b, zoom: 5 });
    const zoomed = await window.__colours([b]);
    api.map.jumpTo({ center: [0, 0], zoom: 3 });
    await window.__colours([a]);
    return { switched, zoomed };
  }, [NORTH_WEST, SOUTH_EAST]);
  check(
    "the highlight survives a basemap switch and a change of zoom",
    kept.switched.join() === "selected,selected" && kept.zoomed.join() === "selected",
    JSON.stringify(kept),
  );

  /* two features with one id: marking it would mark both */
  await page.mouse.click(...(await at([-7, -12])));
  await away();
  const shared = await colours([-15, -12], FOUR, NORTH_WEST);
  check(
    "a feature whose id is not its own is highlighted alone, by a copy",
    shared.join() === "selected,plain,plain",
    JSON.stringify(shared),
  );
  await page.evaluate(() => document.querySelector("map0-viewer").api.clearHighlight());
  const cleared = await colours([-15, -12], NORTH_WEST);
  check("clearHighlight() takes it off", cleared.join() === "plain,plain", JSON.stringify(cleared));
  check("no console errors while highlighting", noise.length === 0, noise.join(" | "));

  /* the file goes through a protocol of map0's: a failure has to arrive as before */
  const failed = await page.evaluate(async () => {
    const { api } = document.querySelector("map0-viewer");
    const from = window.__events.length;
    const id = await api.addLayer({ type: "geojson", id: "gone", title: "Gone", data: "/data/gone.geojson" });
    const seen = [];
    api.layers.all.find((l) => l.def.id === id).status.subscribe((s) => seen.push(s), { immediate: true });
    for (let i = 0; i < 100 && !seen.includes("error"); i++) await new Promise((r) => setTimeout(r, 50));
    return { failed: seen.includes("error"), message: window.__events.slice(from).find((e) => e.type === "map0:error")?.detail };
  });
  check(
    "a GeoJSON URL that fails puts its layer in error and names the URL",
    failed.failed && /data\/gone\.geojson.*404/.test(failed.message ?? ""),
    JSON.stringify(failed),
  );
  await page.close();
}

/**
 * A host page's search function (`searchProvider`, see `?hostsearch` in the
 * page above) in map0's search box. `viewport` null: a phone, driven by taps.
 */
async function hostSearch(ctx, viewport) {
  const phone = viewport === null;
  const tag = phone ? " (phone)" : "";
  const noise = [];
  const page = await ctx.newPage();
  watchConsole(page, noise);
  await page.goto(`${BASE}/smoke.html?hostsearch=1${phone ? "&mobile=1" : ""}`, { waitUntil: "domcontentloaded" });
  await ready(page);
  const field = page.locator("map0-viewer input[type=search]");
  const options = () => page.locator("map0-viewer [role=option]");
  const press = (locator) => (phone ? locator.tap() : locator.click());
  /** the events since the last call, as "search:<id>,clear" */
  const events = () =>
    page.evaluate(() => window.__searchEvents.splice(0).map((e) => e.type + (e.value ? `:${e.value.id}` : "")).join(","));
  /** features in map0's highlight — the location marker after a pick */
  const pins = () =>
    page.evaluate(async () => {
      const source = document.querySelector("map0-viewer").api.map.getSource("m0s-highlight");
      return source ? (await source.getData()).features.length : 0;
    });
  const focused = () =>
    page.evaluate(() => document.querySelector("map0-viewer").shadowRoot.activeElement?.getAttribute("type") === "search");
  const type = async (text) => {
    await field.pressSequentially(text);
    await options().first().waitFor();
  };

  check(`a search function handed over before the upgrade brings up the box, with no search key in the config${tag}`, (await field.count()) === 1);
  if (phone) {
    const width = await page.evaluate(() => document.querySelector("map0-viewer").shadowRoot.querySelector(".search").getBoundingClientRect().width);
    check("…collapsed to its icon while a panel shares the top row (phone)", width < 50, `${width}px`);
  }
  await press(page.locator("map0-viewer .search-field"));
  await type("kirch");
  const listed = (await options().allTextContents()).map((text) => text.replace(/\s+/g, " ").trim());
  const call = await page.evaluate(() => window.__hostCalls.at(-1));
  check(
    `the box lists the function's results with label and detail${tag}`,
    listed.length === 2 && listed[1].includes("Katastralgemeinde 41010"),
    JSON.stringify(listed),
  );
  check(
    `the function gets the query, the limit and a live abort signal${tag}`,
    call?.query === "kirch" && call.limit === 8 && call.aborted === false,
    JSON.stringify(call),
  );

  if (phone) await press(options().nth(1));
  else {
    await field.press("ArrowDown");
    await field.press("Enter");
  }
  check(`picking hands the page its value with map0:search${tag}`, (await events()) === "search:41010");
  check(
    `…closes the list, keeps the text and marks the place${tag}`,
    (await options().count()) === 0 && (await field.inputValue()) === "kirch" && (await pins()) === 1,
  );
  const zoomed = await page
    .waitForFunction(() => {
      const { map } = document.querySelector("map0-viewer").api;
      const c = map.getCenter();
      return !map.isMoving() && Math.abs(c.lng - 14.12) < 0.01 && Math.abs(c.lat - 47.905) < 0.01;
    }, null, { timeout: 10_000 })
    .then(() => true, () => false);
  check(`…and zooms to its bounding box${tag}`, zoomed);

  const clear = page.locator("map0-viewer .search-clear");
  check(`the field shows its ✕ button${tag}`, ((await clear.boundingBox())?.width ?? 0) > 0);
  await press(clear);
  check(`the ✕ button empties the field and sends map0:searchclear once${tag}`, (await events()) === "clear" && (await field.inputValue()) === "");
  check(`…takes the marker off the map and keeps the focus in the field${tag}`, (await pins()) === 0 && (await focused()));
  check(`…and goes itself${tag}`, (await clear.count()) === 0);

  if (!phone) {
    await type("41010");
    await field.press("Escape");
    const first = { options: await options().count(), text: await field.inputValue(), events: await events() };
    check("Escape closes the list first and keeps the text", first.options === 0 && first.text === "41010" && first.events === "", JSON.stringify(first));
    await field.press("Escape");
    check("a second Escape empties the field and sends map0:searchclear", (await field.inputValue()) === "" && (await events()) === "clear");
    await field.press("Escape");
    check("a third Escape leaves the field, without another clear", !(await focused()) && (await events()) === "");

    await page.locator("map0-viewer .search-field").click();
    await type("kirch");
    await field.press("Enter");
    await field.fill("");
    const deleted = await events();
    check("deleting the text after a pick is a clear, and the marker goes", deleted === "search:40909,clear" && (await pins()) === 0, deleted);

    await page.evaluate(async () => {
      const viewer = document.querySelector("map0-viewer");
      const restarted = new Promise((r) => viewer.addEventListener("map0:ready", r, { once: true }));
      viewer.reload();
      await restarted;
    });
    check("the function outlives reload()", (await field.count()) === 1);
    await page.evaluate(async () => {
      const viewer = document.querySelector("map0-viewer");
      viewer.searchProvider = null;
      await viewer.updateComplete;
    });
    check("without the function, and no search key in the config, the box goes", (await field.count()) === 0);
  }
  check(`no console errors around the host search${tag}`, noise.length === 0, noise.join(" | "));
  await page.close();
}

try {
  /* ---------------------------------------------------------------- happy path */
  const noise = [];
  const warnings = [];
  const page = await context.newPage();
  watchConsole(page, noise, warnings);
  await page.goto(`${BASE}/smoke.html`, { waitUntil: "domcontentloaded" });

  check(
    "element registers from the built bundle",
    await page
      .waitForFunction(() => !!customElements.get("map0-viewer"), { timeout: 20_000 })
      .then(() => true)
      .catch(() => false),
  );

  const isReady = await ready(page)
    .then(() => true)
    .catch(() => false);
  check("map0:ready fires and layers mount", isReady);

  if (isReady) {
    /* R1 — the config order is the z-order, top of the list on top of the map */
    const order = await page.evaluate(() => {
      const api = document.querySelector("map0-viewer").api;
      const style = api.map.getStyle().layers.map((l) => l.id);
      const at = (id) =>
        Math.min(...api.layers.all.find((a) => a.def.id === id).layerIds.map((l) => style.indexOf(l)));
      return {
        state: api.layers.state.value.map((l) => l.id),
        top: at("top"),
        bottom: at("bottom"),
      };
    });
    check(
      "layer state is emitted top-most first",
      JSON.stringify(order.state) === JSON.stringify(["top", "bottom"]),
      order.state.join(" → "),
    );
    check(
      "first configured layer is drawn last (on top)",
      order.top > order.bottom && order.bottom >= 0,
      `top@${order.top} bottom@${order.bottom}`,
    );

    /* the same question asked of MapLibre's render tree: hits come back
       top-most first, so the first one at the centre must be the top layer */
    const hits = await page.evaluate(async () => {
      const api = document.querySelector("map0-viewer").api;
      await new Promise((r) => (api.map.loaded() ? r() : api.map.once("idle", r)));
      const point = api.map.project([0, 0]);
      return api.map.queryRenderedFeatures(point).map((f) => f.layer.id);
    });
    const owner = (mapLayerId) => (mapLayerId.includes("bottom") ? "bottom" : "top");
    check(
      "the top layer wins the hit test at the map centre",
      hits.length > 0 && owner(hits[0]) === "top",
      hits.join(", ") || "no features rendered",
    );

    /* F5.1 — a click on the map answers with an anchored popup at this width */
    await page.mouse.click(320, 200);
    const popup = await page
      .waitForFunction(
        () => {
          const sr = document.querySelector("map0-viewer").shadowRoot;
          const el = sr.querySelector(".maplibregl-popup");
          return el && /Top square/.test(el.textContent) ? { sheet: !!sr.querySelector(".sheet") } : null;
        },
        { timeout: 15_000 },
      )
      .then((h) => h.jsonValue())
      .catch(() => null);
    check(
      "a click opens an anchored popup with the feature's attributes (640px wide)",
      popup !== null && popup.sheet === false,
      popup ? JSON.stringify(popup) : "no popup",
    );
    if (popup) {
      await page.evaluate(() =>
        document.querySelector("map0-viewer").shadowRoot.querySelector(".maplibregl-popup-close-button").click(),
      );
      check(
        "closing it clears the selection highlight",
        await page.evaluate(() => {
          const el = document.querySelector("map0-viewer");
          return !el.shadowRoot.querySelector(".maplibregl-popup") && window.__highlighted() === 0;
        }),
      );
    }

    /* R1 — a layer added at runtime goes on top of the map, and heads the panel */
    const added = await page.evaluate(async () => {
      const el = document.querySelector("map0-viewer");
      const id = await el.api.addLayer({
        type: "geojson",
        title: "Added",
        data: { type: "Point", coordinates: [0, 0] },
        style: [{ type: "circle", paint: { "circle-color": "#00ff00", "circle-radius": 8 } }],
      });
      await el.updateComplete;
      const style = el.api.map.getStyle().layers.map((l) => l.id);
      const indices = (layerId) =>
        el.api.layers.all.find((a) => a.def.id === layerId).layerIds.map((l) => style.indexOf(l));
      return {
        id,
        first: el.api.layers.state.value[0]?.id,
        onTop: Math.min(...indices(id)) > Math.max(...indices("top"), ...indices("bottom")),
        tocFirst: el.shadowRoot.querySelector(".layer-title")?.textContent.trim(),
      };
    });
    check("a runtime-added layer is mounted above the configured tree", added.onTop === true);
    check(
      "and heads both the layer state and the panel",
      added.first === added.id && added.tocFirst === "Added",
      `state[0]=${added.first}, panel[0]=${added.tocFirst}`,
    );

    /* crs — a document in a projected CRS is reprojected to WGS84 before the source gets it */
    const projected = await page.evaluate(async () => {
      const el = document.querySelector("map0-viewer");
      const id = await el.api.addLayer({
        type: "geojson",
        title: "Projected",
        crs: "EPSG:3857",
        data: { type: "Point", coordinates: [1822000, 6141000] }, // Vienna, in metres
      });
      if (!id) return null;
      const adapter = el.api.layers.all.find((a) => a.def.id === id);
      const coordinates = el.api.map.getSource(adapter.sourceIds[0])?.serialize?.().data?.coordinates;
      return { coordinates, bounds: await adapter.bounds() };
    });
    const lngLat = projected?.coordinates ?? [];
    check(
      "a geojson layer with crs is reprojected to WGS84 on load",
      Math.abs(lngLat[0] - 16.37) < 0.05 && Math.abs(lngLat[1] - 48.25) < 0.05,
      JSON.stringify(projected),
    );

    /* F3.2 — GeoJSON by URL: the same call the dialog's GeoJSON kind makes, then
       zoom-to-layer, which for a URL layer means fetching the file for its bounds */
    const byUrl = await page.evaluate(async () => {
      const el = document.querySelector("map0-viewer");
      const id = await el.api.addLayer({ type: "geojson", title: "By URL", data: "/data/vienna.geojson" });
      if (!id) return null;
      const zoomed = await el.api.zoomToLayer(id);
      if (el.api.map.isMoving()) await new Promise((r) => el.api.map.once("moveend", r));
      const c = el.api.map.getCenter();
      const row = el.api.layers.state.value.find((l) => l.id === id);
      return { id, zoomed, center: [c.lng, c.lat], title: row?.title, userAdded: row?.userAdded };
    });
    check(
      "a geojson layer added by URL mounts and zooms to its extent",
      byUrl?.zoomed === true &&
        byUrl.userAdded === true &&
        Math.abs(byUrl.center[0] - 16.366) < 0.02 &&
        Math.abs(byUrl.center[1] - 48.21) < 0.02,
      JSON.stringify(byUrl),
    );

    /* F3.2 — files dropped on the viewer: a GeoJSON export in a projected CRS
       (legacy crs member, as QGIS writes it) and a KML track with a line style.
       Dispatched as real DragEvents on the host, which is where the zone listens. */
    const dropped = await page.evaluate(async () => {
      const el = document.querySelector("map0-viewer");
      const geojson = JSON.stringify({
        type: "FeatureCollection",
        crs: { type: "name", properties: { name: "urn:ogc:def:crs:EPSG::3857" } },
        features: [
          { type: "Feature", properties: { n: 1 }, geometry: { type: "Point", coordinates: [1822000, 6141000] } },
        ],
      });
      const kml =
        '<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>' +
        '<Style id="s"><LineStyle><color>ff0000ff</color><width>4</width></LineStyle></Style>' +
        '<Placemark><name>Ring</name><styleUrl>#s</styleUrl><LineString><coordinates>' +
        "16.36,48.20,0 16.38,48.21,0</coordinates></LineString></Placemark></Document></kml>";
      const dt = new DataTransfer();
      dt.items.add(new File([geojson], "Vienna 3857.geojson", { type: "application/geo+json" }));
      dt.items.add(new File([kml], "ring.kml", { type: "application/vnd.google-earth.kml+xml" }));
      const fire = (type) =>
        el.dispatchEvent(
          new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, composed: true }),
        );
      fire("dragenter");
      const claimed = !fire("dragover"); // preventDefault() → the browser allows the drop
      await el.updateComplete;
      const overlay = !!el.shadowRoot.querySelector(".drop-zone");
      fire("drop");
      const titles = await new Promise((resolve) => {
        const t0 = Date.now();
        const poll = () => {
          const now = el.api.layers.state.value.filter((l) => l.userAdded).map((l) => l.title);
          if ((now.includes("Vienna 3857") && now.includes("ring")) || Date.now() - t0 > 20_000) resolve(now);
          else setTimeout(poll, 50);
        };
        poll();
      });
      await el.updateComplete;
      if (el.api.map.isMoving()) await new Promise((r) => el.api.map.once("moveend", r));
      const adapter = (title) => el.api.layers.all.find((a) => a.def.title === title);
      const pointSource = el.api.map.getSource(adapter("Vienna 3857")?.sourceIds[0])?.serialize?.();
      const c = el.api.map.getCenter();
      return {
        claimed,
        overlay,
        overlayGone: !el.shadowRoot.querySelector(".drop-zone"),
        titles,
        point: pointSource?.data?.features?.[0]?.geometry?.coordinates,
        kmlProps: adapter("ring")?.def.data?.features?.[0]?.properties,
        kmlLineColor: adapter("ring")?.def.style?.["line-color"],
        center: [c.lng, c.lat],
        shareUrl: el.api.getShareUrl(),
      };
    });
    check(
      "a file drag over the viewer is claimed and shows the drop zone, gone after the drop",
      dropped.claimed && dropped.overlay && dropped.overlayGone,
      JSON.stringify({ claimed: dropped.claimed, overlay: dropped.overlay, gone: dropped.overlayGone }),
    );
    check(
      "each dropped file becomes a layer named after it",
      dropped.titles.includes("Vienna 3857") && dropped.titles.includes("ring"),
      dropped.titles.join(", "),
    );
    check(
      "a dropped GeoJSON export with a legacy crs member is reprojected to WGS84",
      Math.abs((dropped.point?.[0] ?? 0) - 16.37) < 0.05 && Math.abs((dropped.point?.[1] ?? 0) - 48.25) < 0.05,
      JSON.stringify(dropped.point),
    );
    check(
      "a dropped KML keeps its name and line style (togeojson chunk loaded from the bundle)",
      dropped.kmlProps?.name === "Ring" &&
        dropped.kmlProps?.stroke === "#ff0000" &&
        JSON.stringify(dropped.kmlLineColor) === JSON.stringify(["coalesce", ["get", "stroke"], "#0e7490"]),
      JSON.stringify({ props: dropped.kmlProps, line: dropped.kmlLineColor }),
    );
    check(
      "the map fits what was dropped",
      Math.abs(dropped.center[0] - 16.37) < 0.05 && Math.abs(dropped.center[1] - 48.22) < 0.05,
      JSON.stringify(dropped.center),
    );
    /* F3.5 — the share link carries the layer added by URL, not the dropped files */
    const shared = (() => {
      const raw = /map0=([^&]+)/.exec(dropped.shareUrl ?? "")?.[1];
      if (!raw) return null;
      const bin = atob(raw.replaceAll("-", "+").replaceAll("_", "/"));
      return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0))));
    })();
    const sharedTitles = (shared?.u ?? []).map((l) => l.title);
    check(
      "the share link carries the URL layer but not the dropped files",
      sharedTitles.includes("By URL") && !sharedTitles.includes("ring") && !sharedTitles.includes("Vienna 3857"),
      sharedTitles.join(", ") || "no user layers in the share state",
    );

    /* F3.2 — the dialog itself, driven like a user would: its GeoJSON kind must
       take a relative URL (the field is type=text on purpose — the browser's own
       url validation would refuse "/data/…" before we ever saw it), report a URL
       the policy refuses in place, and close once the layer is in */
    const viaDialog = await (async () => {
      /* the <map0-add-layer> host has no box of its own (it renders into the
         viewer's shadow tree) — the visible thing is its .dialog */
      await page.locator("map0-viewer .add-btn").click();
      const dialog = page.locator("map0-viewer map0-add-layer .dialog");
      await dialog.waitFor({ state: "visible", timeout: 20_000 });
      await dialog.locator('[role=radio]:has-text("GeoJSON")').click();
      const urlField = dialog.locator("input[inputmode=url]");
      await urlField.fill("ftp://e.org/x.geojson");
      await urlField.press("Enter");
      const refused = (await dialog.locator(".dialog-error").textContent({ timeout: 5_000 })).trim();
      await urlField.fill("/data/vienna.geojson");
      await urlField.press("Enter");
      const outcome = await page.evaluate(
        () =>
          new Promise((resolve) => {
            const el = document.querySelector("map0-viewer");
            const t0 = Date.now();
            const poll = () => {
              const row = el.api.layers.state.value.find((l) => l.title === "vienna");
              const open = !!el.shadowRoot.querySelector("map0-add-layer");
              if ((row && !open) || Date.now() - t0 > 20_000) {
                resolve({ added: !!row, closed: !open, userAdded: row?.userAdded ?? null });
              } else setTimeout(poll, 50);
            };
            poll();
          }),
      );
      return { refused, ...outcome };
    })().catch((e) => ({ refused: "", added: false, closed: false, error: String(e).slice(0, 200) }));
    check(
      "the dialog refuses a URL the config policy refuses, in place",
      /unsupported URL scheme "ftp:"/.test(viaDialog.refused),
      viaDialog.refused || viaDialog.error || "no error shown",
    );
    check(
      "the dialog's GeoJSON kind adds a relative URL as a layer named after the file, then closes",
      viaDialog.added && viaDialog.closed && viaDialog.userAdded === true,
      JSON.stringify(viaDialog),
    );

    /* R2 — remove from the DOM and put it back: the element must come back alive */
    const reconnected = await page.evaluate(async () => {
      const el = document.querySelector("map0-viewer");
      const host = document.getElementById("host");
      /* the F3.2 checks left share state in the hash; a reconnect would restore the
         URL-added layer from it (correctly) and this check counts configured layers */
      history.replaceState(null, "", location.pathname + location.search);
      el.remove();
      const tornDown = el.api === undefined;
      window.__events.length = 0;
      host.appendChild(el);
      const alive = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), 30_000);
        el.addEventListener(
          "map0:ready",
          () => {
            clearTimeout(timer);
            resolve(true);
          },
          { once: true },
        );
      });
      return { tornDown, alive, layers: el.api?.layers.state.value.length ?? 0 };
    });
    check("disconnect tears the core down", reconnected.tornDown);
    check(
      "reconnect re-initializes the viewer",
      reconnected.alive && reconnected.layers === 2,
      `${reconnected.layers} layers`,
    );

    /* R12 — the nastier variant: removed while a reload was already scheduled,
       so the re-init lands on a detached element. It must stay armable. */
    const racedReload = await page.evaluate(async () => {
      const el = document.querySelector("map0-viewer");
      const host = document.getElementById("host");
      el.reload(); // tears down now, re-inits after the next update…
      el.remove(); // …which happens with the element out of the DOM
      await new Promise((r) => setTimeout(r, 100));
      const alive = new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), 30_000);
        el.addEventListener("map0:ready", () => (clearTimeout(timer), resolve(true)), { once: true });
      });
      host.appendChild(el);
      return { alive: await alive, layers: el.api?.layers.state.value.length ?? 0 };
    });
    check(
      "a disconnect during a reload leaves the element armable",
      racedReload.alive && racedReload.layers === 2,
      `${racedReload.layers} layers`,
    );
  }

  /* C5 — the config carries a key this version does not know */
  check(
    "an unknown config key warns and the map opens anyway",
    isReady && warnings.some((w) => w.includes("unknown key") && w.includes("futureKey")),
    warnings.filter((w) => w.includes("unknown key")).join(" | ") || "no warning logged",
  );

  check("no console errors on the happy path", noise.length === 0, noise.join(" | "));

  /* ------------------------------------------- a higher-priority config source */
  const srcNoise = [];
  const srcPage = await context.newPage();
  watchConsole(srcPage, srcNoise);
  await srcPage.goto(`${BASE}/smoke.html?src=1`, { waitUntil: "domcontentloaded" });
  const srcReady = await ready(srcPage)
    .then(() => true)
    .catch(() => false);
  check("a viewer starts from config-src", srcReady);
  if (srcReady) {
    /* F3.2 — allowAdd: false gates the drop zone like the dialog: no overlay, no claim, no layer */
    const ignored = await srcPage.evaluate(async () => {
      const el = document.querySelector("map0-viewer");
      const before = el.api.layers.state.value.length;
      const dt = new DataTransfer();
      dt.items.add(new File(['{"type":"Point","coordinates":[16,48]}'], "x.geojson"));
      const fire = (type) =>
        el.dispatchEvent(
          new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, composed: true }),
        );
      fire("dragenter");
      const claimed = !fire("dragover");
      await el.updateComplete;
      const overlay = !!el.shadowRoot.querySelector(".drop-zone");
      fire("drop");
      await new Promise((r) => setTimeout(r, 500));
      return { claimed, overlay, added: el.api.layers.state.value.length - before };
    });
    check(
      "a viewer with allowAdd: false ignores dropped files",
      !ignored.claimed && !ignored.overlay && ignored.added === 0,
      JSON.stringify(ignored),
    );
  }
  if (srcReady) {
    const swapped = await srcPage.evaluate(async () => {
      const el = document.querySelector("map0-viewer");
      const before = el.api.config.layers.map((l) => l.id);
      const ready = new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), 30_000);
        el.addEventListener("map0:ready", () => (clearTimeout(timer), resolve(true)), { once: true });
      });
      el.config = window.__config; // first time this property is set: still a change
      return { before, reloaded: await ready, after: el.api?.config.layers.map((l) => l.id) ?? [] };
    });
    check(
      "assigning `config` over it reloads the map",
      swapped.reloaded && JSON.stringify(swapped.after) === JSON.stringify(["top", "bottom"]),
      `${swapped.before.join(",")} → ${swapped.after.join(",")}`,
    );
  }
  check("no console errors when the config source changes", srcNoise.length === 0, srcNoise.join(" | "));

  /* ---------------------------------------- phone: feature info as a bottom sheet */
  const phone = await browser.newContext({
    viewport: { width: 375, height: 812 },
    hasTouch: true,
    isMobile: true,
  });
  const phoneNoise = [];
  const phonePage = await phone.newPage();
  watchConsole(phonePage, phoneNoise);
  await phonePage.goto(`${BASE}/smoke.html?mobile=1`, { waitUntil: "domcontentloaded" });
  const phoneReady = await ready(phonePage)
    .then(() => true)
    .catch(() => false);
  check("the viewer starts in a 375px wide host", phoneReady);
  if (phoneReady) {
    /** the sheet, as the tests need to see it; null while there is none */
    const sheetState = () =>
      phonePage.evaluate(() => {
        const el = document.querySelector("map0-viewer");
        const sr = el.shadowRoot;
        const sheet = sr.querySelector(".sheet");
        if (!sheet) return null;
        const host = el.getBoundingClientRect();
        const box = sheet.getBoundingClientRect();
        return {
          role: sheet.getAttribute("role"),
          label: sheet.getAttribute("aria-label"),
          text: sheet.textContent.replace(/\s+/g, " ").trim(),
          expanded: sheet.hasAttribute("data-expanded"),
          share: box.height / host.height,
          bottom: Math.round(host.bottom - box.bottom),
          popup: !!sr.querySelector(".maplibregl-popup"),
          focusInside: sheet.contains(sr.activeElement),
        };
      });
    /** sheet present (and done sliding in) or gone */
    const waitForSheet = (present) =>
      phonePage
        .waitForFunction(
          (want) => {
            const sheet = document.querySelector("map0-viewer").shadowRoot.querySelector(".sheet");
            return want ? !!sheet && sheet.getAnimations().length === 0 : !sheet;
          },
          present,
          { timeout: 15_000 },
        )
        .then(() => true)
        .catch(() => false);

    /* both squares must be on screen before the tap — the hit test is what is being asked */
    await phonePage.evaluate(async () => {
      const api = document.querySelector("map0-viewer").api;
      await new Promise((r) => (api.map.loaded() ? r() : api.map.once("idle", r)));
    });
    await phonePage.touchscreen.tap(187, 406);
    const sheet = (await waitForSheet(true)) ? await sheetState() : null;
    /* on failure, say what the page did instead */
    const why = sheet
      ? ""
      : JSON.stringify(
          await phonePage.evaluate(() => {
            const el = document.querySelector("map0-viewer");
            const point = el.api.map.project([0, 0]);
            return {
              hostWidth: el.getBoundingClientRect().width,
              narrow: el._narrow,
              popup: !!el.shadowRoot.querySelector(".maplibregl-popup"),
              hits: el.api.map.queryRenderedFeatures(point).length,
              centre: [Math.round(point.x), Math.round(point.y)],
            };
          }),
        );
    check("a tap opens a bottom sheet instead of a popup (F5.5)", sheet !== null && sheet.popup === false, why);
    if (sheet) {
      check(
        "it is a dialog named after the layers, showing the same feature attributes",
        sheet.role === "dialog" &&
          sheet.label === "Top, Bottom" &&
          /Top square/.test(sheet.text) &&
          /Bottom square/.test(sheet.text),
        `role=${sheet.role} label=${sheet.label}`,
      );
      check(
        "docked at the bottom, leaving most of the map free",
        sheet.bottom === 0 && sheet.share > 0.3 && sheet.share < 0.6 && !sheet.expanded,
        `${Math.round(sheet.share * 100)}% of the map, ${sheet.bottom}px from the bottom`,
      );
      check("focus moved into the sheet", sheet.focusInside);

      /* the handle grows it, the map above stays visible */
      const handle = await phonePage
        .locator(".sheet-handle")
        .boundingBox()
        .catch(() => null);
      let expanded = null;
      if (handle) {
        await phonePage.touchscreen.tap(handle.x + handle.width / 2, handle.y + handle.height / 2);
        await phonePage.waitForTimeout(400);
        expanded = await sheetState();
      }
      check(
        "tapping the handle expands it to about 90%",
        expanded?.expanded === true && expanded.share > 0.8 && expanded.share < 0.95,
        expanded ? `${Math.round(expanded.share * 100)}%` : "no handle",
      );
      check(
        "its touch targets are at least 44px",
        handle !== null && handle.height >= 44,
        handle ? `handle ${Math.round(handle.height)}px` : "",
      );

      await phonePage.keyboard.press("Escape");
      const closed = await waitForSheet(false);
      const after = closed
        ? await phonePage.evaluate(() => {
            const el = document.querySelector("map0-viewer");
            return {
              highlight: window.__highlighted(),
              focusOnMap: el.shadowRoot.activeElement === el.api.map.getCanvas(),
            };
          })
        : null;
      check(
        "Escape closes it, clears the highlight and returns focus to the map",
        closed && after.highlight === 0 && after.focusOnMap,
        after ? JSON.stringify(after) : "sheet still open",
      );

      /* a tap on empty map (the squares are ~57px wide at z3) puts the next one away */
      await phonePage.touchscreen.tap(187, 406);
      const reopened = await waitForSheet(true);
      await phonePage.touchscreen.tap(340, 406);
      check("a tap beside the features closes the sheet", reopened && (await waitForSheet(false)));
    }
  }
  check("no console errors on the phone", phoneNoise.length === 0, phoneNoise.join(" | "));
  await phone.close();

  /* Ordinary count attributes and generated clusters must remain distinct in the renderer. */
  const clusterNoise = [];
  const clusterPage = await context.newPage();
  watchConsole(clusterPage, clusterNoise);
  await clusterPage.goto(`${BASE}/smoke.html`, { waitUntil: "domcontentloaded" });
  await clusterPage.waitForFunction(() => !!document.querySelector("map0-viewer")?.api);
  await clusterPage.evaluate(() => {
    const viewer = document.querySelector("map0-viewer");
    viewer.config = {
      version: 1,
      map: { center: [10, 0], zoom: 3 },
      i18n: { locale: "en" },
      basemaps: [{ type: "empty", title: "None" }],
      controls: { layerSwitcher: false }, search: { enabled: false }, permalink: false,
      layers: [{
        id: "review-counts", type: "geojson", title: "Counts", cluster: true,
        hover: { content: "{{name}}: {{point_count}}" },
        data: {
          type: "FeatureCollection",
          features: [
            { type: "Feature", properties: { name: "Survey", point_count: 5 }, geometry: { type: "Point", coordinates: [0, 0] } },
            { type: "Feature", properties: { name: "A" }, geometry: { type: "Point", coordinates: [20, 0] } },
            { type: "Feature", properties: { name: "B" }, geometry: { type: "Point", coordinates: [20.001, 0] } },
          ],
        },
      }],
    };
  });
  await clusterPage.waitForFunction(() => {
    const api = document.querySelector("map0-viewer")?.api;
    return api?.config.layers[0]?.id === "review-counts" && api.map.loaded();
  });
  const countHits = await clusterPage.evaluate(() => {
    const { map } = document.querySelector("map0-viewer").api;
    const rect = map.getCanvas().getBoundingClientRect();
    const point = coords => {
      const p = map.project(coords);
      return { x: rect.x + p.x, y: rect.y + p.y };
    };
    return {
      plain: point([0, 0]),
      layers: map.queryRenderedFeatures(map.project([0, 0])).map(f => f.layer.id),
    };
  });
  check("a point_count attribute renders as an ordinary point even with clustering enabled",
    countHits.layers.includes("m0l-review-counts-circle") && !countHits.layers.includes("m0l-review-counts-cluster"));
  await clusterPage.mouse.move(countHits.plain.x, countHits.plain.y);
  const ordinaryHover = await clusterPage.waitForFunction(() =>
    document.querySelector("map0-viewer").shadowRoot.querySelector(".hover-tip")?.textContent.trim() === "Survey: 5",
  ).then(() => true).catch(() => false);
  check("ordinary count attributes use the configured hover template", ordinaryHover);
  await clusterPage.mouse.click(countHits.plain.x, countHits.plain.y);
  const ordinaryPopup = await clusterPage.waitForFunction(() =>
    document.querySelector("map0-viewer").shadowRoot.querySelector(".maplibregl-popup")?.textContent.includes("Survey"),
  ).then(() => true).catch(() => false);
  check("ordinary count attributes remain available in feature popups", ordinaryPopup);
  await clusterPage.evaluate(() => {
    document.querySelector("map0-viewer").shadowRoot.querySelector(".maplibregl-popup-close-button").click();
  });
  await clusterPage.waitForFunction(() => !document.querySelector("map0-viewer").api.map.isMoving());
  const clusterPoint = await clusterPage.evaluate(() => {
    const { map } = document.querySelector("map0-viewer").api;
    const rect = map.getCanvas().getBoundingClientRect();
    const p = map.project([20, 0]);
    return { x: rect.x + p.x, y: rect.y + p.y };
  });
  await clusterPage.mouse.move(clusterPoint.x, clusterPoint.y);
  const clusterHover = await clusterPage.waitForFunction(() =>
    document.querySelector("map0-viewer").shadowRoot.querySelector(".hover-tip")?.textContent.trim() === "2 features",
  ).then(() => true).catch(() => false);
  check("generated clusters still show their aggregate count", clusterHover,
    await clusterPage.evaluate(() => document.querySelector("map0-viewer").shadowRoot.querySelector(".hover-tip")?.textContent.trim() ?? "no tooltip"));
  await clusterPage.mouse.click(clusterPoint.x, clusterPoint.y);
  const expandedCluster = await clusterPage.waitForFunction(() =>
    document.querySelector("map0-viewer").api.map.getZoom() > 3.5,
  ).then(() => true).catch(() => false);
  check("clicking a generated cluster still zooms in", expandedCluster);
  check("no console errors while displaying ordinary counts and clusters", clusterNoise.length === 0, clusterNoise.join(" | "));
  await clusterPage.close();

  /* A host filter on a clustered layer acts on the source, before the clustering:
     bubbles and counts follow it, and a point it lets through is drawn instead of
     staying inside a bubble the filter hid. The source is added anew for that, so
     the style layers have to come back where they were. */
  const filterNoise = [];
  const filterPage = await context.newPage();
  watchConsole(filterPage, filterNoise);
  await filterPage.goto(`${BASE}/smoke.html`, { waitUntil: "domcontentloaded" });
  await filterPage.waitForFunction(() => !!document.querySelector("map0-viewer")?.api);
  await filterPage.evaluate(() => {
    const point = (name, kind, lng) => ({ type: "Feature", properties: { name, kind }, geometry: { type: "Point", coordinates: [lng, 0] } });
    document.querySelector("map0-viewer").config = {
      version: 1,
      map: { center: [10, 0], zoom: 3 },
      basemaps: [{ type: "empty", title: "None" }],
      controls: { layerSwitcher: false }, search: { enabled: false }, permalink: false,
      layers: [
        {
          id: "top", type: "geojson", title: "Top", popup: false,
          data: { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[5, -5], [15, -5], [15, 5], [5, 5], [5, -5]]] } },
        },
        {
          id: "shops", type: "geojson", title: "Shops", cluster: true, popup: false,
          data: {
            type: "FeatureCollection",
            features: [point("A1", "a", 20), point("A2", "a", 20.001), point("B1", "b", 20.002), point("B2", "b", 0)],
          },
        },
      ],
    };
  });
  await filterPage.waitForFunction(() => {
    const api = document.querySelector("map0-viewer")?.api;
    return api?.config.layers[1]?.id === "shops" && api.map.loaded();
  });
  const shops = () => filterPage.evaluate(() => {
    const { api } = document.querySelector("map0-viewer");
    return new Promise((done) => {
      const read = () => {
        const hits = api.map.queryRenderedFeatures({ layers: ["m0l-shops-cluster", "m0l-shops-circle"] });
        const of = (suffix, key) => [...new Set(hits.filter((f) => f.layer.id.endsWith(suffix)).map((f) => f.properties[key]))].sort();
        done({
          bubbles: of("-cluster", "point_count"),
          points: of("-circle", "name"),
          order: api.map.getLayersOrder().filter((id) => id.startsWith("m0l-")).join(" "),
          source: api.map.getStyle().sources["m0s-shops"],
        });
      };
      const timer = setTimeout(read, 5_000);
      api.map.once("idle", () => {
        clearTimeout(timer);
        read();
      });
      api.map.triggerRepaint();
    });
  });
  const filterShops = (filter, options) => filterPage.evaluate(
    ([f, o]) => document.querySelector("map0-viewer").api.layers.setFilter("shops", f, o),
    [filter, options],
  );
  const unfiltered = await shops();
  const onlyA = { ok: await filterShops(["==", ["get", "kind"], "a"]), ...(await shops()) };
  const onlyB = { ok: await filterShops(["==", ["get", "kind"], "b"], { replace: true }), ...(await shops()) };
  check(
    "a filter on a clustered layer is applied before the clustering: the bubble counts what passes",
    JSON.stringify(unfiltered.bubbles) === "[3]" && onlyA.ok && JSON.stringify(onlyA.bubbles) === "[2]" && onlyA.points.length === 0,
    `before ${JSON.stringify([unfiltered.bubbles, unfiltered.points])}, after ${JSON.stringify([onlyA.bubbles, onlyA.points])}`,
  );
  check(
    "…and a point it lets through is drawn, not left inside a hidden bubble",
    onlyB.ok && onlyB.bubbles.length === 0 && JSON.stringify(onlyB.points) === '["B1","B2"]',
    JSON.stringify([onlyB.bubbles, onlyB.points]),
  );
  check(
    "the source keeps its clustering and carries the filter, the style layers are back in their places",
    onlyB.source.cluster === true && JSON.stringify(onlyB.source.filter) === '["==",["get","kind"],"b"]' && onlyB.order === unfiltered.order,
    `${onlyB.order} — ${JSON.stringify({ ...onlyB.source, data: "…" })}`,
  );
  const quietSoFar = filterNoise.length === 0;
  const quietDetail = filterNoise.join(" | ");
  /* MapLibre refuses this one and reports it — the layer must come back as it was */
  const refused = { ok: await filterShops(["no-such-operator"]), ...(await shops()) };
  check(
    "a filter MapLibre refuses answers false and leaves the layer as it was",
    refused.ok === false && JSON.stringify(refused.points) === '["B1","B2"]' && refused.order === unfiltered.order,
    JSON.stringify([refused.ok, refused.bubbles, refused.points]),
  );
  const reset = { ok: await filterShops(null), ...(await shops()) };
  check(
    "setFilter(null) clusters all features again",
    reset.ok && JSON.stringify(reset.bubbles) === "[3]" && reset.source.filter === undefined,
    JSON.stringify([reset.bubbles, reset.points]),
  );
  check("no console errors while filtering a clustered layer", quietSoFar, quietDetail);
  await filterPage.close();

  /* The host API on a PMTiles layer: getTile reads a finer zoom level through
     the archive the map already opened (header and directory fetched once), and
     setFilter reaches one style layer by its config id. */
  const hostNoise = [];
  const hostPage = await context.newPage();
  watchConsole(hostPage, hostNoise);
  await hostPage.goto(`${BASE}/smoke.html`, { waitUntil: "domcontentloaded" });
  await hostPage.waitForFunction(() => !!document.querySelector("map0-viewer")?.api);
  archiveRequests.length = 0;
  await hostPage.evaluate(
    ([center]) => {
      const viewer = document.querySelector("map0-viewer");
      viewer.config = {
        version: 1,
        map: { center, zoom: 11 },
        basemaps: [{ type: "empty", title: "None" }],
        controls: { layerSwitcher: false }, search: { enabled: false }, permalink: false,
        layers: [{
          id: "parcels", type: "vector", title: "Parcels", sourceLayer: "parcels", popup: false,
          url: `pmtiles://${location.origin}/tiles/parcels.pmtiles`,
          style: [
            { type: "fill", paint: { "fill-color": "#cccccc", "fill-opacity": 0.5 } },
            { type: "line", id: "selected", filter: ["==", ["get", "number"], -1], paint: { "line-color": "#d6246e", "line-width": 4 } },
          ],
        }],
      };
    },
    [PARCEL_AT],
  );
  await hostPage.waitForFunction(() => {
    const api = document.querySelector("map0-viewer")?.api;
    return api?.config.layers[0]?.id === "parcels" && api.layers.state.value[0]?.status === "ready";
  }, null, { timeout: 30_000 });
  await hostPage.evaluate(() => new Promise((r) => {
    const { map } = document.querySelector("map0-viewer").api;
    if (map.loaded()) r();
    map.once("idle", r);
  }));
  const headerReads = () => archiveRequests.filter((r) => r.startsWith("bytes=0-")).length;
  const drawnBefore = headerReads();
  const tile = await hostPage.evaluate(
    ([lng, lat]) => document.querySelector("map0-viewer").api.layers
      .getTile("parcels", { zoom: 14, lngLat: { lng, lat }, sourceLayer: "parcels", geometry: false })
      .then((t) => ({ z: t.z, numbers: t.features.map((f) => f.properties.number) }))
      .catch((e) => ({ error: String(e) })),
    PARCEL_AT,
  );
  check(
    "getTile reads the finer zoom level of a PMTiles layer",
    tile.z === 14 && JSON.stringify(tile.numbers) === "[17,23]",
    JSON.stringify(tile),
  );
  check(
    "…through the archive the map opened: header and directory fetched once",
    drawnBefore === 1 && headerReads() === 1,
    `${archiveRequests.length} archive requests, ${headerReads()} header reads`,
  );

  const selected = () => hostPage.evaluate(() => {
    const { api } = document.querySelector("map0-viewer");
    const ids = api.layers.all.find((l) => l.def.id === "parcels").layerIds;
    /* an idle map fires no further "idle" by itself: repaint, and never wait forever */
    return new Promise((done) => {
      const read = () => done({
        selected: api.map.queryRenderedFeatures({ layers: [ids[1]] }).length,
        fill: api.map.queryRenderedFeatures({ layers: [ids[0]] }).length,
      });
      const timer = setTimeout(read, 5_000);
      api.map.once("idle", () => {
        clearTimeout(timer);
        read();
      });
      api.map.triggerRepaint();
    });
  });
  const setFilter = (filter, options) => hostPage.evaluate(
    ([f, o]) => document.querySelector("map0-viewer").api.layers.setFilter("parcels", f, o),
    [filter, options],
  );
  const initially = await selected();
  const applied = await setFilter(["==", ["get", "number"], 17], { styleLayer: "selected", replace: true });
  const afterSelect = await selected();
  const restored = await setFilter(null, { styleLayer: "selected" });
  const afterReset = await selected();
  check(
    "setFilter outlines a parcel on one named style layer and leaves the others alone",
    initially.selected === 0 && applied && afterSelect.selected > 0 && afterSelect.fill === initially.fill,
    `before ${JSON.stringify(initially)}, after ${JSON.stringify(afterSelect)}`,
  );
  check("setFilter(null) restores the configured filter", restored && afterReset.selected === 0, JSON.stringify(afterReset));
  check(
    "setFilter answers false for a style layer id the layer does not have",
    (await setFilter(["==", ["get", "number"], 17], { styleLayer: "typo" })) === false,
  );
  check("no console errors while reading tiles and filtering", hostNoise.length === 0, hostNoise.join(" | "));
  await hostPage.close();

  await featureState(context);
  await featureHighlight(context);

  /* A host page's own search (searchProvider): its results in map0's box, its
     value back with map0:search, and every way of emptying the field told
     with map0:searchclear. */
  await hostSearch(context, { width: 800, height: 600 });
  /* the same on a phone, where the search shares the top row and starts collapsed */
  const searchPhone = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });
  await hostSearch(searchPhone, null);
  await searchPhone.close();

  /* map0 pins the worker URL (maplibre-worker.ts) and so replaces the one MapLibre
     builds; without the version a dist/ copied over an older one starts the worker
     the browser still has cached */
  check(
    "MapLibre's worker is requested with its version, so an upgrade does not start a cached one",
    workerRequests.length > 0 && workerRequests.every((url) => /[?&]v=\d+\.\d+\.\d+/.test(url)),
    [...new Set(workerRequests)].join(", "),
  );

  /* ------------------------------------------- layer tree (F2.3, F2.7) */
  const tocNoise = [];
  const tocPage = await context.newPage();
  watchConsole(tocPage, tocNoise);
  await tocPage.goto(`${BASE}/smoke.html`, { waitUntil: "domcontentloaded" });
  await tocPage.waitForFunction(() => !!document.querySelector("map0-viewer")?.api);
  await tocPage.evaluate(() => {
    const layer = (id, title) => ({ id, title, type: "geojson", data: { type: "FeatureCollection", features: [] } });
    document.querySelector("map0-viewer").config = {
      version: 1,
      map: { center: [0, 0], zoom: 3 },
      i18n: { locale: "en" },
      basemaps: [{ type: "empty", title: "None" }],
      permalink: false,
      controls: { layerSwitcher: { open: true, filter: true } },
      layers: [
        { type: "group", title: "Imagery", exclusive: true, children: [layer("ortho", "Orthophoto"), layer("relief", "Relief"), layer("hist", "Historic map")] },
        { type: "group", title: "Environment", children: [layer("parks", "Parks"), layer("noise", "Straßenlärm")] },
      ],
    };
  });
  const tocReady = await tocPage
    .waitForFunction(() => document.querySelector("map0-viewer")?.api?.layers.state.value.length === 5, undefined, { timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  check("a viewer with groups and a radio group starts", tocReady);
  if (tocReady) {
    const on = () =>
      tocPage.evaluate(() =>
        document.querySelector("map0-viewer").api.layers.state.value.filter((l) => l.visible).map((l) => l.id).join(","),
      );
    const settled = (want) =>
      tocPage
        .waitForFunction(
          (want) =>
            document.querySelector("map0-viewer").api.layers.state.value.filter((l) => l.visible).map((l) => l.id).join(",") === want,
          want,
          { timeout: 5_000 },
        )
        .then(() => true)
        .catch(() => false);
    const radios = tocPage.locator('map0-viewer [role="radiogroup"] input[type="radio"]');
    check(
      "an exclusive group shows radios, its first layer on (F2.3)",
      (await radios.count()) === 3 && (await on()) === "ortho,parks,noise",
      await on(),
    );
    await tocPage.locator("map0-viewer label", { hasText: "Relief" }).click();
    check("picking another radio switches the first one off", await settled("relief,parks,noise"), await on());
    await radios.nth(1).press("ArrowDown");
    check("arrow keys move the choice like any radio group", await settled("hist,parks,noise"), await on());

    const groupBox = (title) => tocPage.locator(`map0-viewer .group-header input[aria-label$=": ${title}"]`);
    await groupBox("Environment").click();
    check("the group box switches every layer of the group off", await settled("hist"), await on());
    await groupBox("Environment").click();
    check("and on again", await settled("hist,parks,noise"), await on());
    await groupBox("Imagery").click();
    check("a radio group's box switches the group off entirely", await settled("parks,noise"), await on());
    await tocPage.evaluate(() => document.querySelector("map0-viewer").api.layers.setVisibility("relief", true));
    check(
      "the API obeys the radio group too, and the box shows it",
      (await settled("relief,parks,noise")) && (await groupBox("Imagery").isChecked()),
      await on(),
    );

    const filter = tocPage.locator("map0-viewer .toc-filter input");
    const rows = tocPage.locator("map0-viewer .layer-row");
    await filter.fill("strassen");
    const hit = await tocPage.locator("map0-viewer .layer-row mark").allTextContents();
    check(
      "the filter keeps the matching layer, ignoring case and ß (F2.7)",
      (await rows.count()) === 1 && hit.join("|") === "Straßen",
      `${await rows.count()} rows, marks ${hit.join("|")}`,
    );
    await filter.fill("par");
    await groupBox("Environment").click();
    check(
      "filtered, the group box switches only the layers on show",
      (await settled("relief,noise")) && (await rows.count()) === 1,
      await on(),
    );
    await groupBox("Environment").click();
    await settled("relief,parks,noise");
    await filter.fill("imagery");
    check("a group title match keeps the whole group", (await rows.count()) === 3, `${await rows.count()} rows`);
    await filter.fill("nothing like it");
    const empty = await tocPage.locator('map0-viewer .toc-empty[role="status"]').textContent().catch(() => null);
    check("no match says so", (await rows.count()) === 0 && empty === "No layer matches the filter", String(empty));
    await filter.press("Escape");
    check(
      "Escape clears the filter",
      (await filter.inputValue()) === "" && (await rows.count()) === 5,
      `"${await filter.inputValue()}", ${await rows.count()} rows`,
    );
  }
  check("no console errors in the layer tree", tocNoise.length === 0, tocNoise.join(" | "));
  await tocPage.close();

  /* ------------------------------------- panel layout, every corner pair */
  /* The layer panel and the legend dock to the corner their `position`
     names, the measure bar keeps clear of both. Every pair of corners, at
     four widths: nothing may cover anything else. */
  const layoutNoise = [];
  const layoutPage = await context.newPage();
  watchConsole(layoutPage, layoutNoise);
  await layoutPage.goto(`${BASE}/smoke.html`, { waitUntil: "domcontentloaded" });
  await layoutPage.waitForFunction(() => !!document.querySelector("map0-viewer")?.api);
  const CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"];
  /* twelve layers with legend entries — enough to fill both panels */
  const layoutLayers = Array.from({ length: 12 }, (_, i) => ({
    ...square("#888888", `l${i}`, `Layer ${i + 1}`),
    legend: [{ label: `Layer ${i + 1}`, color: "#888888" }],
  }));
  /** what covers what — panels, measure bar, map chrome — for one pair of corners */
  const layoutOverlaps = async (toc, legend, open) => {
    await layoutPage.evaluate((config) => void (document.querySelector("map0-viewer").config = config), {
      version: 1,
      i18n: { locale: "en" },
      map: { center: [10, 2], zoom: 4 },
      basemaps: [{ type: "empty", id: "a", title: "Plain" }, { type: "empty", id: "b", title: "Blank" }],
      search: { provider: "photon" },
      permalink: false,
      controls: { geolocate: false, fullscreen: false, layerSwitcher: { position: toc, open }, legend: { position: legend, open } },
      layers: layoutLayers,
    });
    /* the old viewer stays in the DOM until the new config has mounted */
    await layoutPage.waitForFunction(
      ({ toc, legend }) => {
        const el = document.querySelector("map0-viewer");
        const c = el.api?.config.controls;
        return (
          c?.layerSwitcher && c.layerSwitcher.position === toc && c.legend && c.legend.position === legend &&
          el.api.layers.state.value.length === 12 &&
          !!el.shadowRoot.querySelector(".toc") && !!el.shadowRoot.querySelector(".legend")
        );
      },
      { toc, legend },
      { timeout: 20_000 },
    );
    await layoutPage.evaluate(() =>
      document.querySelector("map0-viewer").shadowRoot.querySelector('button[aria-label="Measure"]').click(),
    );
    await layoutPage.waitForFunction(
      () => !!document.querySelector("map0-viewer").shadowRoot.querySelector(".measure-bar"),
      undefined,
      { timeout: 20_000 },
    );
    return layoutPage.evaluate(async () => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const sr = document.querySelector("map0-viewer").shadowRoot;
      /* the search field animates its width when a panel takes its row (0.16s);
         a full-width phone panel meets it mid-way, so measure it at rest */
      await Promise.all((sr.querySelector(".search")?.getAnimations() ?? []).map((a) => a.finished.catch(() => {})));
      const box = (sel) => sr.querySelector(sel)?.getBoundingClientRect() ?? null;
      const hit = (a, b) => a && b && a.width > 0 && b.width > 0 &&
        a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
      const r = {
        toc: box(".toc"), legend: box(".legend"), bar: box(".measure-bar"), search: box(".search"),
        basemaps: box(".basemaps"), controls: box(".maplibregl-ctrl-top-left"), scale: box(".maplibregl-ctrl-scale"),
        attribution: box(".maplibregl-ctrl-attrib"),
      };
      const bad = [];
      for (const [a, against] of [
        ["toc", ["legend", "bar", "search", "basemaps", "controls", "scale", "attribution"]],
        ["legend", ["bar", "search", "basemaps", "controls", "scale", "attribution"]],
        ["bar", ["basemaps", "scale", "attribution"]],
      ]) {
        if (!r[a]) bad.push(`no ${a}`);
        for (const b of against) if (hit(r[a], r[b])) bad.push(`${a}×${b}`);
      }
      return bad;
    });
  };
  /* 680px: the search field and a 300px legend docked top-right once overlapped there */
  for (const [width, height, opens] of [[900, 560, [true]], [680, 520, [true]], [600, 500, [true]], [375, 667, [true, false]]]) {
    await layoutPage.evaluate(([w, h]) => {
      const host = document.querySelector("#host");
      host.style.width = `${w}px`;
      host.style.height = `${h}px`;
    }, [width, height]);
    const failures = [];
    for (const open of opens) for (const toc of CORNERS) for (const legend of CORNERS) {
      const bad = await layoutOverlaps(toc, legend, open).catch((e) => [String(e.message ?? e).split("\n")[0]]);
      if (bad.length > 0) failures.push(`${open ? "open" : "closed"} toc ${toc}, legend ${legend}: ${bad.join(" ")}`);
    }
    check(
      `at ${width}px, no panel covers another for any pair of corners, measuring included`,
      failures.length === 0,
      failures.slice(0, 3).join(" | "),
    );
  }
  check("no console errors while moving the panels around", layoutNoise.length === 0, layoutNoise.join(" | "));
  await layoutPage.close();

  await layerStatus(context);

  await reviewRegressions(context, BASE, check, watchConsole);

  /* ------------------------------------------------------------ invalid config */
  const errNoise = [];
  const errPage = await context.newPage();
  watchConsole(errPage, errNoise);
  await errPage.goto(`${BASE}/smoke.html?invalid=1`, { waitUntil: "domcontentloaded" });
  const panel = await errPage
    .waitForFunction(
      () =>
        !!document.querySelector("map0-viewer")?.shadowRoot?.querySelector(".error-panel") &&
        window.__events.some((e) => e.type === "map0:error"),
      { timeout: 20_000 },
    )
    .then(() => true)
    .catch(() => false);
  check("an invalid config renders the error panel and emits map0:error", panel);
  check("no console errors on the error path", errNoise.length === 0, errNoise.join(" | "));
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) {
  console.error(`smoke test failed: ${failed.map((f) => f.name).join(", ")}`);
  process.exitCode = 1;
}
