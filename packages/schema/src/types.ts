/**
 * map0 configuration types — config format v1 (draft until map0-viewer 1.0).
 * Shapes follow docs/04-configuration.md and the published JSON Schema
 * (../v1.json, served at https://map0.net/schema/v1.json).
 */
import type { FeatureCollection, Feature, Geometry } from "geojson";

export type Map0Version = 1;

export interface Map0Config {
  $schema?: string;
  version: Map0Version;
  extends?: string;
  meta?: MetaConfig;
  map?: MapConfig;
  basemaps: BasemapDef[];
  layers?: LayerDef[];
  controls?: ControlsConfig;
  search?: SearchConfig;
  print?: PrintConfig;
  theme?: ThemeConfig;
  i18n?: I18nConfig;
  /**
   * shareable map state in the URL hash (F10.1); opt-in — the host page may use
   * its own hash routing. `true` uses the param name "map0". Supersedes map.hash.
   */
  permalink?: boolean | { param?: string };
}

export interface MetaConfig {
  title?: string;
  description?: string;
}

export interface MapConfig {
  /** [lon, lat] in WGS84 */
  center?: [number, number];
  zoom?: number;
  /** [west, south, east, north] — wins over center/zoom when set */
  bounds?: [number, number, number, number];
  minZoom?: number;
  maxZoom?: number;
  maxBounds?: [number, number, number, number];
  bearing?: number;
  pitch?: number;
  projection?: "mercator" | "globe";
  /** opt-in URL-hash view sync (may clash with host-page routing) */
  hash?: boolean;
  /**
   * Scroll and touch gestures need a modifier: Ctrl/⌘ + scroll to zoom, two
   * fingers to pan. For a map embedded in a scrolling page — one finger keeps
   * scrolling the page instead of getting trapped panning the map.
   */
  cooperativeGestures?: boolean;
}

/* ------------------------------- basemaps ------------------------------- */

export type BasemapType = "style" | "raster" | "empty";

export interface BasemapDef {
  id?: string;
  title?: string;
  type: BasemapType;
  /** style: MapLibre style URL · raster: XYZ/WMTS-REST template */
  url?: string;
  tileSize?: number;
  minZoom?: number;
  maxZoom?: number;
  attribution?: string;
  thumbnail?: string;
  default?: boolean;
}

/* -------------------------------- layers -------------------------------- */

export type LayerDef =
  | GroupLayerDef
  | WmsLayerDef
  | WmtsLayerDef
  | WfsLayerDef
  | OgcApiFeaturesLayerDef
  | RasterLayerDef
  | CogLayerDef
  | GeoJsonLayerDef
  | GeoParquetLayerDef
  | VectorLayerDef;

export type LayerType = LayerDef["type"];

export interface LegendEntryDef {
  label: string;
  /** CSS color for the swatch */
  color?: string;
  shape?: "square" | "line" | "circle";
  /** image URL instead of a color swatch */
  image?: string;
}

export interface LayerCommon {
  id?: string;
  title?: string;
  visible?: boolean;
  /** 0..1 */
  opacity?: number;
  minZoom?: number;
  maxZoom?: number;
  /** [west, south, east, north] — used for "zoom to layer" (auto-filled from capabilities where possible) */
  bounds?: [number, number, number, number];
  attribution?: string;
  metadata?: { url?: string; title?: string };
  /**
   * "auto" (default): WMS GetLegendGraphic / swatches derived from the style ·
   * false: no legend · string: legend image URL · array: explicit entries
   */
  legend?: "auto" | false | string | LegendEntryDef[];
}

export interface GroupLayerDef {
  type: "group";
  title?: string;
  collapsed?: boolean;
  /**
   * radio group: one child visible at a time (F2.3). A child group counts as
   * one option; the first child configured visible starts on, the others hidden.
   */
  exclusive?: boolean;
  children: LayerDef[];
}

export interface FieldDef {
  key: string;
  label?: string;
}

export interface PopupConfig {
  /** template with {{property}} placeholders */
  title?: string;
  /** HTML template with {{property}} placeholders (sanitized before rendering) */
  content?: string;
  /** alternative to content: render listed properties as a table */
  fields?: FieldDef[];
  maxWidth?: string;
}

