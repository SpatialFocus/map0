# Changelog

Releases of the `map0-viewer` npm package. Generated from the
[conventional commits](https://www.conventionalcommits.org) by `pnpm release` (release-it) —
do not edit by hand.

## [0.6.0](https://github.com/SpatialFocus/map0/compare/v0.5.1...v0.6.0) (2026-12-16)

### Features

* **core:** feature state on the layer API, promoteId on vector layers ([55cdc59](https://github.com/SpatialFocus/map0/commit/55cdc591bab8b623213961166e791a8ff1b4033c))
* **core:** highlight whole features through feature state, hover.highlight ([dc42349](https://github.com/SpatialFocus/map0/commit/dc423493308c79c7439aa1f3cf866434bc0f49b6))

### Bug Fixes

* **core:** keep a layer in error until new data arrives ([5193cb1](https://github.com/SpatialFocus/map0/commit/5193cb19f7b1422b21b64ad7a36e272520046821))
* **deps:** update bundled runtime dependencies ([505ccc6](https://github.com/SpatialFocus/map0/commit/505ccc65ecce158f164b9aeccd3d0678c9795963))
* **deps:** update dependency maplibre-gl to ^6.22.0 ([cefb437](https://github.com/SpatialFocus/map0/commit/cefb437506b4c62f1c6637419aa79f7827f5e8a9))

## [0.5.1](https://github.com/SpatialFocus/map0/compare/v0.5.0...v0.5.1) (2026-11-16)

### Bug Fixes

* a host page's own search in the search box (searchProvider), map0:searchclear when emptied ([f47919c](https://github.com/SpatialFocus/map0/commit/f47919ca6353e10a12d1c17be42c9c1475f22e9d))

## [0.5.0](https://github.com/SpatialFocus/map0/compare/v0.4.1...v0.5.0) (2026-11-14)

### Features

* host-app API — setFilter, getTile, and a package bundlers take in as it is ([186f43a](https://github.com/SpatialFocus/map0/commit/186f43aff8b52ca3dcaf7eb3e5933fb3074a1c68))

### Bug Fixes

* **core:** filter clustered layers on the source, keep map0's own filters under replace ([499c6e8](https://github.com/SpatialFocus/map0/commit/499c6e8d40b48f7c496bd6d421bb18f7a3e713b8))
* **core:** keep MapLibre's version on the pinned worker URL ([f05b578](https://github.com/SpatialFocus/map0/commit/f05b578a1af333bc757d9c063fbbf203a82f191b))
* review follow-ups for getTile, style-layer ids and the bundler gate ([e4ada34](https://github.com/SpatialFocus/map0/commit/e4ada34863d03c9167be375fede42391dbdc9a2f))

## [0.4.1](https://github.com/SpatialFocus/map0/compare/v0.4.0...v0.4.1) (2026-10-29)

### Bug Fixes

* **site:** drop Ace's JSON worker on the playground, mark errors in the gutter ourselves ([a9719d7](https://github.com/SpatialFocus/map0/commit/a9719d7298ca2f9755417cf57b29494debfba528))
* **site:** keep every entry chunk in assets/ so the hoisted MapLibre import resolves ([02a7600](https://github.com/SpatialFocus/map0/commit/02a7600c847af0884416915aa4720e6602691a67))

### Dependencies

* **deps:** ship maplibre-gl 6.16 (was 6.14), @geomatico/maplibre-cog-protocol 0.10 (was 0.9.3) and hyparquet 1.31.5 ([4bd5994](https://github.com/SpatialFocus/map0/commit/4bd5994b9f67aadc9d27af13cc7edcdfb2ce8975))

### Build

* **build:** bundle with Vite 8 (Rolldown). The page-load part is 34.1 KB gzip (was 35.3 KB), the lazy chunks have new file names, and the licence headers of the bundled libraries stay in the chunks. map0-check 0.4.1 is the same CLI, built with Vite 8 ([e6bf482](https://github.com/SpatialFocus/map0/commit/e6bf48203aef9822b65c12dc9b00e4a7888c7a70))

## [0.4.0](https://github.com/SpatialFocus/map0/compare/v0.3.0...v0.4.0) (2026-10-21)

### Features

* **check:** add map0-check, a CLI that probes OGC services with map0's own requests ([9e14a2e](https://github.com/SpatialFocus/map0/commit/9e14a2e9f74c213b32b811f3c6dfc41120a34348))
* **configurator:** add <map0-configurator>, a visual editor for map0 configs ([a975a7d](https://github.com/SpatialFocus/map0/commit/a975a7d9378c176e5d7e619293d41d65887084c3))
* **configurator:** catalog search as a layer source, and a browser smoke check ([9cb4798](https://github.com/SpatialFocus/map0/commit/9cb4798ff407ece8e468247727c2216cf8ab97ca))
* **configurator:** drag-and-drop in the layer tree and style presets ([f90acdf](https://github.com/SpatialFocus/map0/commit/f90acdf56f2691526fc554ff81c94e9716f34cfd))
* **core:** switching on an option of an exclusive group switches its rivals off ([f5a668c](https://github.com/SpatialFocus/map0/commit/f5a668c31836f0013f172da45c044317cad5aac1))
* **schema:** exclusive groups and a filter option for the layer panel (F2.3, F2.7) ([045aeb0](https://github.com/SpatialFocus/map0/commit/045aeb03fe96ee1adbe4b0561195822443282f91))
* **site:** announce the 0.3.0 release in a banner on the start page ([915b50b](https://github.com/SpatialFocus/map0/commit/915b50b943d49bfe83f81989747878cc337499ee))
* **site:** announce the 0.4.0 release in the start page banner ([b30221a](https://github.com/SpatialFocus/map0/commit/b30221ac2189f99399949f01b506eeab8ffd92ca))
* **site:** configurator page at /configurator/ with topbar link and German catalogue ([33982b2](https://github.com/SpatialFocus/map0/commit/33982b2e5c75a8ccbdff390ff68151bfd6eb2c80))
* **site:** layer tree demo ([bbd450d](https://github.com/SpatialFocus/map0/commit/bbd450d47f5893f150ba799e007c5d14359add4a))
* **site:** make the site crawlable for search engines and AI ([e5f30cd](https://github.com/SpatialFocus/map0/commit/e5f30cdc3b6f0e4a638681d8c441fe9f4c34916c))
* **ui:** group boxes, radio groups and a filter box in the layer panel (F2.3, F2.7) ([9b88022](https://github.com/SpatialFocus/map0/commit/9b8802218ef90279083506591d9919a720fd5c11))

### Bug Fixes

* **check:** handle null feature type summary from ogc-client 2 ([bbb9aaf](https://github.com/SpatialFocus/map0/commit/bbb9aaf710822416bc93481a0518e5f1b1955dda))
* **configurator:** read WMS bounding boxes that arrive as attribute strings ([cc0fbdf](https://github.com/SpatialFocus/map0/commit/cc0fbdf180ead221c73c1ca274cef8bf8348fa25))
* **configurator:** show style, popup and cluster sections by layer type, dedupe sampled features by properties ([9d38537](https://github.com/SpatialFocus/map0/commit/9d38537e1811c8a316dc70a4f4cc69c8d5593072))
* **deps:** update @camptocamp/ogc-client to 2.0.2 ([4e4a3cc](https://github.com/SpatialFocus/map0/commit/4e4a3ccc9c69523578d4d0a60924a233c7038796))
* **deps:** update dependencies (maplibre-gl 6.14, dompurify 3.4.17, vitest 4, playwright 1.64) ([88d9ca2](https://github.com/SpatialFocus/map0/commit/88d9ca2610c330373530c58885597f04c11ad955))
* **e2e:** hand the tarball to tar on stdin ([2ee9590](https://github.com/SpatialFocus/map0/commit/2ee9590489e0fd0cc7dc1f0dd0817bdf930e1dad))
* review follow-ups — public types, search collapse, dock parts ([1391408](https://github.com/SpatialFocus/map0/commit/1391408de37071b49a22e6a6a0f3574929e19a80))
* **ui:** dock the layer panel and the legend to their corners, keep the measure bar clear ([7ac92b9](https://github.com/SpatialFocus/map0/commit/7ac92b94d4a12d13890ea14d35264e04bc9942ac))
* **ui:** offer WMS layers whose Mercator CRS is inherited in the add-layer dialog ([e196e6c](https://github.com/SpatialFocus/map0/commit/e196e6c5c213b0a7e60df7a80386b30d21b20faf))

## [0.3.0](https://github.com/SpatialFocus/map0/compare/v0.2.1...v0.3.0) (2026-09-09)

### Features

* **core:** cluster bubbles show their count on hover and zoom in on click ([5470d0d](https://github.com/SpatialFocus/map0/commit/5470d0dbc76d96d1b38a15e37903923a291021e3))
* **core:** parse GeoJSON, KML and GPX files into feature collections (F3.2) ([b2b2cdf](https://github.com/SpatialFocus/map0/commit/b2b2cdfa0068f48182ed5c0c4b3fb65396bcb83c))
* crs on geojson/geoparquet layers — reprojected on load with proj4 ([6aafa4a](https://github.com/SpatialFocus/map0/commit/6aafa4aeafa3102e6eb1d2ac81afaddcc1731cfb))
* geoparquet layer type — browser-decoded, styled like geojson ([0861ec9](https://github.com/SpatialFocus/map0/commit/0861ec9fc87ed58728d9df8029bc880e4b370916))
* ogcapi-features layer type — next-link paging, rendered like geojson ([eca6d74](https://github.com/SpatialFocus/map0/commit/eca6d749cbf8fc0362cb02ba99c65ce7ceb2f6e0))
* **ui:** add GeoJSON by URL and file drop (F3.2) ([9a886b0](https://github.com/SpatialFocus/map0/commit/9a886b09957a7d911d6777e11be33d40291e8f05))
* **ui:** feature info as a bottom sheet below 640 px (F5.5) ([d3d5e56](https://github.com/SpatialFocus/map0/commit/d3d5e562bd1d9517f1f05a1e34923927873e7f7f))
* wfs layer type — paged GetFeature, rendered like geojson ([b095e0a](https://github.com/SpatialFocus/map0/commit/b095e0ac98077dbad3053bc54edb180fbb1cce37))

### Bug Fixes

* BEV DTM links ([e77f8e1](https://github.com/SpatialFocus/map0/commit/e77f8e1ad7c52f232bc4e2837033c1711114a11d))
* BEV DTM links 2 ([4b58fef](https://github.com/SpatialFocus/map0/commit/4b58fef2ddd8017650a388c3456f6de6f0f0d71b))
* **core:** apply basemap.minZoom to raster basemap sources ([7b5b293](https://github.com/SpatialFocus/map0/commit/7b5b2931a6e8788d4557db7423284190d467afeb))
* **core:** clean up interrupted map interactions ([d546fa4](https://github.com/SpatialFocus/map0/commit/d546fa48797d5f6e393b5b2f0811c26c81b1ab5a))
* **core:** correct service requests, layer state and map calculations ([d6b122d](https://github.com/SpatialFocus/map0/commit/d6b122d26d0c1c78246051a43d0af845bb91ea88))
* **core:** correct service URLs, integer precision and cluster detection ([5a2fe71](https://github.com/SpatialFocus/map0/commit/5a2fe7168ad18289c8de89d6e97dd91ef3a4f33c))
* **site:** give the playground the width a tool needs ([d49b272](https://github.com/SpatialFocus/map0/commit/d49b2722fa65f8d5932430a981106edf7b3afaa7))
* **site:** serve the schema uncached, and record what Cloudflare does to headers ([5eb6f76](https://github.com/SpatialFocus/map0/commit/5eb6f76a265653c41f0df60ccec6096f1d6fc91b))
* **site:** small-screen fixes for the demo pages ([f3ee6f7](https://github.com/SpatialFocus/map0/commit/f3ee6f7c9a4747a061ab82f244836b1e73b62453))
* **site:** stop caching the one bundle whose name never changes ([6eba7c7](https://github.com/SpatialFocus/map0/commit/6eba7c759d069b7db8568f708d3d03f9b6d5de81))
* **ui:** ignore stale search and service responses ([f26a2e9](https://github.com/SpatialFocus/map0/commit/f26a2e94bc2b09dfa948e10cb7c8fef1f14ef1cb))

## [0.2.1](https://github.com/SpatialFocus/map0/compare/v0.2.0...v0.2.1) (2026-08-21)

### Bug Fixes

* **release:** bump and stage every version reference, German ones included ([0b4a19c](https://github.com/SpatialFocus/map0/commit/0b4a19c18bbaa6d192f652ab814fee6fbccd1ccc))
* **release:** stop the changelog header from multiplying on every release ([e7c0f95](https://github.com/SpatialFocus/map0/commit/e7c0f950c9b886301f09cd1e4020b92edc5c58a3))
* **site:** burger menu and small-screen fixes for the main pages ([6e3801f](https://github.com/SpatialFocus/map0/commit/6e3801f58664d90a4ef0cd5b8188c23580c02b8f))
* **site:** pin the playground pill right on phones too ([69d187e](https://github.com/SpatialFocus/map0/commit/69d187ea9521d09c50786b8539231da948ea186a))
* **ui:** leave the geolocate button out when it could never work ([c80de0d](https://github.com/SpatialFocus/map0/commit/c80de0d740624f2888728ad43326743bba9b99fa))
* **ui:** make the viewer usable on phones ([cdf5551](https://github.com/SpatialFocus/map0/commit/cdf55514cfa1a4c278c7f779e541fc9fd04cdcfb))

## [0.2.0](https://github.com/SpatialFocus/map0/compare/v0.1.0...v0.2.0) (2026-08-21)

### Features

* **cog:** explicit value/range classes for single-band styling ([c5b0ae6](https://github.com/SpatialFocus/map0/commit/c5b0ae656217f1e5328f0ad0ee4a2ff04ee5e288))
* **site:** dark/light toggle in the topbar ([4b1c8ec](https://github.com/SpatialFocus/map0/commit/4b1c8eced37d63c6845214b44098d134eef74182))
* **site:** German pages built from the English source ([7a04040](https://github.com/SpatialFocus/map0/commit/7a040408a93e2a146e9e56ef582e60483aaa08c0))
* **site:** playground — edit a config, watch the map follow ([fa9e3a9](https://github.com/SpatialFocus/map0/commit/fa9e3a9faee4bb6135f6b585f78f0de597460c8b))
* **site:** what's next, key figures from the build, zeros that count down ([e16b5a6](https://github.com/SpatialFocus/map0/commit/e16b5a68ff2c723d5370b9791b142c37186092f5))
* **ui:** theme attribute overriding the configured colour scheme ([8b6d0cf](https://github.com/SpatialFocus/map0/commit/8b6d0cf5e4b8706481853a729e4cc526e17fc22c))

### Bug Fixes

* **site:** attribution and legal notes for the COG demo data ([ec897ab](https://github.com/SpatialFocus/map0/commit/ec897ab5e5b8cef57f8e2f5fcf6a3d735e5eea06))
* **site:** Text editing ([48342dd](https://github.com/SpatialFocus/map0/commit/48342ddf73f96c9115ffaab7bace099aea27b192))

## [0.1.0](https://github.com/SpatialFocus/map0/compare/v0.0.5...v0.1.0) (2026-08-20)

### Features

* **schema:** publish the config JSON Schema as v1.json ([11ef233](https://github.com/SpatialFocus/map0/commit/11ef233876136a1e0fb18ea6b9d7353c923d7b5f))

### Bug Fixes

* **measure:** stop area polygons from breaking line rendering ([16fb06f](https://github.com/SpatialFocus/map0/commit/16fb06f370edd4a2fb5a498da253cff9584c88c2))

## [0.0.5](https://github.com/SpatialFocus/map0/compare/v0.0.4...v0.0.5) (2026-08-19)

### Features

* COG DEM hillshade ([0842621](https://github.com/SpatialFocus/map0/commit/0842621f2d8f6bb29fc26ae0c66075238dd4021e))
* COG layer type — RGB imagery and single-band color ramps ([324dc30](https://github.com/SpatialFocus/map0/commit/324dc3049921c32aeb3495969d7ba87521b9f09c))
* **site:** imprint & privacy pages, one shared topbar and footer ([10c7edb](https://github.com/SpatialFocus/map0/commit/10c7edb34c8e47888fdc5e6d1ac810242494426f))

### Bug Fixes

* **core:** copy only source-valid TileJSON keys when inlining basemap sources ([2302047](https://github.com/SpatialFocus/map0/commit/23020471a293feb519c22507163ddc49fb65f522))

## [0.0.4](https://github.com/SpatialFocus/map0/compare/v0.0.3...v0.0.4) (2026-08-18)

### Bug Fixes

* **test:** legend url test ([a8fdc32](https://github.com/SpatialFocus/map0/commit/a8fdc32093a85c7719e39469eb144a84c8df63ac))
* **ui:** legend graphics normalized ([6dbaa7b](https://github.com/SpatialFocus/map0/commit/6dbaa7b039399b78140407bfa849c4425fab4afd))
* **ui:** theme the MapLibre control buttons ([21f22e2](https://github.com/SpatialFocus/map0/commit/21f22e211696f48c6a8e61dba049ef163d2396ac))

## [0.0.3](https://github.com/SpatialFocus/map0/compare/v0.0.2...v0.0.3) (2026-08-18)

### Bug Fixes

* **wmts:** clip tile requests to the layer's TileMatrixSetLimits ([2c92bc4](https://github.com/SpatialFocus/map0/commit/2c92bc4d79a4e465fe541463afd239f9718c7dcb))

## [0.0.2](https://github.com/SpatialFocus/map0/compare/v0.0.1...v0.0.2) (2026-08-17)

### Bug Fixes

* address the P1/P2 review findings (R1–R6) ([4c3a6f6](https://github.com/SpatialFocus/map0/commit/4c3a6f6d1fb3da1f1e935cda7386e404ad7ee5d2))
* close the second review round (R8–R11) ([8aaa4dd](https://github.com/SpatialFocus/map0/commit/8aaa4ddc2f109f717a3d07e0e91af818d9aadefb))
* **ui:** survive a disconnect during a scheduled reload (R12) ([62d6518](https://github.com/SpatialFocus/map0/commit/62d6518606d1f6539b72802b4221ba6c38395d86))
* **wmts:** never feed a vector tile to a raster source ([1602cbf](https://github.com/SpatialFocus/map0/commit/1602cbf5abd62e678439eed48b083652bda2cea3))

## [0.0.1](https://github.com/SpatialFocus/map0/compare/2662f301b23d8904bfb273daa4f87a231cec144c...v0.0.1) (2026-08-17)

### Features

* added umami analytics on released pages ([4381811](https://github.com/SpatialFocus/map0/commit/43818112204857f9be5569d4e60a390356b33667))
* build and deploy the demo site (O-04) ([3b936e5](https://github.com/SpatialFocus/map0/commit/3b936e5f5ae244e3d6a885323f020cf46cf6cfa7))
* **core:** WMTS layer type resolved from capabilities ([1c9113b](https://github.com/SpatialFocus/map0/commit/1c9113bb203ef3edbfae9f445c0e12486138744e))
* **demos:** move demos to /demos as single-topic pages with docs ([2988410](https://github.com/SpatialFocus/map0/commit/2988410b088a458f8bf20a92a4375e4376624a04))
* hover tooltips, selection highlight, zoom-to-layer ([874fa5c](https://github.com/SpatialFocus/map0/commit/874fa5cdd504cf876e6d26fc9bc4f650e6703e2f))
* **i18n:** UI string overrides from config (F11.2) ([78b49be](https://github.com/SpatialFocus/map0/commit/78b49be9f4c5c58b7fa74598c361754ceebfeb4b))
* Landing page ([69e5c32](https://github.com/SpatialFocus/map0/commit/69e5c3237b5af22e24c0d1adc4505b848599c5f8))
* legend panel, add-layer dialog, client-side print/export ([e58493b](https://github.com/SpatialFocus/map0/commit/e58493b73ffa93b6eccc2d5dd4a7fc04247a78e7))
* M0 spike — walking skeleton for the map0 web map client ([2662f30](https://github.com/SpatialFocus/map0/commit/2662f301b23d8904bfb273daa4f87a231cec144c))
* measure distance and area on the sphere (F9.1) ([383633f](https://github.com/SpatialFocus/map0/commit/383633fdb784293b34b602bc30f9161ab68d3ab4))
* multi-CRS coordinate readout on right-click/long-press (F5.6) ([4a1f729](https://github.com/SpatialFocus/map0/commit/4a1f7299010933a34960a2e280ab865370dda055))
* PDF export and a configurable print sheet (F7.3) ([cff5830](https://github.com/SpatialFocus/map0/commit/cff5830de962b65b2fc365eb186d173e4d03af16))
* place and address search with pluggable geocoders (F8.1, F8.2) ([3dcf25a](https://github.com/SpatialFocus/map0/commit/3dcf25adade71a20b15e8d326e008b064d501e60))
* publishable npm package `map0` (MIT, prebuilt bundle) ([82b3983](https://github.com/SpatialFocus/map0/commit/82b39839a6f53b5ad3f15ab79ceb069591b40ac6))
* **schema:** config inheritance via extends (C6) ([b407a93](https://github.com/SpatialFocus/map0/commit/b407a93c86a1c13e900444d99a636c7c277f8289))
* shareable map state in the URL (F10.1) ([8679d8c](https://github.com/SpatialFocus/map0/commit/8679d8c3b705ee091bb9b710f80c8c26f83e9657))
* **ui:** transient notice toasts for layer errors ([b730205](https://github.com/SpatialFocus/map0/commit/b730205cac8067a6d56a5fd60351f778804c0923))
* **ui:** trap focus in dialogs, close on Escape (N4) ([2ba4898](https://github.com/SpatialFocus/map0/commit/2ba489879ec11a77a46c442b520da1a83bc6ed15))

### Bug Fixes

* **core:** no legend swatches for a defaulted style ([cc71f2a](https://github.com/SpatialFocus/map0/commit/cc71f2ab24ff030b0067936febf3e5ee9b2ceb48))
* **core:** resolve TileJSON for vector overlays, cache live WMTS host ([7f13fc7](https://github.com/SpatialFocus/map0/commit/7f13fc7ca1777e637b22413d78649c7fa8f88fb2))
* **demos:** native UI font in the theming demo ([22dcafe](https://github.com/SpatialFocus/map0/commit/22dcafe0dc67748dd17006e7936d644518e8a89a))
* publish as `map0-viewer` — npm blocks the unscoped `map0` ([4555847](https://github.com/SpatialFocus/map0/commit/45558472ca21b1d42aa203de29dcb8818dc5d19a))
* **ui:** show zoom-range hints in the TOC instead of silent invisibility ([bb82028](https://github.com/SpatialFocus/map0/commit/bb82028d067d20e3539175105ca4703cdc8058b0))
* Vite includes ([883429f](https://github.com/SpatialFocus/map0/commit/883429fee1931790dea0a2b0231f499fb5d09f1d))

### Performance Improvements

* **build:** code-split lazy features, ship MapLibre verbatim ([ef04228](https://github.com/SpatialFocus/map0/commit/ef04228747487b788afd7fd6bf2f6814e12c43b0))
* **ui:** defer the engine and MapLibre until the map is in view ([d6f6d7a](https://github.com/SpatialFocus/map0/commit/d6f6d7a9cb00719341c678104c5169c0eb1f5a56))
