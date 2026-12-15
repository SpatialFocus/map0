# 09 — Engineering Notes

> For people working **on** map0, not with it. Everything here was learned by building the thing:
> the rules that keep the architecture intact, the traps in MapLibre and in real SDI services, and
> how to verify a change. User-facing behaviour belongs in [04-configuration.md](04-configuration.md).

## 1. Working on map0

```bash
pnpm install
pnpm dev                        # demo site on :5173 — /demos is where the work shows up
pnpm typecheck                  # tsc --build across all packages, strict
pnpm test                       # Vitest (pure logic only, no DOM/network)
pnpm build && pnpm smoke        # browser smoke test on the BUILT bundle, network-free (CI runs it)
pnpm build && pnpm size         # library bundle + the size budget
pnpm demo:standalone            # build + copy dist next to the standalone demo page
pnpm build:npm                  # assemble the publishable `map0` package, types included (§release)
pnpm build:check                # bundle the map0-check CLI (packages/check/dist) — then:
node packages/check/bin/map0-check.js <service url> --layer <name>   # probe a live OGC service as map0 would
node e2e/verify-check-tarball.mjs packages/check/map0-check-<v>.tgz  # the packed CLI: install, run, probe a fixture WMS (§release)
node e2e/verify-types.mjs       # type-check a fresh consumer against the packed tarball (§release)
node e2e/verify-bundler.mjs     # a Vite app takes the packed tarball in: build + dev server (§3.1)
pnpm release                    # the whole release: version, changelog, verify, publish (§release)
node e2e/verify-demos.mjs       # every demo page, headless, with screenshots
node e2e/verify-demos.mjs wms   # …or one
node e2e/verify-configurator.mjs  # the configurator page, driven through its element API (docs/12)
```

The loop that catches the most: change something → `pnpm typecheck` → look at it in the browser →
`node e2e/verify-demos.mjs`. Unit tests cover URL building, templates, merging, projections — the
parts that are pure functions. Everything involving MapLibre, the DOM or a live service is verified
in a real browser instead, because that is where it actually breaks.

### Verification is not optional here

Three of the worst bugs in this repo's history looked fine in the dev server and were broken in the
built bundle, or vice versa (§4.3, §4.4). When touching the build, the element lifecycle or a
service adapter, check **both** paths: the dev server (`/demos/*`) and the built bundle
(`/demos/standalone.html` after `pnpm demo:standalone`).

### Release — the `map0` npm package

`packages/map0` is the publishable viewer package: **`map0-viewer`** on npm, containing the prebuilt
bundle (no dependencies, MapLibre included). The second publishable package is **`map0-check`**
(`packages/check`), the service-checking CLI: one Node bundle built by `pnpm build:check`
(Vite SSR build of `src/cli.ts` with `@map0/core` and `@map0/schema` compiled in, tree-shaken with
`moduleSideEffects: false` so MapLibre and the other browser-only dependencies of core fall out;
ogc-client is its single runtime dependency). It is versioned in lockstep with the viewer —
`bump-version-refs.mjs` moves its `package.json` version, and the release builds it, packs it and
runs `e2e/verify-check-tarball.mjs` on the tarball (npm-installs it into a scratch project, runs
`--version`, `--help` and a full probe against a WMS served from the script, offline; CI does the
same). Publishing it is still a manual step after the viewer's release:
`npm publish packages/check/map0-check-<version>.tgz --access public` — the verified tarball, not a
fresh pack. The folder keeps the product name, the package cannot:
npm's typosquatting heuristic rejects the unscoped `map0` as too similar to `mcp1`, `hapi`, `tap`
and `tape` — short names are normalised (`0` reads as *o*) and compared by edit distance, and the
check is server-side only, so `npm pack`/`--dry-run` will not warn you. The name is unregistered but
unavailable; only npm support can release it. Scoped names skip the check entirely, which is why the
`map0` org is reserved for the day `@map0/core` and `@map0/react` become separate installs. The
`@map0/*` workspace packages stay `private` until then, so a stray `pnpm publish -r` cannot leak
them (`map0-check` is deliberately not private — it is meant to be installed).

