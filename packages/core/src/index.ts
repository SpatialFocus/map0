import { Map as MaplibreMap, Popup } from "maplibre-gl";
import type { Map as MapLibreMap } from "maplibre-gl";
import {
  normalizeConfig,
  validateConfig,
  type Map0Config,
  type NormalizedConfig,
  type ValidationError,
} from "@map0/schema";
import type { Map0Basemaps, Map0Events, Map0Layers } from "./api.js";
import { BasemapManager, basemapStyle, resolveBasemapStyle, type OverlayIds } from "./basemaps.js";
import { applyControls, geolocationAvailable, type InitialView } from "./controls.js";
import type { CoreEvents } from "./events.js";
import { formatCoordinatesAsync } from "./coordinates.js";
import { wireFeatureInfo } from "./featureinfo.js";
import { HighlightManager } from "./highlight.js";
import { makeT, maplibreLocale, resolveLocale, type Translate } from "./i18n.js";
import { LayerManager } from "./layers.js";
import { attachLongPress } from "./long-press.js";
import { pinMaplibreWorker } from "./maplibre-worker.js";
import {
  claimShareParam,
  decodeShareState,
  encodeShareState,
  readShareParam,
  shareableLayerDefs,
  writeShareParam,
  type ShareState,
} from "./permalink.js";
import { Emitter } from "./signals.js";

/**
 * The UI reaches MapLibre through the lazily loaded engine rather than importing
 * it statically. A factory, not `export { Popup } from "maplibre-gl"`: Rollup
 * drops the import when an external binding is merely re-exported from a
 * non-entry chunk, leaving a reference to an undefined name at runtime.
 */
export function createPopup(options?: ConstructorParameters<typeof Popup>[0]): Popup {
  return new Popup(options);
}

export * from "./adapters/types.js";
export { deriveFromStyleLayers, entryFromPaint } from "./adapters/legend-derive.js";
export { registerAdapter } from "./adapters/registry.js";
export { expandSimpleStyle } from "./adapters/geojson.js";
export { buildGetFeatureInfoUrl, buildLegendUrl, buildWmsTileUrl } from "./adapters/wms.js";
export { buildWmtsTemplate, isMercatorCrs, type WmtsTemplateParts } from "./adapters/wmts.js";
/* the feature adapters' request shapes, so a tool probing a service sends exactly what map0 sends */
export { buildGetFeatureUrl, parseWfsResponse, type WfsRequest } from "./adapters/wfs.js";
export { buildItemsUrl, parseItemsResponse, type OgcApiRequest } from "./adapters/ogcapi-features.js";
export { absolutizeUrl, basemapStyle, BasemapManager, fetchTileJson } from "./basemaps.js";
export { geojsonBounds } from "./bbox.js";
export {
  declaredGeoJsonCrs,
  isWgs84Code,
  normalizeCrsCode,
  projectorToWgs84,
  reprojectGeoJson,
  type CrsSource,
  type Projector,
} from "./reproject.js";
export {
  autoGkCode,
  autoUtmCode,
  ensureCrs,
  formatCoordinates,
  formatCoordinatesAsync,
  loadProj4,
  type CoordinateEntry,
} from "./coordinates.js";
export { HighlightManager };
export type { CoreEvents } from "./events.js";
export { makeT, resolveLocale, type Translate } from "./i18n.js";
export { LayerManager, type LayerUIState } from "./layers.js";
export { loadOgcClient, type OgcClient } from "./ogc.js";
export {
  asBbox,
  cleanServiceUrl,
  pickInfoFormat,
  readWmsCapabilities,
  readWmtsCapabilities,
  scaleDenominatorToZoom,
  wmsCandidates,
  wmsLayerFromCandidate,
  wmtsLayerFromCandidate,
  type Bbox,
  type ServiceLayerCandidate,
  type WmsCapabilities,
  type WmsLayerDetails,
  type WmsTreeNode,
  type WmtsCapabilities,
} from "./capabilities.js";
export {
  centroid,
  formatArea,
  formatLength,
  haversine,
  lineLength,
  ringArea,
  type Position,
} from "./geodesy.js";
export type { MeasureController, MeasureMode, MeasureState } from "./measure.js";
/** measuring is loaded when someone activates it, not with the map */
export const loadMeasure = (): Promise<typeof import("./measure.js")> => import("./measure.js");
/** file parsing (GeoJSON/KML/GPX, F3.2) arrives with the first dropped or picked file */
export const loadGeoFile = (): Promise<typeof import("./geofile.js")> => import("./geofile.js");
export type { GeoFileFormat, ParseGeoFileOptions } from "./geofile.js";
export {
  buildSearchUrl,
  parseCoordinates,
  search,
  type SearchContext,
  type SearchProvider,
  type SearchProviderContext,
  type SearchResult,
} from "./search.js";
export {
  claimShareParam,
  decodeShareState,
  encodeShareState,
  readShareParam,
  shareableLayerDefs,
  writeShareParam,
  type ShareState,
} from "./permalink.js";
export { Emitter, Signal, type EventSubscriber, type ReadonlySignal, type Unsubscribe } from "./signals.js";
export type {
  FeatureStateOptions,
  LayerFilter,
  LayerFilterOptions,
  LayerHandle,
  Map0Basemaps,
  Map0Events,
  Map0Layers,
  TileFeature,
  TileQuery,
  TileResult,
} from "./api.js";
export {
  collectAttributions,
  composePrint,
  computeScaleBar,
  exportPdf,
  fitOnPage,
  mmToPx,
  PAPER,
  renderMapImage,
  type PaperSize,
  type PrintComposeOptions,
  type PrintElement,
  type PrintLegendItem,
  type PrintRenderOptions,
} from "./print.js";
export { escapeHtml, renderAllProps, renderFields, renderTemplate } from "./template.js";
export { validateConfig, normalizeConfig };
export type { Map0Config, NormalizedConfig, ValidationError };