export interface WmsLayerDef extends LayerCommon {
  type: "wms";
  url: string;
  /** WMS LAYERS parameter (comma-separated) */
  layers: string;
  styles?: string;
  format?: string;
  version?: "1.1.1" | "1.3.0";
  transparent?: boolean;
  tileSize?: number;
  /** extra vendor parameters appended to GetMap/GetFeatureInfo */
  params?: Record<string, string>;
  /** presence enables GetFeatureInfo on click */
  info?: (PopupConfig & { format?: string }) | false;
}

export interface WmtsLayerDef extends LayerCommon {
  type: "wmts";
  /** WMTS GetCapabilities URL */
  url: string;
  /** layer identifier from the capabilities */
  layer: string;
  /** tile matrix set identifier; default: the first WebMercator-compatible one (D-02) */
  matrixSet?: string;
  /** style identifier; default: the layer's default style */
  style?: string;
  /** preferred tile format (e.g. "image/png") */
  format?: string;
}

export interface WfsLayerDef extends LayerCommon {
  type: "wfs";
  /** WFS endpoint (base URL; existing query params like MapServer `map=` are kept) */
  url: string;
  /** feature type to load — the WFS 2.0 GetFeature parameter, e.g. "ogdwien:TRINKBRUNNENOGD" */
  typeNames: string;
  /** WFS protocol version; 2.0.0 (default) pages with count/startIndex, 1.1.0 issues one maxFeatures request */
  version?: "1.1.0" | "2.0.0";
  /** GeoJSON output format name the server expects; default "application/json" (GeoServer, deegree — MapServer wants "geojson") */
  outputFormat?: string;
  /** stop after this many features; default 10000 */
  limit?: number;
  /** features per GetFeature request (2.0.0 only); default 5000 */
  pageSize?: number;
  /** extra vendor parameters appended to every GetFeature (cql_filter, sortBy, …) */
  params?: Record<string, string>;
  style?: SimpleStyle | StyleLayerSpec[];
  cluster?: boolean | { enabled?: boolean; radius?: number; maxZoom?: number };
  popup?: PopupConfig | false;
  /** tooltip and mark for the feature under the pointer (F5.4) */
  hover?: HoverConfig | false;
  promoteId?: string;
}

export interface OgcApiFeaturesLayerDef extends LayerCommon {
  type: "ogcapi-features";
  /** collection URL, e.g. "https://api.example.gv.at/ogc/collections/bezirke" ("/items" may be included) */
  url: string;
  /** stop after this many features; default 10000 */
  limit?: number;
  /** features per request (the "limit" query parameter); default 1000 — paging follows the response's "next" links */
  pageSize?: number;
  /** extra query parameters appended to the first request (bbox, datetime, filter, properties, …) */
  params?: Record<string, string>;
  style?: SimpleStyle | StyleLayerSpec[];
  cluster?: boolean | { enabled?: boolean; radius?: number; maxZoom?: number };
  popup?: PopupConfig | false;
  /** tooltip and mark for the feature under the pointer (F5.4) */
  hover?: HoverConfig | false;
  promoteId?: string;
}

export interface RasterLayerDef extends LayerCommon {
  type: "raster";
  /** XYZ/WMTS-REST template */
  url: string;
  tileSize?: number;
}

/** single-band value → color mapping for a "cog" layer: a built-in ramp or explicit classes */
export type CogColorDef = CogColorRampDef | CogColorClassesDef;

/** built-in color ramp stretched over [min, max] */
export interface CogColorRampDef {
  /** built-in ramp name (ColorBrewer/CARTOColors), e.g. "BrewerSpectral7" or "CartoEarth" */
  scheme: string;
  /** data value mapped to the first ramp color */
  min: number;
  /** data value mapped to the last ramp color */
  max: number;
  /** interpolate between the ramp colors instead of discrete classes; default false */
  continuous?: boolean;
  /** reverse the ramp; default false */
  reverse?: boolean;
}

/** explicit classification: each pixel gets the color of the class it falls into */
export interface CogColorClassesDef {
  classes: CogColorClassDef[];
}