The release is one command, run from a clean `main` (release-it + `@release-it/conventional-changelog`,
configured in `packages/map0/.release-it.json`; `scripts/release.mjs` runs it in `packages/map0` —
that package.json carries the published version, the root one is a private 0.0.0 — and feeds it a
`GITHUB_TOKEN` from the gh CLI's keyring login):

```bash
pnpm release                     # add --dry-run to watch without touching anything
```

What it does, in order — any failing step aborts before anything is public:

1. gate: `pnpm typecheck` + `pnpm test`;
2. proposes the bump from the conventional commits since the last tag (`fix:` → patch,
   `feat:` → minor, `BREAKING CHANGE` → major — confirm or override interactively) and writes the
   new section into `CHANGELOG.md`;
3. `scripts/bump-version-refs.mjs` moves the CDN/prose version references in both READMEs and the
   standalone demo page — reference counts are asserted, a reworded sentence fails the release;
4. `pnpm build:npm` (bundle without sourcemaps, bundled declarations, regenerated notices) and
   `npm pack`;
5. `e2e/verify-tarball.mjs` — the folder-is-the-unit gate, see below — `e2e/verify-types.mjs`,
   the types gate, and `e2e/verify-bundler.mjs`, the bundler gate (§3.1);
6. `npm publish` (the account has 2FA at auth-and-writes — release-it prompts for the OTP;
   npm versions are immutable, an unpublish is only possible within 72 h and burns the name for 24 h);
7. release commit + annotated tag `v<version>`, push, and a **GitHub release** with the changelog
   section as notes and the verified `.tgz` attached as asset.

Changelog fine print: issue references in commit messages only count as `GH-<n>` — with the default
`#<n>` prefix the parser turned a `#333` grey and the `#dem` URL fragment in commit bodies into
dead issue links. The initial CHANGELOG.md was backfilled from the tag history with the same preset
(2026-08-19), as were the GitHub releases for v0.0.1–v0.0.5.

Two things a release has to get right, both of which fail *silently* if it does not:

- **The folder is the unit.** `dist/` ships `map0.js`, its lazy chunks and MapLibre's files
  side by side (§4.4). Verify the **packed tarball**, not `packages/ui/dist` — automated in
  `e2e/verify-tarball.mjs` (hook step 5, or by hand: `node e2e/verify-tarball.mjs <tgz>`): it
  unpacks the tarball over `site/public/standalone/`, loads `/demos/standalone.html` (which
  then exercises exactly the files a consumer gets) and asserts rendered **vector-tile** features —
  a missing worker file still paints raster layers — plus the COG config, because the COG decoder
  is a lazy chunk and lazy-chunk resolution is what regresses between dev server and bundle.
  The script hands the archive to `tar` on stdin and runs it inside the target folder: Git for
  Windows puts MSYS's GNU tar first on PATH, which reads `C:` as a remote host and mangles a
  relative path's backslashes, so no path may reach tar at all.
- **Third-party notices are an obligation.** `scripts/build-npm.mjs` reads the build's sourcemaps to
  find every package compiled into the bundle and reproduces each licence in full. A new bundled
  dependency whose npm tarball ships no licence text (pmtiles, today) **fails the build** until its
  text is added under `scripts/third-party/` and registered in `FALLBACK_LICENSES`. Do not silence
  this check.

Ownership: an unscoped package belongs to whoever publishes it first — the personal account that
ran `npm publish`, not the org. Add a second owner (`npm owner add <user> map0-viewer`) so the name
does not depend on one person's account.

#### The types are bundled, not emitted

`pnpm build:types` (`scripts/build-types.mjs`, part of `build:npm`) publishes three declaration files.
`dist/map0-types.d.ts` is a dts-bundle-generator bundle of `packages/ui/src/public.ts` — the schema
and the type-only surface both entries share — with `@map0/core` and `@map0/schema` inlined: the
per-package trees `tsc --build` emits never leave the repo, and only what `public.ts` exports is
exported. `dist/map0.d.ts` and `dist/map0-ssr.d.ts` are thin: TypeScript's own declaration emit of
`index.ts` and `ssr.ts`, every import pointed at `./map0-types.js`. Shared rather than inlined twice
because `Map0Api` reaches classes with private members, which TypeScript compares by declaration —
an app importing both `map0-viewer` and `map0-viewer/ssr` would otherwise meet two incompatible
`Map0Api`s and two `HTMLElementTagNameMap` entries for one tag. The element is published as an
interface over `HTMLElement` (`packages/ui/src/element.ts`, which the Lit class `implements`), so
`lit` stays out of the type graph; the two imports that remain, `geojson` (a dependency of the
package) and `maplibre-gl` (an optional peer, for `api.map`), are an allowlist in the script — any
other import fails the build. `node e2e/verify-types.mjs [tgz]` is the gate: it `npm install`s the
packed tarball into a scratch project — once with `maplibre-gl`, once without — and runs
`tsc --strict` on a consumer under `bundler` and `nodenext` resolution, plus a negative control that
has to fail.

The surface itself is interfaces, not the classes behind it: `packages/core/src/api.ts` declares
`Map0Layers`, `Map0Basemaps`, `Map0Events` and `LayerHandle` (plus `ReadonlySignal` in
signals.ts), `Map0Core` is typed with them, and `LayerManager`, `BasemapManager`, `Emitter`,
`Signal` and `SourceAdapter` `implement` them — a member missing from the interface is a compile
error in the class. What the interfaces leave out (`emit`, `mountAll`, the adapter registry, every
private field) is not promised and can change without a major version. `build-types.mjs` fails on
any `declare class` in the bundle, so a class cannot leak back in through a new `Map0Api` member; the
negative control in `verify-types.mjs` checks that `api.events.emit` and writing `state.value` do
not compile for a consumer.

#### The CDN release is the npm release

`npm publish` *is* the CDN release: jsDelivr and unpkg mirror the tarball at
`…/npm/map0-viewer@<version>/dist/map0.js` — versioned, immutable, `Access-Control-Allow-Origin: *`.
Verified cross-origin against 0.0.1 from a foreign page: the entry, every lazy chunk **and**
`maplibre-gl-worker.mjs` load from the CDN, 12,849 vector-tile features on screen, no console errors.

What makes that work is MapLibre v6 handling the cross-origin worker itself: a same-origin `Worker`
is a hard browser rule, so it wraps the absolute worker URL in a one-line blob module
(`import "<url>"`) and starts *that*. The docs read as if `WORKER_URL` had to be configured for a
CDN — it does not, as long as the files answer with CORS. Do not "fix" this with a self-hosted worker
copy; it only recreates the folder-unit problem the bundle already solves.

The docs name **jsDelivr** first and unpkg as the alternative: unpkg is the better-known name from a
decade of tutorials, but jsDelivr is multi-CDN with documented failover, a purge API and mainland
China coverage. Both are verified, so the choice is reversible for anyone copying a snippet.

Two things `/standalone/` on map0.net is **not**: versioned, and immutable. It is the demo artefact,
rebuilt and overwritten by every `pnpm build:site`, `max-age=3600`. `access-control-allow-origin: *`
in `site/public/staticwebapp.config.json` makes it *loadable* from a foreign page, which is a
convenience for anyone copying from the demo, not a distribution channel — a redeploy changes the
chunk hashes while a consumer's browser still holds the cached entry, and the entry then imports
chunks that no longer exist. Anyone embedding for real gets a pinned CDN URL. Building a versioned
`/v<x.y.z>/` path here would mean materialising every supported version at site-build time, because
an Azure SWA deploy replaces the whole site — which is exactly the service jsDelivr performs for
free.

## 2. Invariants

Break one of these and something breaks quietly, usually only in production builds.

1. **The element must not import values from `@map0/core`.** Only `import type` (erased at build
   time) plus value imports from `@map0/schema`. One value import pulls MapLibre into the entry
   chunk and undoes the 31 KB page tier. The engine arrives through `loadEngine()`.
2. **One import site per heavy dependency.** Every `import()` statement becomes its own chunk, so a
   library imported dynamically from two modules ships twice. `core/src/ogc.ts` is the only place
   that loads ogc-client; proj4 goes through `loadProj4()`.
3. **Everything rendered as HTML is sanitised.** Popup templates come from CMS fields, GetFeatureInfo
   HTML comes from third-party services. `popup.ts` owns DOMPurify; property values are escaped when
   the template is rendered *and* the result is sanitised before it touches the DOM.
4. **The config is data, never code.** No `eval`, no expression language. The template syntax is a
   closed mustache subset on purpose.
5. **Config order is z-order, top of the list first** (F2.1). The layer tree is the single source of
   truth; groups exist only in the TOC. MapLibre appends every new layer on top, so core mounts the
   tree **bottom-up** (`drawOrder()`) — and sequentially, never in parallel, or the stack is a race.
   Everything that reads the stack (TOC, legend, hit test) uses `stackOrder()`: runtime-added layers
   first, then the configured tree.
6. **Overlays survive style changes.** `map.setStyle()` drops runtime sources and layers, so the
   basemap manager re-injects them via `transformStyle` — including the highlight source and the
   current projection. Anything added to the map outside an adapter needs to be in that set.
7. **Services that cannot serve EPSG:3857 are out of scope** (D-02), and the client should say so
   rather than render an empty layer.

## 3. Field notes: MapLibre

### 3.1 The worker is a separate file, not part of the bundle

MapLibre v6 ships ESM split into `maplibre-gl.mjs` (main thread) and `maplibre-gl-worker.mjs`; the
worker is spawned from a URL **relative to the bundle**. Up to 6.12 both imported a third file,
`maplibre-gl-shared.mjs`; since 6.13 the worker is self-contained (a stale cached worker crashed the
map after an upgrade, maplibre/maplibre-gl-js#8621) and the shared file ships **empty**, kept only so
copy steps do not fail — it goes away in the next major, and `scripts/maplibre-dist.mjs` copies it
only while it exists. The price is that the worker now carries its own copy of the shared code: the
first-map tier of `pnpm size` grew from ~317 to ~465 KB gz with 6.14 (the page tier is unaffected).
Consequences:

- Bundling MapLibre would ship its code twice (once inside our bundle, once as the file the worker
  needs). We keep `maplibre-gl` external and copy the files in verbatim — next to the entry in
  the library `dist`, next to the hashed chunks in the site's `assets/` (`scripts/maplibre-dist.mjs`).
- In Vite dev, `optimizeDeps.exclude: ["maplibre-gl"]` is required. Pre-bundling rewrites the worker
  URL into `.vite/deps` where it 404s, and the worker then **dies silently**: raster layers still
  render on the main thread while vector tiles and GeoJSON never appear.
- The same failure in a **static build**, and better hidden: the worker URL is assembled at runtime,
  so nothing emits the file for you. If it is missing *and* the host answers unknown paths with
  `index.html` — Vite's default `appType: "spa"`, or an SPA rewrite on the CDN — the worker is handed
  HTML with **status 200**, so there is not even a 404 in the network panel. Hence `appType: "mpa"`
  for the demo site and no `navigationFallback` in `staticwebapp.config.json`.
- Diagnostic: `page.workers()` in Playwright, or the Sources → Threads panel in DevTools. Cheapest
  check after a deploy: request a path that cannot exist and confirm it answers 404, not 200.
- The same failure in **a host's bundler**: a Vite or Nuxt app importing `map0-viewer` puts
  `maplibre-gl.mjs` into one of its own chunks, and the runtime-built URL points next to that chunk.
  So map0 sets the URL itself before the first map — `pinMaplibreWorker()` in
  `packages/core/src/maplibre-worker.ts`, `setWorkerUrl(new URL("./maplibre-gl-worker.mjs",
  import.meta.url).href)`, a literal bundlers follow: Vite's build emits the worker as an asset,
  Vite 8's dep optimizer carries it along in dev (Vite 7's does not). The pin must reach the
  published chunk verbatim: in the source it is marked `@vite-ignore` (the worker does not sit next
  to `src/`, and our build would otherwise rewrite it into `new URL(…, '' + import.meta.url)`, which
  no bundler recognises), and since the library build keeps comments, `copyMaplibreDist` blanks the
  comment out, space for space so the sourcemap stays valid, and fails the build when no chunk
  carries the plain pattern. Not on our dev server (`import.meta.env.DEV`), where the module is
  served from `src/`. Gate: `e2e/verify-bundler.mjs` (CI and release) installs the packed tarball
  into a scratch Vite app and checks that an inline GeoJSON square is drawn after `vite build` and
  on the dev server, pre-bundled and with `optimizeDeps.exclude`. Without the pin the build and the
  pre-bundled run draw nothing (checked once with a tarball whose pin was patched out).

### 3.2 `isStyleLoaded()` is not a readiness signal

It stays false while anything is pending, and `load` waits for the first tile batch, which a slow WMS
can stretch to many seconds. The UI dismisses its loading veil on the first rendered frame after
`style.load`, with a 12 s fallback.

### 3.3 Style URLs need fixing before use

Real style documents contain relative URLs that MapLibre v6 rejects or ignores:

- `sprite: "../sprites/sprite"` → rejected outright ("must be absolute").
- TileJSON with `tiles: ["tile/{z}/{y}/{x}.pbf"]` → not resolved, no tile requests, no error.

`core/src/basemaps.ts` absolutises `sprite`, `glyphs` and `tiles` against the style URL **without**
the `URL` constructor, because that would percent-encode the `{z}` placeholders. TileJSON sources are
fetched and inlined, which also brings the zoom range along and prevents overzoom 404 storms. The
vector overlay adapter uses the same helper — the bug was fixed twice because it appeared in two
places.

### 3.4 Projections and CRS

Rendering is Web Mercator plus globe, full stop. The coordinate readout reprojects numbers for humans
with proj4 (display only) — that is a different problem from reprojecting tiles for a GPU, and
conflating them is how you end up promising something the engine cannot do.

The one place that does reproject data is the `crs` key of geojson and geoparquet layers
(`reproject.ts`): a feature file in a projected CRS is transformed once on load, position by
position, with the same proj4 registry. A bounded CPU pass over a finite array — fine for the file
sizes those layer types are for — and it leaves everything tiled (vector tiles, WMS/WMTS, COG) at
EPSG:3857, where the GPU needs it. GeoParquet reads the CRS from its own metadata; registry codes
use map0's definitions because GDAL's PROJJSON usually omits the datum shift (MGI is ~100 m off
without it), unknown ones go to proj4 as PROJJSON.

## 4. Field notes: OGC services in the wild

### 4.1 Capabilities documents lie

basemap.at advertises five tile hosts, four of which (`maps1`–`maps4.wien.gv.at`) no longer resolve
in DNS. The WMTS adapter probes one real tile per candidate host in parallel and takes the first that
answers — any HTTP response counts, including 404, since that still proves the host is reachable. The
winning origin is cached per capabilities URL so further layers skip the probe.

A silent empty map is the worst possible failure mode; prefer a wasted request over that.

The same probe taught a second lesson: it decides *which host is alive*, so it must race one
candidate **per origin**. Racing every resource link of one host lets the network settle which
*format* the layer uses — a coin flip between runs.

### 4.1b Capabilities order is not preference order

GeoServer/GWC lists `application/vnd.mapbox-vector-tile` **first** for every vector-backed layer,
before `image/png`. Taking `resourceLinks[0]` therefore fed protobuf into a MapLibre `raster`
source: tiles arrive with HTTP 200, image decoding fails, the layer reports an error and shows
nothing. A raster source needs an explicit image-format filter (`isRasterTileFormat`) —
`InfoFormat`/UTFGrid/TileJSON links are equally tempting and equally undecodable.

Vector tiles from such a service are a `vector` layer, not a `wmts` one. GWC even publishes a ready
TileJSON per style (`…/wmts/rest/<layer>/<style>/tilejson/pbf`) whose `tiles` template is already in
XYZ order, so it drops straight into a `vector` layer with `sourceLayer` from `vector_layers[].id`.

### 4.1c Out-of-range tiles are a 400, not an empty picture

GWC restricts a regional layer to per-level row/column ranges (`TileMatrixSetLimits`) and answers
anything outside with **400 TileOutOfRange** — a whole-Austria view of an Austria-sized layer
requested column 32 at z6 where the range starts at 33, and every viewport tile outside the extent
was an error. QGIS is unaffected because it honours the limits; MapLibre has no per-level concept,
but doesn't need one: for a quadtree pyramid the footprint of the *deepest* level's limits lies
within every coarser level's footprint, so one source `bounds` derived from it keeps the tile cover
equal to the server's range at **every** level (verified against all 25 published levels). Two traps
en route:

- The coverage edges sit exactly on tile boundaries, and capabilities coordinates are print-rounded
  (GeoServer emits `2.003750834E7`, ~3 mm off). Without an inset, MapLibre's floor/ceil cover tips
  over into a neighbouring out-of-range tile at the deepest level; `coverageFromLimits` pulls the
  edges in by 1 % of a tile (min 2 cm).
- **`TopLeftCorner` axis order is a coin flip.** One and the same GeoServer document publishes
  `EPSG:900913` as "x y" and `WebMercatorQuad` as "y x" (URN axis rules). Read as-is, the clip
  degenerates to a corner of the world and the layer silently disappears — found live, not in
  review. A real top-left keeps the matrix inside the world square, so the adapter tries both
  readings and keeps the one that fits; anything still degenerate is discarded in favour of the
  WGS84 bbox, because a wrong clip (empty map) is far worse than no clip (wasted 400s).

The zoom range rides along for free: levels missing from the limits are TileOutOfRange territory
too (GWC `zoomStart`/`zoomStop`), so they bound the source's `minzoom`/`maxzoom`.

### 4.2 What Vienna's OGD services actually support

Verified while building the demos, useful as a reference for what "typical" looks like:

- `data.wien.gv.at/daten/geo` sends `Access-Control-Allow-Origin: *` (WMS, WFS).
- GetFeatureInfo offers `application/json` — prefer it, fall back to HTML/GML.
- WFS with `outputFormat=json&srsName=EPSG:4326` gives GeoJSON a `geojson` layer can use directly.
- 375 layers in one capabilities document, so the add-layer dialog needs a filter box.

### 4.3 ogc-client, the good and the sharp edges

[@camptocamp/ogc-client](https://github.com/camptocamp/ogc-client) is the only maintained capabilities
parser for this stack, and it works well — but:

- **Never call `enableFallbackWithoutWorker()`.** It looks like a defensive fallback; in practice its
  handler module can be dropped by dep optimizers and requests then queue forever with no error. The
  library's default worker is base64-inlined and bundler-safe.
- Its optional `ol` / `proj4` peers are only needed by `getOpenLayersTileGrid()`, which map0 never
  calls. They are aliased to `src/stubs/ol-stub.ts` so the build does not pull in OpenLayers.
- **CRS lists are replaced, not inherited.** WMS says a child layer supports its own CRS plus every
  ancestor's; ogc-client keeps only the child's own list when it declares one. GeoServer puts its
  ~6000 CRS (EPSG:3857 among them) on the unnamed root and only the native CRS on each leaf, so
  every leaf looked non-Mercator and the add-layer dialog once flagged all of Vienna's 375 layers.
  `core/capabilities.ts` walks the parsed tree (`endpoint._layers`, which still holds the root)
  and unions the lists top-down; an empty list everywhere stays "probably fine". Both consumers —
  the dialog and the configurator — go through that module (2026-09-22).
- **WMS bounding boxes come back as strings** (the attribute values as parsed); `asBbox` in the same
  module coerces them, WFS/WMTS boxes are already numbers.
- In Vite dev it belongs in `optimizeDeps.include`; otherwise the first dialog open triggers dep
  discovery and reloads the page mid-flow.

### 4.3b Inlining a TileJSON can poison the whole style

The basemap pipeline inlines TileJSON sources (see 05 §field notes: relative `tiles` templates).
The first version copied **every** TileJSON key into the source object — and a TileJSON legally
carries metadata (`tilejson`, `name`, `center`, `description`, …) that the MapLibre style spec does
not allow on a source. MapLibre v6 then refuses the **entire style** ("unknown property"), the map
never fires `style.load`, and the viewer sits behind its loading veil forever. basemap.at's
TileJSONs happened to carry nothing offensive, so this slept until the ICGC contextmaps styles
(COG demo) hit it. Fix in `inlineTileJsonSources`: copy only keys valid for the source *type* —
`minzoom`/`maxzoom`/`bounds`/`attribution` plus `scheme` (vector/raster) or `encoding`
(raster-dem, where `scheme` itself is illegal).

### 4.3c COG layers (maplibre-cog-protocol)

- The adapter calls `getCogMetadata()` **before** `addSource`: it fails fast with a clear message
  (unreachable file, or "projection EPSG:xxxxx is not supported" — the protocol never reprojects),
  and its `bbox` feeds "zoom to layer". The result is cached inside the library, so the protocol
  handler does not fetch the header twice.
- The protocol answers the source `url` with a TileJSON (tiles/bounds/maxzoom from the file
  header); always `tileSize: 256`.
- The ramp legend is derived from the library's `colorScale()` — for discrete ramps the class
  count is recovered by sampling the scale (thresholds are uniform over min–max), so map0 does not
  duplicate the palette tables.
- `color.classes` (explicit values/ranges) renders through the protocol's `setColorFunction()`,
  which is keyed by the **plain COG URL, globally** — and overrides any `#color`/`#dem` fragment on
  that URL. Consequences the adapter handles: registration is refcounted per URL (removing one of
  two layers sharing a file keeps the other rendered; the function is cleared when the last
  unmounts), and two classes-layers on the same URL with different classes log a warning (last one
  wins for both). Not handleable: a classes layer and a ramp/hillshade layer on the *same file*
  — the color function silently wins; documented in 04-configuration instead. In the pixel
  function, `scale`/`offset` are applied manually (the fragment paths do this inside the library;
  the custom path does not), noData/NaN/`Infinity` (the reader's fill value) render transparent,
  and exact `value` matches use a relative epsilon because scale/offset arithmetic is float.
- geotiff.js (plus lerc/pako decoders) rides in the lazy cog chunk — configs without a cog layer
  never load it. `lerc@3` ships no licence text in its tarball → fallback entry in
  `scripts/build-npm.mjs` (same mechanism as pmtiles).
- **Hillshade has no opacity paint property.** `hillshade: …` renders `#dem` (Terrain-RGB) into a
  `raster-dem` source with a `hillshade` layer — and the TOC opacity slider maps to
  `hillshade-exaggeration` (base = the configured exaggeration) because that is the only usable
  intensity knob.
- The demo DEM (`site/public/data/bev-dgm25-grossglockner-3857.tif`, ~3 MB) is a cut of the
  BEV 25 m terrain model (CC BY 4.0): the original `data.bev.gv.at` file is EPSG:31287 **and** its
  server sends no `Access-Control-Allow-Origin`, so it cannot be used in place. Recipe:
  `gdalwarp -of COG -t_srs EPSG:3857 -te <mercator bounds> -tr 36 36 -r bilinear -ot Int16
  -dstnodata -32768 -co COMPRESS=DEFLATE -co PREDICTOR=2 /vsicurl/<url> out.tif`. Pick a nodata
  outside the data range — a COG with **no** declared nodata treats 0 as transparent (protocol
  behaviour), which on a DEM would punch holes at sea level.

### 4.4 The alias that broke coordinates in the built bundle only

The `proj4` → stub alias (added for ogc-client's optional peer) predated the coordinate readout. In
the dev server the alias does not apply, so coordinates worked; in the built bundle proj4 resolved to
a no-op stub and the readout silently produced nothing. Two lessons: package-level build config is
invisible to the dev server, and an alias is a blunt instrument — scope it to the module that needs
it, or drop it when a real dependency arrives.

## 5. Field notes: build and bundler

- **The bundler writes `output.paths` verbatim** (Rollup did, Rolldown does) into every chunk that
  imports the external module, so chunks must sit in the same directory as the entry. A `chunks/` subfolder made
  `./maplibre-gl.mjs` resolve one level too deep — and the standalone demo *looked* fine because it
  silently fell back to the dev sources. Demo pages that test the bundle must not have a fallback.
- **The same bug one level up, in the site build.** Rollup (up to Vite 6) hoisted the imports of an
  entry's dependencies into the entry chunk (`output.hoistTransitiveImports`), externals included, so
  a page whose own code never mentioned MapLibre still carried `import "./maplibre-gl.mjs"`. The configurator
  page's entry was emitted at `assets/configurator/` (its input key was `configurator/index`) and
  404'd on that import in production — the whole module graph, so no element at all — while `pnpm
  dev` and the configurator smoke check, both on the unbundled sources, stayed green. The site's entry
  keys are flat now (`configurator-index`), and `copyMaplibreDist` refuses a bundle that emits a
  MapLibre-importing chunk outside the directory it copies into, so the next variant fails in CI.
  Rolldown (Vite 8) does not hoist (`hoistTransitiveImports` is "not implemented yet"), so the
  configurator entry no longer imports MapLibre at all. Keys and guard stay: the chunk layout is the
  bundler's to choose, and the guard was checked to still fire under Rolldown.
- **The entry is not a facade any more.** Rollup emitted `map0.js` as a small re-export shim in front
  of the real chunk, because the lazy chunks import our shared code. Rolldown puts the element's code
  into `map0.js` itself and moves Lit into a chunk of its own (`decorate-*.js`), so the page tier is
  still four files but without the extra request.
- **Chunk names come from module names**, which is why `popup-*.js` and `add-layer-dialog-*.js` are
  readable. For an `index` module Rolldown takes the directory name instead: core is `src-*.js` (as
  are the hyparquet chunks), geotiff and PMTiles are `esm-*.js`, proj4 is `lib-*.js`, ogc-client is
  `dist-*.js`. `scripts/check-size.mjs` reads what is inside from the sourcemaps.
- **Rolldown emits a facade for an ineffective dynamic import.** An `import()` of a module that
  already sits in a static chunk (the `INEFFECTIVE_DYNAMIC_IMPORT` warnings: `basemaps.ts`,
  `bbox.ts`, `adapters/vector.ts`) becomes a 50-byte `export { … } from "./src-*.js"` chunk, one tiny
  request on first use, where Rollup referenced the chunk directly. CommonJS interop helpers sit in
  `rolldown-runtime-*.js` (deferred: geotiff, ogc-client; on the site also Ace).
- **Licence headers stay in the chunks on purpose.** Vite 8 drops legal comments (`@license`,
  `/*!`) whenever it minifies; esbuild under Vite 6 kept them inline. The library and the site build
  both set `output.comments: { legal: true }`, so Lit's, DOMPurify's and jsPDF's headers still ship
  with the code. That is ~0.3 KB gzip of the page tier, mostly Lit's twelve headers.
- **`check-size.mjs` once dropped a static edge** when the same chunk also `import()`ed the same
  file. Under Rolldown the core chunk imports MapLibre both ways, and the whole map tier was
  reported as deferred. The static pattern never matches `import(`, so the filter is gone.
- **Fat optional dependencies are worth stubbing.** jsPDF dynamically imports html2canvas and canvg
  for `doc.html()` and SVG rasterisation, which map0 never calls — ~110 KB gzip that shipped in the
  folder and would only ever be dead weight. Aliased to `src/stubs/pdf-stub.ts`, same trick as
  ogc-client's OpenLayers peers. Note what is *not* stubbed: jsPDF also pulls dompurify, and our
  popup renderer uses that one for real.
- **A detached `<a download>` is unreliable for large blobs.** The PNG export had worked that way for
  months; the multi-megabyte PDF silently did nothing until the anchor was appended to the document
  before clicking. Append, click, remove.
- **Two copies of Lit** produce a console warning and subtle breakage. It happens when a page loads
  both the built bundle and the sources — see `data-client="bundle"` in the standalone demo.
- **Never re-export an external binding from a non-entry chunk.**
  `export { Popup } from "maplibre-gl"` in `core/index.ts` looked harmless and worked in dev; in the
  build Rollup emitted the re-export but dropped the corresponding import, so the chunk referenced an
  undefined name (`Popup is not defined`, only in the bundle). Wrap it in a function that *uses* the
  binding instead — `createPopup()` — and the import survives.
- **Lit's `css` literals are not minified by anybody.** The minifier (esbuild up to Vite 6, Oxc
  since Vite 8) minifies the code around a template literal, never the string inside, so every
  comment and indent in `styles.ts` shipped in
  the page tier — ~3 KB gzip. `scripts/minify-css-literals.mjs` (a pre-transform in the package
  and the site build) strips comments, collapses white space and drops the spaces around `{ } ; , >`;
  it leaves the spaces around `:` alone (`.a :hover` is not `.a:hover`) and fails the build on
  an interpolation. Comment the CSS freely — it costs nothing now.
- **`scripts/maplibre-dist.mjs` resolves `maplibre-gl` through pnpm's `NODE_PATH`.** The root
  package does not depend on MapLibre; under `pnpm run` the hoisted `node_modules/.pnpm/node_modules`
  is on `NODE_PATH` and `require.resolve` finds it there. Calling `vite build --config
  site/vite.config.ts` directly fails with "Cannot find module 'maplibre-gl/dist/maplibre-gl.mjs'"
  unless `NODE_PATH` is set the same way.

### 5.0b The one file on map0.net whose name never changes

Everything the site serves is either content-hashed (`/assets/*`, cached for a year and
`immutable`) or `no-cache` HTML — except the standalone demo's bundle. `/standalone/map0.js` keeps
its name across releases *and* imports content-hashed chunks that a deploy replaces, deleting the
old ones. That combination breaks on its own: a browser holding the previous `map0.js` asks for
chunk names that are now 404, and the demo shows no map at all. Its own note ("run `pnpm
demo:standalone`") then points at the wrong cause.

`staticwebapp.config.json` routes `/standalone/map0.js` and `map0-ssr.js` to `no-cache` and leaves
the hashed chunks around them on a short max-age. Deliberately **not** `immutable` for the chunks,
even though hashed names would allow it: Azure's route patterns are matched top-down, and an entry
that slipped past its exact-path rule would inherit a year of caching — a permanently stale bundle
for returning visitors, fixable only by renaming the file. Short everywhere fails soft; the
bandwidth is one demo page's worth.

**That header does not reach the browser, though**, and the reason is worth knowing before
debugging cache behaviour on this site: Cloudflare's *Browser Cache TTL* (4 h at the time of
writing) acts as a **floor** on everything Cloudflare itself caches, which it decides by file
extension. Measured on one deploy:

| URL | origin sends | client receives | `cf-cache-status` |
| --- | --- | --- | --- |
| `/assets/<hash>.js` | 1 year, `immutable` | unchanged | `HIT` |
| `/standalone/map0.js` | `no-cache` | `max-age=14400` | `REVALIDATED` |
| a page (HTML) | `no-cache` | unchanged | `DYNAMIC` |
| `/standalone/*.mjs`, `/schema/v1.json` | `max-age=3600` / `no-cache` | unchanged | `DYNAMIC` |

So TTLs *below* four hours get raised (3600 and `no-cache` alike), longer ones pass, and anything
Cloudflare does not cache — HTML, `.mjs`, `.json` — passes untouched. `cf-cache-status:
REVALIDATED` is the useful signal that the origin's `no-cache` did arrive: the edge revalidates on
every request, so it never serves a stale bundle. Only the browser-facing header is rewritten.

**Resolved outside this repo:** Cloudflare's Browser Cache TTL is now set to *Respect Existing
Headers* (Caching → Configuration), so the origin is authoritative everywhere — `/assets/*` keeps
its year, the entry keeps its `no-cache`. Changing that setting does not reach objects Cloudflare
has already stored: the old copy kept serving its old header until it was purged (`MISS`, then
`REVALIDATED` — the steady state to expect here). If the setting is ever put back to a fixed TTL,
this breaks again silently, and the repo-side answer would be a versioned path
(`/standalone/<version>/map0.js`), immutable by construction and independent of any dashboard.

### 5.1 Site i18n: two languages from one source, at build time

The site (map0.net) is bilingual without a framework. The English page is the only source:
elements carry `data-i18n="key"` (inner HTML) or `data-i18n-attrs="attr:key"` (attribute values)
and keep their English text inline; one JSON catalogue per page under `site/i18n/de/` supplies the
German. `site/i18n/plugin.ts` emits every built page a second time under `/de/` (and serves `/de/…`
on the fly in dev), sets `<html lang="de">`, rewrites internal page links, injects `hreflang`
pairs, and puts a one-time browser-language redirect on `/` (choice persisted in localStorage by
the topbar switcher — same behaviour as spatial-focus.net's `redirectOn: "root"`). The build warns
about **missing** keys (page stays English there) and **stale** keys (catalogue entries nothing
asks for) — after editing English copy, touch the German catalogue or the build will say so.
Strings that scripts render at runtime (gallery cards, pager, Copy buttons, validator status) key
off `document.documentElement.lang` via `site/lang.ts` instead. The dark/light topbar toggle works
the same way at the other end: an inline chrome script applies the stored choice before first
paint, CSS carries the dark tokens twice (`@media` for the OS default, `:root.dark` for the
explicit choice), and embedded maps follow through the viewer's `theme` attribute.

### 5.2 Site SEO: what the build does for crawlers

Everything a crawler needs is in the emitted HTML — for search engines and for AI systems
(GPTBot, ClaudeBot, PerplexityBot …) alike, and the latter do not run JavaScript. `site/seo/` does
it; the i18n plugin calls `finishPage` for the English and the German variant of every page
(build: on the emitted files in `closeBundle`, after Vite has hashed the assets; dev: on the fly in
`transformIndexHtml`), so every step in there is idempotent:

- **render.ts** — the demo gallery, the prev/next pager, the quick-start snippet (generated from
  the inline JSON of `#quickstart`) and every `<pre data-src>` / `<pre data-lang>` code figure are
  rendered at build time. A `data-src` that points at nothing fails the build. The browser
  (`site/code.ts`) only binds the Copy buttons.
- **head.ts** — `rel=canonical`, Open Graph, Twitter card and schema.org JSON-LD: Organization
  (from the imprint), WebSite, WebPage, SoftwareApplication on the start page (version from
  `packages/map0/package.json`), BreadcrumbList on subpages, FAQPage generated from the
  `<details>` of `#faq`. Demo pages get their description from the registry (`blurb`/`blurbDe`).
- **sitemap.ts / llms.ts** — `sitemap.xml` (both languages, `xhtml:link` alternates, no lastmod:
  the deploy is a shallow checkout), `robots.txt` (allow all, Content Signals, Sitemap line),
  `llms.txt` and `llms-full.txt` (llmstxt.org: a Markdown map of the site, and the full text of
  FAQ, README and every demo with its config, converted from the finished pages).

URLs carry no `.html`: Azure Static Web Apps redirects `/demos/wms.html` to `/demos/wms` anyway, so
links, hreflang, canonical and sitemap all use the short form (`prettyPath`, and `pageForPath` for
the way back). Vite's dev server and `vite preview` resolve `/demos/wms` to the file as well.
`staticwebapp.config.json` redirects the one odd normalisation, `/index` → `/`.

The social image `site/public/og.jpg` (2400×1260, a 1200×630 card at 2×) is a Playwright screenshot
of `site/og/card.html`: the landing basemap with the water bodies, the layer panel and the wordmark over it — `pnpm og` regenerates it after a change to the landing
config or the card. The PNG is committed, so the deploy needs neither a browser nor the live
services; the build references it only if the file exists.

Outside the repo: map0.net sits behind Cloudflare. Its *Managed robots.txt* prepends the Content
Signals Policy text to ours, *AI Crawl Control* decides which AI crawlers get through at all, and
*Markdown for Agents* (Pro plan and up) serves pages as Markdown to clients that send
`Accept: text/markdown`. Check there before trusting a crawler test from the outside — a spoofed
user agent is not a verified bot and tells you nothing about the block list.

## 6. Field notes: component and browser

- **Focus lives in the shadow root.** `document.activeElement` returns the host element, never what
  is focused inside. Read `(node.getRootNode() as ShadowRoot).activeElement`.
- **Constructable stylesheets** carry MapLibre's CSS, adopted at runtime so it stays out of the entry
  chunk. Order matters: it must be *prepended*, or our component styles no longer override it.
- **Container queries, not media queries.** A viewer can sit in a narrow CMS column on a wide screen;
  layout decisions must come from the element's own width. The one width decision made in JS is
  popup vs. bottom sheet (`SHEET_BREAKPOINT` in `map0-viewer.ts`, 640 px): the two are different
  DOM — a MapLibre popup and our own `<map0-bottom-sheet>` — so a `ResizeObserver` on the host
  drives it; the sheet element itself is width-agnostic and only styled. For the same reason core
  emits `featureclick` with empty `results` on a miss: an anchored popup closes itself on any map
  click, a sheet has to be told.
- **`IntersectionObserver` never fires for `display: none`**, which is exactly right: a map in a
  hidden tab stays unloaded until shown, avoiding MapLibre initialising into a zero-size container.
- **Legends must not invent symbols.** A GeoJSON layer without a style gets fill + line + circle
  renderers speculatively (the geometry is unknown until the data arrives), so swatches are derived
  only from a style the author actually wrote.
- **Map text needs glyphs, DOM markers do not.** A symbol layer can only draw text if the basemap
  style provides a glyph source — over a raster basemap it silently renders nothing. Measurement
  labels are therefore `Marker` elements styled with the component's CSS tokens.
- **A modal map interaction must claim the pointer.** While measuring, a click sets a vertex and
  must not also open a feature-info popup underneath it: `core.setInteractionLocked(true)` suspends
  feature info and hover for as long as the interaction owns the map.
- **Window-level keyboard handlers need `composedPath()`.** Inside a shadow root `event.target` is
  retargeted to the host, so a handler cannot tell whether the user is typing in the search box.
  Without that check, Backspace while searching deletes a measurement vertex.
- **Panels dock in flex columns, and three details make that work.** (1) The legend's
  `max-height: 45%` silently became 45% of a 40px wrapper when the bottom-corner panels sat in
  one — they live in the dock itself now, the first carrying `margin-top: auto`. (2) A panel's
  `min-height: auto` includes its scrolling body's full content, so an open panel needs
  `min-height: 0` to give way, while closed panels and headers get `flex-shrink: 0` or they are
  squashed. (3) Two columns plus the search field need ~688px; below that the viewer renders one
  column (`COMPACT_MAX` in the element, `max-width: 687px` in the styles — keep them in step).
  A corner-pair overlap matrix found each of them; it now runs in the smoke test.

## 7. Testing and verification

| Layer | Tool | Covers |
|---|---|---|
| Pure logic | Vitest (`packages/**/*.test.ts`) | URL building, templates, merge rules, projections, permalink codec |
| Whole demos | `e2e/verify-demos.mjs` (Playwright) | every demo page renders, key interactions, **console must stay clean** |
| Built bundle | `e2e/smoke.mjs` (`pnpm smoke`, CI) | element lifecycle, z-order, layer tree, bottom sheet, panel layout for every corner pair, `getTile`/`setFilter`/`setFeatureState` on a PMTiles archive served with Range — network-free |
| Host bundler | `e2e/verify-bundler.mjs` (CI, release) | the packed tarball in a scratch Vite app: `vite build` and dev server draw GeoJSON, so MapLibre's worker came along (§3.1) |
| Pixels | `e2e/visual.mjs` (`pnpm visual`, CI) | ten UI states against committed screenshots per platform (N9) |
| Bundle | `scripts/check-size.mjs` | tier sizes, page-tier budget |
| Docs | `scripts/config-reference.mjs` + `config-reference.test.ts` | `docs/config-reference.md` is generated from `v1.json` (`pnpm docs:reference`); the test fails while the committed page is stale |

Notes on the E2E script:

- It launches **system Chrome** (`channel: "chrome"`), falling back to the bundled shell. The bundled
  headless shell software-renders WebGL, which is too slow for a ~780-layer vector style — symptoms
  look like "the map never finishes loading".
- Console errors fail a demo. Known-broken services get an explicit allow-list (`IGNORED_CONSOLE`),
  so accepting noise is a visible decision rather than a habit.
- Screenshots land in `e2e/shots/` (git-ignored). They are for looking at; the pixel comparison
  lives in `e2e/visual.mjs`, see below.
- The demos run against live services, so a failing run is worth repeating once before believing it.

Notes on the visual regression (`e2e/visual.mjs`):

- **Scenes, not demo pages.** The demos draw live tiles, which change whenever a server re-renders.
  The scenes rebuild the demos' UI states from inline GeoJSON on an `empty` basemap; any request
  to another host fails the scene, so it can only go red because map0 changed.
- **One platform, one set of pictures.** Text and anti-aliasing differ between Windows and Linux,
  so baselines live in `e2e/visual/<process.platform>/`. CI compares `linux`;
  `pnpm visual:linux` produces those in Microsoft's Playwright image, tagged with the installed
  playwright version so the browser build is CI's. Only the bundled Chromium is used — a system
  Chrome renders different pixels.
- **Every glyph from a webfont.** `theme.font` covers map0's own text, but MapLibre's controls and
  the code in the error panel carry their own font stacks and would fall back to whatever the CI
  image has installed. The script forces Inter on every shadow root before the screenshot.
- **Stable means idle.** Reduced motion, `animations: "disabled"`, then `map.once("idle")` after a
  `triggerRepaint()` and two animation frames. A scene whose state waits on a panel also waits until
  its `getAnimations()` are done.
- **Docker gotchas.** pnpm's Windows junctions do not resolve inside Linux, so the container masks
  `/work/node_modules` with an empty volume and installs the script's four dependencies elsewhere,
  linked in as `/node_modules`. `npm install --prefix /` itself fails ("Tracker idealTree already
  exists").
- **A failed CI run uploads `e2e/visual/.out/`** (actual and diff images) as the `visual-diffs`
  artifact. Accepting a change is `--update` on both platforms and a look at every rewritten PNG.
- **Simple-style `line-*` keys draw LineStrings only.** The geojson pipeline filters its line layer
  by geometry type, so a polygon fixture styled `{ "line-color", "fill-opacity": 0 }` shows nothing.
  Outlines need a style layer: `[{ "type": "line", "paint": { … } }]`.

## 8. Where things live

```
packages/schema   types, validation (JSON-path errors), defaults, extends merging;
                  toc.ts — layer-tree helpers for core and ui over the workspace-only
                  subpath @map0/schema/toc, kept out of the published declarations
                  → no dependencies, no DOM, no MapLibre
packages/core     the engine: map creation, basemap manager, source adapters, feature info,
                  highlight, print composition, permalink codec, coordinates, i18n
                  → imports MapLibre; never imports the UI
packages/ui       <map0-viewer>, panels, dialogs, popup rendering, focus trap, styles
                  → imports core lazily (see invariant 1)
packages/check    map0-check, the service-checking CLI (Node): detection, live probes, report
                  → bundles core's capabilities reading, request builders and parsers (§release)
site/             landing page + /demos (one page per topic) + configs and data
site/i18n/        German page catalogues + the build-time translation plugin (§5.1)
site/seo/         what the build does for crawlers: canonical/OG/JSON-LD, static gallery and code
                  figures, sitemap, robots, llms.txt (§5.2)
site/og/          the social card page, photographed into site/public/og.jpg by `pnpm og`
e2e/              headless verification
scripts/          build-adjacent tooling (size budget, release, config reference generator)
```

Adapters implement one interface (`core/src/adapters/types.ts`): mount, visibility, opacity, bounds,
legend, optional `featureInfo`. Adding a source type means adding an adapter and registering it —
that registry is the intended extension point.

## 9. Debugging playbook

| Symptom | Look here first |
|---|---|
| Raster renders, vector tiles and GeoJSON do not | MapLibre worker died — dep pre-bundling in dev, missing worker file or an SPA fallback in a build (§3.1) |
| Layer added, no tile requests at all | relative tile templates in TileJSON (§3.3) |
| Works in `pnpm dev`, broken in the bundle | package-level build config: aliases, externals (§4.4) |
| Works in the bundle, broken in dev | `optimizeDeps` include/exclude (§3.1, §4.3) |
| Capabilities request hangs forever, no error | `enableFallbackWithoutWorker` (§4.3) |
| Map stays empty, tiles 404 or DNS-fail | dead mirror host in capabilities (§4.1) |
| Overlays vanish after switching basemap | something added outside an adapter, missing from `transformStyle` (invariant 6) |
| Console: "Multiple versions of Lit loaded" | page loads both bundle and sources (§5) |
| Page tier over budget in CI | a value import from `@map0/core` crept into the element (invariant 1) |

## 10. Dependency updates (Renovate) and the security policy

`renovate.json` at the root; the Mend Renovate GitHub app runs it (installed once from
<https://github.com/apps/renovate> — a repository setting, nothing in the repo). The rules, and
why:

- **Weekly, grouped.** Everything minor and patch arrives as one PR on Monday (Europe/Vienna).
  A major waits in the Dependency Dashboard issue until someone ticks it there, then comes as a
  PR of its own. A version has to be three days old (`minimumReleaseAge`), which gives a
  compromised release time to be pulled. Lockfile maintenance once a month. Vulnerabilities
  reported by OSV skip the schedule.
- **Why majors wait for a tick, and why the window is the whole Monday.** Renovate keeps at
  most five branches (`branchConcurrentLimit` inherits `prConcurrentLimit`), and a branch
  without a PR counts too. In October 2026 TypeScript 7, Vite 8 and Vitest 5 sat on three of
  the five slots, so every other update showed up as "Rate-Limited" on the dashboard. A
  window of a few hours on Monday morning also left room for only one or two Renovate runs a
  week, so `prHourlyLimit` is off as well (0).
- **Automerge only for dev-dependency patches**, and only after CI is green — which here means
  typecheck, unit tests, the smoke run on the built bundle, the pixel comparison, the size budget
  and the site build. Everything that ships in the bundle (`dependencies`, the MapLibre peer) is
  merged by hand; the PR body says what to look at.
- **Playwright is its own PR and never automerges.** A new Playwright is a new Chromium build,
  and that changes pixels: the visual step stays red until the baselines are refreshed
  (`pnpm build && pnpm visual:linux --update` in Docker, `pnpm visual --update` locally) and
  every rewritten PNG has been looked at. The Docker image tag follows the installed version
  (`scripts/visual-docker.mjs`), so nothing else needs a bump.
- **MapLibre is its own PR too.** Its dist files are copied into `dist` (§3.1), and `maplibre-gl`
  is an optional peer of `map0-viewer`: peer ranges widen on a major instead of bumping
  (`rangeStrategy: widen` for `peerDependencies`), and `node e2e/verify-types.mjs` checks a
  consumer against the packed tarball.
- **pnpm** (the `packageManager` field) by hand: a pnpm minor can change the lockfile.
- **`rangeStrategy: bump`** otherwise: the ranges in package.json follow the lockfile, so what a
  reader sees and what `pnpm install --frozen-lockfile` installs agree.
- **No preview deployment for Renovate PRs:** `deploy-site.yml` skips pull requests opened by
  `renovate[bot]` — every one of them would otherwise get an Azure Static Web Apps environment.
- **PRs open only once the release age is reached** (`prCreation: "not-pending"`). On its own,
  `minimumReleaseAge` only attaches a pending `renovate/stability-days` check to a PR that is
  created immediately; pnpm 12's supply-chain policy (one day by default) then fails
  `pnpm install --frozen-lockfile` in CI for the too-young entry, and the PR sits red until a
  rebase. pnpm's own policy stays at its one-day default: raising it to Renovate's three days
  was tried on 2026-10-19 and makes a fresh resolution fail outright
  (`ERR_PNPM_NO_MATURE_MATCHING_VERSION`) whenever some dependent demands a version younger than
  that, and `pnpm update` refuses to run non-interactively under it.
- **CI runs on every push to `renovate/**`**, and skips the `pull_request` run of those PRs.
  `not-pending` waits for a check on the branch, and Renovate does not count its own
  `renovate/stability-days` as one. Without a CI run before the PR existed it waited the full
  `prNotPendingHours` (25 h). By then the Monday window was over, so the branches sat on the
  dashboard under "Awaiting Schedule": no Renovate PR opened between 2026-10-19 and 2026-10-29.
- **Node in the workflows only as a major.** Renovate reads `node-version: 24` as the dependency
  `node` and would pin it to the latest patch release every week. Minor, patch, pin and bump
  updates of `node` are disabled. The rule matches by `matchDepNames`: Renovate looks up
  `actions/setup-node`'s `node-version` with the packageName `actions/node-versions` (GitHub
  releases), so `matchPackageNames: ["node"]` never matched, and the weekly PR kept coming back
  until 2026-10-29. A new LTS major waits on the dashboard like any other major.
- **A branch that already exists skips the dashboard approval.** Only majors that had no branch
  yet moved to "Pending Approval" when the approval rule came in. The branches Renovate had
  already made for TypeScript 7 and Vite 8 had to be deleted by hand.
- **`engines.node` by hand.** It says which Node a user may run (`>=24` for the workspace,
  `>=22` for `map0-check`). Raising it is a breaking change for `map0-check` users, not a
  dependency update, so Renovate leaves `engines` alone. `@types/node` stays below 23 to match
  `map0-check`'s oldest supported Node. Raise both together.

`SECURITY.md` is the other half of low-effort maintenance: it sends reporters to GitHub's
private vulnerability reporting instead of a public issue. That form exists only once
"Private vulnerability reporting" is switched on under the repository's Settings → Code
security.
