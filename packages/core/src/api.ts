/**
 * The imperative API surface as consumers see it: interfaces, not the manager
 * classes behind them. `Map0Core` — and with it `Map0Api` in the published
 * declarations — is typed with these, and the classes `implement` them, so a
 * member missing here is a compile error there, not a silent drift.
 *
 * Two reasons for the indirection. The published `.d.ts` must not carry
 * `LayerManager`, `Signal` and friends: classes with private members are
 * compared by declaration, so two copies of the package's types (browser and
 * SSR entry in one project) would be incompatible, and every internal rename
 * would be a breaking change. And what is not in these interfaces is not
 * promised — `emit`, `mountAll`, the adapter registry stay ours to change.
 * scripts/build-types.mjs fails the build should a class leak anyway.
 */
import type { GroupLayerDef, LayerDef, NormalizedBasemap, NormalizedLayer } from "@map0/schema";
import type { Feature, Geometry } from "geojson";
import type { LayerStatus } from "./adapters/types.js";
import type { CoreEvents } from "./events.js";
import type { LayerUIState } from "./layers.js";
import type { EventSubscriber, ReadonlySignal } from "./signals.js";

/** listen to core events — emitting them is the core's business */
export type Map0Events = EventSubscriber<CoreEvents>;

/** one mounted layer: its normalized definition and the MapLibre ids it owns */
export interface LayerHandle {
  readonly def: NormalizedLayer;
  /** "loading" until the source reports data, then "ready" — or "error", until new data arrives */
  readonly status: ReadonlySignal<LayerStatus>;
  readonly sourceIds: readonly string[];
  readonly layerIds: readonly string[];
  /** [west, south, east, north] when the layer knows its extent */
  bounds(): Promise<[number, number, number, number] | null>;
}

export interface Map0Layers {
  /** every layer as the layer panel sees it, top-most first */
  readonly state: ReadonlySignal<LayerUIState[]>;
  /** every mounted layer, top-most first */
  readonly all: readonly LayerHandle[];
  /** add a (non-group) layer at runtime — its id, or null when mounting failed */
  addLayer(def: Exclude<LayerDef, GroupLayerDef>): Promise<string | null>;
  /** remove a runtime-added layer; configured layers stay */
  removeLayer(id: string): boolean;
  /** switching a layer of an exclusive group on switches the group's other options off */
  setVisibility(id: string, visible: boolean): void;
  /** 0..1 */
  setOpacity(id: string, opacity: number): void;
  /** fit the map to the layer's extent; false when no bounds are known */
  zoomTo(id: string): Promise<boolean>;
  /**
   * Filter what a layer draws, without touching the MapLibre layer ids map0
   * generates. The filter goes on every style layer of the layer, or only on
   * the one whose `id` in the config's `style` array is `options.styleLayer`.
   * It is combined with the style layer's own filter (`["all", own, filter]`)
   * unless `options.replace` is set; `null` restores the own filter.
   *
   * On a clustered layer a filter without `styleLayer` goes on the source
   * instead and acts before the clustering, so bubbles and counts follow it.
   * It is evaluated once per feature, on its properties and geometry type:
   * the zoom level and feature state are not available there. The source is
   * added anew for it: states set with `setFeatureState` are set again, states
   * set on `api.map` directly are lost.
   *
   * false when the layer is unknown, draws no style layers of its own (wms,
   * wmts, raster, cog), `styleLayer` names none of them, or MapLibre rejects
   * the filter — its reason then goes out as an `error` event.
   */
  setFilter(id: string, filter: LayerFilter | null, options?: LayerFilterOptions): boolean;
  /**
   * Set state on one feature, for paint expressions to read
   * (`["feature-state", "marked"]`) — the fast way to mark the feature under the
   * pointer: only paint changes, while a filter makes MapLibre lay out every
   * loaded tile again. Merged into the state the feature has already.
   *
   * `featureId` is the feature's own id, or the value of the property
   * `promoteId` names on the layer; `feature.id` of a rendered feature is
   * either. Works on `vector` layers and on those drawn from GeoJSON (geojson,
   * geoparquet, wfs, ogcapi-features).
   *
   * The state belongs to the host: it survives a switch of the basemap and is
   * printed, but it is not part of share links. It can be set before the
   * feature's tile is loaded — so an id no feature has is not an error.
   *
   * false, with the reason as an `error` event, when the layer is unknown (or
   * still loading), draws images, `featureId` is undefined, or the layer draws
   * several source layers and `options.sourceLayer` names none.
   */
  setFeatureState(
    id: string,
    featureId: string | number,
    state: Record<string, unknown>,
    options?: FeatureStateOptions,
  ): boolean;
  /**
   * Remove state set with `setFeatureState`: one `key` of a feature, all of a
   * feature's state, or without `featureId` the state of every feature of the
   * layer (of one source layer with `options.sourceLayer`). Removing what is not
   * there is no error. false as for `setFeatureState`.
   */
  removeFeatureState(id: string, featureId?: string | number, key?: string, options?: FeatureStateOptions): boolean;
  /**
   * Read one tile of a `vector` layer, decoded: the tile at `query.zoom` that
   * contains `query.lngLat`, typically to read attributes from a finer zoom
   * level than the map shows. A PMTiles archive is read through the instance
   * the map already opened, so its header and directories are not fetched a
   * second time; tile templates and TileJSON sources are fetched (usually from
   * the HTTP cache, when the map drew the same tile).
   *
   * null when the layer is unknown or not a `vector` layer; a tile the source
   * does not have comes back with no features. Rejects when the tile cannot be
   * fetched or is not a Mapbox Vector Tile.
   */
  getTile(id: string, query: TileQuery): Promise<TileResult | null>;
}