/**
 * One class: either an exact `value` (categorical rasters) or a `from`/`to`
 * range. Ranges include `from` and exclude `to` — except the class with the
 * highest `to`, which includes it, so the data maximum is never unstyled.
 * Exact values win over ranges; pixels matching no class are transparent
 * (as are noData pixels).
 */
export interface CogColorClassDef {
  /** exact data value (compared after the COG's scale/offset are applied) */
  value?: number;
  /** range start, inclusive */
  from?: number;
  /** range end, exclusive (inclusive for the class with the highest "to") */
  to?: number;
  /** hex color, e.g. "#ef8a62" — 3, 6, or 8 digits (8 = with alpha) */
  color: string;
  /** legend text; default: the value, or "from – to" */
  label?: string;
}

/** hillshade rendering options for a "cog" DEM layer (MapLibre hillshade paint) */
export interface CogHillshadeDef {
  /** shading intensity 0..1; default 0.5 (also scaled by the layer's opacity) */
  exaggeration?: number;
  /** light azimuth in degrees clockwise from north; default 335 */
  illuminationDirection?: number;
  /** CSS colors */
  shadowColor?: string;
  highlightColor?: string;
  accentColor?: string;
}

export interface CogLayerDef extends LayerCommon {
  type: "cog";
  /** Cloud Optimized GeoTIFF URL — must be in EPSG:3857 (no client-side reprojection) */
  url: string;
  /** omit for RGB/grayscale imagery; set to render a single band through a color ramp */
  color?: CogColorDef;
  /** render a single-band DEM as hillshading (mutually exclusive with `color`) */
  hillshade?: boolean | CogHillshadeDef;
}

/** flat paint-property object (circle-*, line-*, fill-*) */
export type SimpleStyle = Record<string, unknown>;

/**
 * full MapLibre style-spec layer objects (source/source-layer injected by map0).
 * `id` names the style layer for the JS API (`api.layers.setFilter`); style
 * layers sharing an id within a layer are filtered together. map0 generates
 * the MapLibre layer id itself.
 */
export type StyleLayerSpec = Record<string, unknown> & { type: string; id?: string };

/** what happens to the feature under the pointer; at least one of the two */
export interface HoverConfig {
  /** short tooltip template */
  content?: string;
  /** mark the feature on the map, fainter than the selection; default false */
  highlight?: boolean;
}

/**
 * CRS of a feature file whose coordinates are not WGS84 — the features are
 * reprojected once on load (proj4). A code the built-in registry knows
 * (Austrian GK M28/M31/M34 and Lambert, ETRS89 UTM 32/33N, LAEA Europe and
 * Austria Lambert, WGS84 UTM zones), or code + proj4 `def` for anything else.
 */
export type LayerCrs = string | { code: string; def?: string };

export interface GeoJsonLayerDef extends LayerCommon {
  type: "geojson";
  /** URL or inline GeoJSON */
  data: string | FeatureCollection | Feature | Geometry;
  style?: SimpleStyle | StyleLayerSpec[];
  cluster?: boolean | { enabled?: boolean; radius?: number; maxZoom?: number };
  popup?: PopupConfig | false;
  /** tooltip and mark for the feature under the pointer (F5.4) */
  hover?: HoverConfig | false;
  promoteId?: string;
  /**
   * CRS of the document's coordinates when they are not WGS84 — reprojected
   * on load. Inline data carrying a legacy GeoJSON `crs` member is reprojected
   * without this key.
   */
  crs?: LayerCrs;
}

export interface GeoParquetLayerDef extends LayerCommon {
  type: "geoparquet";
  /**
   * GeoParquet file URL. The whole file is downloaded and decoded in the
   * browser (like a geojson URL, but a fraction of the transfer size). A file
   * whose `geo` metadata names another CRS is reprojected on load.
   */
  url: string;
  style?: SimpleStyle | StyleLayerSpec[];
  cluster?: boolean | { enabled?: boolean; radius?: number; maxZoom?: number };
  popup?: PopupConfig | false;
  /** tooltip and mark for the feature under the pointer (F5.4) */
  hover?: HoverConfig | false;
  promoteId?: string;
  /**
   * Overrides the CRS in the file's `geo` metadata — for files whose PROJJSON
   * has no id map0 or proj4 can resolve, or lacks the datum shift.
   */
  crs?: LayerCrs;
}