export interface CoreOptions {
  container: HTMLElement;
  config: NormalizedConfig;
  /** element that should go fullscreen (the host, so panels stay visible) */
  fullscreenTarget?: HTMLElement;
}

export interface Map0Core {
  map: MapLibreMap;
  config: NormalizedConfig;
  /** the layer tree: state, handles, runtime add/remove — see api.ts for the contract */
  layers: Map0Layers;
  basemaps: Map0Basemaps;
  /** core events — subscribe only */
  events: Map0Events;
  t: Translate;
  locale: string;
  setBasemap(id: string): void;
  setLayerVisibility(id: string, visible: boolean): void;
  setLayerOpacity(id: string, opacity: number): void;
  addLayer(def: Parameters<Map0Layers["addLayer"]>[0]): Promise<string | null>;
  removeLayer(id: string): boolean;
  zoomToLayer(id: string): Promise<boolean>;
  clearHighlight(): void;
  /** fly to a search hit and mark it (bbox when known, otherwise a close zoom) */
  showLocation(location: { center: [number, number]; bbox?: [number, number, number, number] }): void;
  /** remove the marker of `showLocation`, unless a selection has replaced it since */
  clearLocation(): void;
  /** register sources/layers added outside an adapter so they survive basemap changes */
  registerOverlay(ids: () => OverlayIds): void;
  /** suspend feature info while a modal map interaction (measuring) owns the pointer */
  setInteractionLocked(locked: boolean): void;
  /** current shareable URL (null when `permalink` is not enabled) */
  getShareUrl(): string | null;
  destroy(): void;
}

/** background color for synthetic (raster/empty) basemap styles */
function themeBackground(mode: "auto" | "light" | "dark"): string {
  const dark =
    mode === "dark" ||
    (mode === "auto" &&
      typeof matchMedia !== "undefined" &&
      matchMedia("(prefers-color-scheme: dark)").matches);
  return dark ? "#1c1f24" : "#f4f5f7";
}

/**
 * The permalink parameter is claimed before anything can fail (its name decides
 * which shared state is read), but only a live core ever releases it in
 * `destroy()`. So the claim is rolled back here when the core never comes into
 * existence — otherwise a retry after a failed style fetch would find its own
 * parameter taken and quietly move to `map0-2`.
 */
export async function createCore(opts: CoreOptions): Promise<Map0Core> {
  const cfg = opts.config;
  const shareClaim = cfg.permalink === false ? null : claimShareParam(cfg.permalink.param);
  try {
    return await buildCore(opts, shareClaim);
  } catch (e) {
    shareClaim?.release();
    throw e;
  }
}