/**
 * A MapLibre filter expression — what maplibre-gl types as `FilterSpecification`.
 * Typed loosely, so the declarations do not depend on maplibre-gl; MapLibre
 * validates it when it is set. Combined with a style layer's own filter, both
 * must use expression syntax (`["get", "key"]`), not the legacy one.
 */
export type LayerFilter = boolean | readonly unknown[];

export interface LayerFilterOptions {
  /** only the style layer with this `id` in the layer's `style` array (default: all of them) */
  styleLayer?: string;
  /**
   * replace the filter the config gives the style layer instead of combining
   * with it. The filters map0 itself puts on its default GeoJSON styling (one
   * style layer per geometry type) always stay.
   */
  replace?: boolean;
}

export interface FeatureStateOptions {
  /**
   * the source layer the feature is in, on a `vector` layer (default: the
   * layer's `sourceLayer`, or the only one its style layers draw)
   */
  sourceLayer?: string;
}

export interface TileQuery {
  /**
   * zoom level of the tile; rounded down, and capped to the zoom range the
   * source has tiles for (a PMTiles archive's or a TileJSON's min/maxzoom)
   */
  zoom: number;
  /** a position inside the tile — [lng, lat], or a MapLibre `LngLat` such as a click's `e.lngLat` */
  lngLat: readonly [number, number] | { readonly lng: number; readonly lat: number };
  /** only the features of this source layer (default: every source layer in the tile) */
  sourceLayer?: string;
  /** false skips converting coordinates: every feature comes with `geometry: null` (default true) */
  geometry?: boolean;
}

/** a feature of a vector tile, coordinates in WGS84 */
export interface TileFeature extends Feature<Geometry | null> {
  /** the source layer of the tile the feature is in */
  sourceLayer: string;
}

export interface TileResult {
  /** the tile that was read — `z` after capping */
  z: number;
  x: number;
  y: number;
  features: TileFeature[];
}

export interface Map0Basemaps {
  /** id of the active basemap */
  readonly current: ReadonlySignal<string>;
  readonly all: readonly NormalizedBasemap[];
  switchTo(id: string): Promise<void>;
}