export interface VectorLayerDef extends LayerCommon {
  type: "vector";
  /** TileJSON URL, {z}/{x}/{y} template, or pmtiles:// URL */
  url: string;
  sourceLayer?: string;
  style: StyleLayerSpec[];
  popup?: PopupConfig | false;
  /** tooltip and mark for the feature under the pointer (F5.4) */
  hover?: HoverConfig | false;
  /**
   * Feature property to use as the feature id, for `api.layers.setFeatureState`:
   * one for every source layer, or one each (`{ "<source layer>": "<property>" }`).
   * Not needed when the tiles carry feature ids of their own.
   */
  promoteId?: string | Record<string, string>;
}

/* ------------------------------- controls ------------------------------- */

export type ControlPosition = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export interface ControlsConfig {
  navigation?: boolean;
  scale?: boolean | { maxWidth?: number; unit?: "metric" | "imperial" };
  fullscreen?: boolean;
  geolocate?: boolean | { follow?: boolean };
  globe?: boolean;
  home?: boolean;
  attribution?: boolean | { compact?: boolean | "auto" };
  layerSwitcher?:
    | boolean
    | {
        position?: ControlPosition;
        open?: boolean | "auto";
        title?: string;
        /** show the "add layer by URL" dialog (F3.1); default true */
        allowAdd?: boolean;
        /** filter box above the tree (F2.7); "auto" (default): from 10 layers on */
        filter?: boolean | "auto";
      };
  basemapSwitcher?: boolean | { position?: ControlPosition };
  legend?: boolean | { position?: ControlPosition; open?: boolean };
  /** print & export dialog (F7); default true */
  print?: boolean;
  /** measure distance and area (F9.1); default true */
  measure?: boolean;
  /**
   * coordinate readout on right-click/long-press (F5.6); default true.
   * Default CRS list: WGS 84 + matching Austrian GK strip + matching UTM zone;
   * override with explicit codes (custom CRS need a proj4 "def").
   */
  coordinates?: boolean | { crs?: Array<{ code: string; label?: string; def?: string }> };
}

/* -------------------------------- theming ------------------------------- */

export interface ThemeConfig {
  mode?: "auto" | "light" | "dark";
  /** CSS color */
  primary?: string;
  radius?: "none" | "sm" | "md" | "lg";
  font?: string;
}

/** custom geocoder: a URL template plus the shape of its answer */
export interface CustomGeocoderDef {
  /** placeholders: {query} {limit} {lang} {bbox} {lng} {lat} */
  url: string;
  /** "geojson" = FeatureCollection of points (Photon-like) · "nominatim" = array of results */
  format?: "geojson" | "nominatim";
  /** property to use as the result label (geojson only; default: name/label/title) */
  labelField?: string;
}

export interface SearchConfig {
  /** false disables the search box; default is enabled when a `search` key exists */
  enabled?: boolean;
  provider?: "photon" | "nominatim" | CustomGeocoderDef;
  /** override the service instance (self-hosted Photon/Nominatim) */
  url?: string;
  /** ISO country code to restrict results to, e.g. "AT" */
  country?: string;
  /** bias results toward the current view; false disables */
  bias?: boolean;
  limit?: number;
  minLength?: number;
  placeholder?: string;
  /** accept "48.2083, 16.3725" as input (F8.2) */
  coordinates?: boolean;
}

export type PaperSizeName =
  | "current"
  | "A4-landscape"
  | "A4-portrait"
  | "A3-landscape"
  | "A3-portrait";

/** what the print dialog offers (F7); `controls.print` switches the dialog on and off */
export interface PrintConfig {
  /** download buttons to show; the browser print view is always available */
  formats?: Array<"png" | "pdf">;
  sizes?: PaperSizeName[];
  dpi?: number[];
  /** which parts the composed sheet contains */
  elements?: Array<"title" | "legend" | "scalebar" | "attribution" | "date">;
}

export interface I18nConfig {
  /** BCP47 or "auto" */
  locale?: string;
  fallback?: string;
  /** per-locale UI string overrides, e.g. { "de": { "layers.title": "Kartenthemen" } } (F11.2) */
  overrides?: Record<string, Record<string, string>>;
}