async function buildCore(
  opts: CoreOptions,
  shareClaim: { param: string; release: () => void } | null,
): Promise<Map0Core> {
  const cfg = opts.config;
  const locale = resolveLocale(cfg.i18n.locale, cfg.i18n.fallback, cfg.i18n.overrides);
  const t = makeT(locale, cfg.i18n.fallback, cfg.i18n.overrides);
  const events = new Emitter<CoreEvents>();
  const background = themeBackground(cfg.theme.mode);

  /* shared state from the URL (F10.1) — wins over the configured initial view.
     The parameter is claimed per instance so two viewers on one page cannot
     overwrite each other's state (docs/10-review-fixes.md R5). */
  const shareParam = shareClaim?.param ?? null;
  let initialShare: ShareState | null = null;
  if (shareParam && typeof location !== "undefined") {
    const raw = readShareParam(location.hash, shareParam);
    if (raw) initialShare = decodeShareState(raw);
  }

  const sharedBasemapId =
    initialShare?.b && cfg.basemaps.some((b) => b.id === initialShare!.b)
      ? initialShare.b
      : cfg.defaultBasemapId;
  const initialBasemap = cfg.basemaps.find((b) => b.id === sharedBasemapId)!;
  const initialStyle = await resolveBasemapStyle(initialBasemap, background);
  /* probed while there is no map yet — awaiting later would race style.load */
  const geolocateOk = cfg.controls.geolocate !== false && (await geolocationAvailable());
  const m = cfg.map;

  pinMaplibreWorker();
  const map = new MaplibreMap({
    container: opts.container,
    style: initialStyle as never,
    ...(m.center ? { center: m.center } : {}),
    ...(m.zoom !== undefined ? { zoom: m.zoom } : {}),
    ...(m.bounds ? { bounds: m.bounds, fitBoundsOptions: { padding: 24 } } : {}),
    ...(m.bearing !== undefined ? { bearing: m.bearing } : {}),
    ...(m.pitch !== undefined ? { pitch: m.pitch } : {}),
    ...(initialShare
      ? {
          center: [initialShare.v[0]!, initialShare.v[1]!] as [number, number],
          zoom: initialShare.v[2]!,
          bearing: initialShare.v[3] ?? 0,
          pitch: initialShare.v[4] ?? 0,
          bounds: undefined,
        }
      : {}),
    ...(m.minZoom !== undefined ? { minZoom: m.minZoom } : {}),
    ...(m.maxZoom !== undefined ? { maxZoom: m.maxZoom } : {}),
    ...(m.maxBounds ? { maxBounds: m.maxBounds } : {}),
    ...(m.hash && !shareParam ? { hash: "view" } : {}), // permalink supersedes map.hash
    ...(m.cooperativeGestures ? { cooperativeGestures: true } : {}),
    attributionControl: false,
    ...(maplibreLocale(locale) ? { locale: maplibreLocale(locale) } : {}),
  });

  /* initial projection (globe): apply once; basemap switches carry it via transformStyle */
  if (m.projection === "globe") {
    map.once("style.load", () => map.setProjection({ type: "globe" }));
  }

  /** teardown hooks for everything that outlives a single map event */
  const cleanups: Array<() => void> = [];
  let destroyed = false;
  const layers = new LayerManager(map, cfg, (error) => {
    console.warn("[map0]", error.message);
    events.emit("error", error);
  });
  const highlight = new HighlightManager(map, cfg.theme.primary);
  /** set while measuring: clicks set vertices instead of querying features */
  let interactionLocked = false;
  /* anything drawn outside an adapter registers here so it is re-injected on a
     style change (invariant 6 in docs/09-engineering-notes.md) */
  const extraOverlays: Array<() => OverlayIds> = [() => highlight.ids];
  const basemaps = new BasemapManager(
    map,
    cfg.basemaps,
    sharedBasemapId,
    () => {
      const overlay = layers.overlayIds;
      for (const get of extraOverlays) {
        const ids = get();
        for (const s of ids.sources) overlay.sources.add(s);
        for (const l of ids.layers) overlay.layers.add(l);
      }
      return overlay;
    },
    background,
  );

  const initialView: InitialView = { center: m.center, zoom: m.zoom, bounds: m.bounds };
  applyControls(map, cfg, t, opts.fullscreenTarget, initialView, geolocateOk, (message) =>
    events.emit("error", { message, control: "geolocate" }),
  );

  /* ---- share/permalink plumbing (F10.1) ---- */
  const buildShareState = (): ShareState => {
    const c = map.getCenter();
    const v: number[] = [
      Math.round(c.lng * 1e5) / 1e5,
      Math.round(c.lat * 1e5) / 1e5,
      Math.round(map.getZoom() * 100) / 100,
    ];
    if (map.getBearing() !== 0 || map.getPitch() !== 0) {
      v.push(Math.round(map.getBearing()), Math.round(map.getPitch()));
    }
    const state: ShareState = { v };
    if (basemaps.current.value !== cfg.defaultBasemapId) state.b = basemaps.current.value;
    const l: Record<string, [number, number]> = {};
    for (const s of layers.state.value) {
      if (s.userAdded) continue;
      const def = cfg.layers.find((d) => d.id === s.id);
      if (
        s.visible !== (def?.visible ?? true) ||
        Math.abs(s.opacity - (def?.opacity ?? 1)) > 0.005
      ) {
        l[s.id] = [s.visible ? 1 : 0, Math.round(s.opacity * 100)];
      }
    }
    if (Object.keys(l).length > 0) state.l = l;
    const shareable = shareableLayerDefs(layers.userLayerDefs);
    if (shareable.length > 0) state.u = shareable as never;
    return state;
  };

  const getShareUrl = (): string | null => {
    if (!shareParam || typeof location === "undefined") return null;
    const hash = writeShareParam(location.hash, shareParam, encodeShareState(buildShareState()));
    return `${location.origin}${location.pathname}${location.search}${hash}`;
  };

  map.once("style.load", () => {
    void (async () => {
      try {
        await layers.mountAll({ map, accent: cfg.theme.primary });
      } catch (e) {
        events.emit("error", { message: String(e) });
      }
      if (destroyed) return;
      /* restore shared layer state + user-added layers */
      if (initialShare?.l) {
        for (const [id, [vis, op]] of Object.entries(initialShare.l)) {
          layers.setVisibility(id, vis === 1);
          layers.setOpacity(id, op / 100);
        }
      }
      if (initialShare?.u) {
        for (const def of initialShare.u) {
          if (destroyed) return;
          if (def && typeof def === "object" && def.type !== "group") {
            try {
              await layers.addLayer(def as never);
            } catch {
              /* invalid shared layer — skip */
            }
          }
        }
      }
      if (destroyed) return;
      cleanups.push(wireFeatureInfo(map, layers, events, highlight, t, () => interactionLocked));
      if (!initialView.center && !initialView.bounds) {
        initialView.center = [map.getCenter().lng, map.getCenter().lat];
        initialView.zoom = map.getZoom();
      }
      /* keep the URL in sync (debounced replaceState — no history spam) */
      if (shareParam && typeof history !== "undefined") {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const sync = (): void => {
          clearTimeout(timer);
          timer = setTimeout(() => {
            const url = getShareUrl();
            if (url) history.replaceState(history.state, "", url);
          }, 400);
        };
        map.on("moveend", sync);
        const unsubs = [layers.state.subscribe(sync), basemaps.current.subscribe(sync)];
        /* a pending write must not land after the viewer is gone */
        cleanups.push(() => {
          clearTimeout(timer);
          for (const u of unsubs) u();
        });
      }
      events.emit("ready", {});
    })();
  });

  map.on("error", (e) => {
    /* surface tile/source errors without crashing; adapters track their own status.
       Also goes out as map0:error so a host page sees one consistent signal
       instead of having to scrape the console (docs/06-architecture.md). */
    const err = e.error ?? e;
    console.warn("[map0]", err);
    const source = (e as { sourceId?: string }).sourceId;
    events.emit("error", {
      message: err instanceof Error ? err.message : String(err),
      ...(source ? { sourceId: source } : {}),
    });
  });

  /* coordinate readout: right-click (desktop) + long-press (touch), F5.6 */
  if (cfg.controls.coordinates !== false) {
    const crsList = cfg.controls.coordinates.crs;
    const emitAt = (lngLat: { lng: number; lat: number }): void => {
      void formatCoordinatesAsync(lngLat.lng, lngLat.lat, crsList).then((entries) => {
        if (destroyed) return;
        events.emit("coordinates", { lngLat: [lngLat.lng, lngLat.lat], entries });
      });
    };
    map.on("contextmenu", (e) => {
      e.preventDefault();
      emitAt(e.lngLat);
    });
    cleanups.push(attachLongPress(map.getCanvas(), point => emitAt(map.unproject(point))));
  }

  return {
    map,
    config: cfg,
    layers,
    basemaps,
    events,
    t,
    locale,
    setBasemap: (id) => {
      void basemaps.switchTo(id).catch(e => {
        if (!destroyed) events.emit("error", { message: e instanceof Error ? e.message : String(e) });
      });
    },
    setLayerVisibility: (id, v) => layers.setVisibility(id, v),
    setLayerOpacity: (id, o) => layers.setOpacity(id, o),
    addLayer: (def) => layers.addLayer(def),
    removeLayer: (id) => layers.removeLayer(id),
    zoomToLayer: (id) => layers.zoomTo(id),
    clearHighlight: () => highlight.clear(),
    registerOverlay: (ids) => extraOverlays.push(ids),
    setInteractionLocked: (locked) => {
      interactionLocked = locked;
      if (locked) {
        highlight.clear();
        highlight.hover(null);
      }
    },
    showLocation: ({ center, bbox }) => {
      if (bbox && (bbox[2] - bbox[0] > 1e-4 || bbox[3] - bbox[1] > 1e-4)) {
        map.fitBounds(bbox, { padding: 60, maxZoom: 17 });
      } else {
        map.flyTo({ center, zoom: Math.max(map.getZoom(), 16) });
      }
      highlight.set(
        [{ type: "Feature", geometry: { type: "Point", coordinates: center }, properties: {} }],
        "location",
      );
    },
    clearLocation: () => highlight.clear("location"),
    getShareUrl,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      for (const c of cleanups) c();
      basemaps.destroy();
      /* detach adapters and their listeners while the style is still there */
      layers.destroy();
      shareClaim?.release();
      map.remove();
      events.clear();
    },
  };
}
