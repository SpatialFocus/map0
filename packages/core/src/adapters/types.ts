import type { Map as MapLibreMap, LngLat, MapGeoJSONFeature, Point } from "maplibre-gl";
import type { LegendEntryDef, NormalizedLayer, PopupConfig } from "@map0/schema";
import type {
  FeatureStateOptions,
  LayerFilter,
  LayerFilterOptions,
  LayerHandle,
  TileQuery,
  TileResult,
} from "../api.js";
import { FeatureStates, type FeatureId } from "../feature-states.js";
import {
  highlightLayers,
  layerAbove,
  type FeatureMark,
  type HighlightableLayer,
  type HighlightKey,
} from "../highlight.js";
import { Signal } from "../signals.js";

/** one style layer a host may filter (api.layers.setFilter) */
export interface FilterableStyleLayer {
  /** the MapLibre layer id map0 generated */
  layerId: string;
  /** its `id` in the config's `style` array, when the author named it */
  name?: string;
  /** the filter the config's author gave it — what `replace` replaces */
  own?: unknown;
  /**
   * a filter map0 needs to draw the layer right (the geometry type a default
   * style layer is for) — always kept, whatever the host asks for
   */
  internal?: unknown;
}

export const sameFilter = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export type LayerStatus = "loading" | "ready" | "error";

export interface LegendEntry {
  label?: string;
  color?: string;
  shape: "square" | "line" | "circle";
  image?: string;
}

export type LegendSpec =
  | { kind: "image"; url: string }
  | { kind: "entries"; entries: LegendEntry[] };

export interface AdapterContext {
  map: MapLibreMap;
  /** theme primary color, used for default vector styles */
  accent: string;
}

export interface FeatureInfoResult {
  layerId: string;
  layerTitle: string;
  /** popup/info config from the layer definition (false = suppress) */
  popup?: PopupConfig | false;
  /** attribute sets, one per feature */
  features: Array<Record<string, unknown>>;
  /** raw HTML/text response (WMS html/plain GetFeatureInfo) — must be sanitized by the UI */
  html?: string;
  /** geometries for selection highlight (vector sources only, F5.7) */
  highlightFeatures?: import("geojson").Feature[];
}

/** an adapter's answer: the public result, and how to find its features again on the map */
export interface AdapterFeatureInfo extends FeatureInfoResult {
  /** one per `highlightFeatures`; null where the feature has no id to go by */
  marks?: Array<FeatureMark | null>;
}

/**
 * Whether a filter is MapLibre's old syntax (`["==", "kind", "a"]`), which cannot
 * be combined with expressions — by the rules MapLibre itself tells them apart.
 */
export function isLegacyFilter(filter: unknown): boolean {
  if (!Array.isArray(filter) || filter.length === 0) return false;
  const [op, a, b] = filter as unknown[];
  switch (op) {
    case "has":
      return a === "$id" || a === "$type";
    case "in":
      return filter.length < 3 || (typeof a === "string" && !Array.isArray(b));
    case "!in":
    case "!has":
    case "none":
      return true;
    case "==":
    case "!=":
    case ">":
    case ">=":
    case "<":
    case "<=":
      return filter.length === 3 && !Array.isArray(a) && !Array.isArray(b);
    case "any":
    case "all":
      return filter.slice(1).some(isLegacyFilter);
    default:
      return false;
  }
}

export interface FeatureInfoQuery {
  lngLat: LngLat;
  point: Point;
}

/** One config layer = one adapter instance managing its MapLibre sources/layers. */
export abstract class SourceAdapter<D extends NormalizedLayer = NormalizedLayer>
  implements LayerHandle, HighlightableLayer
{
  readonly status = new Signal<LayerStatus>("loading");
  protected ctx!: AdapterContext;
  /** [maplibre layer id, opacity paint property, base value] triplets for opacity control */
  protected opacityEntries: Array<[string, string, number | unknown[]]> = [];
  /** the style layers setFilter() reaches — adapters drawing their own register them in addToMap() */
  protected filterable: FilterableStyleLayer[] = [];
  /** everything registered on the map, undone by unmount() */
  private disposers: Array<() => void> = [];
  private unmounted = false;
  /** the highlight's style layers on this layer's source — none until a feature is marked */
  private markLayers: Array<{ id: string; own: unknown }> = [];
  /** the host's filter on the whole layer, for the highlight to follow */
  private layerFilter: LayerFilter | undefined;
  /** two features answered to one id: tiles that number their features each for itself */
  private idsCollide = false;

  constructor(readonly def: D) {}

  /**
   * Register a map listener that `unmount()` removes again. Adapters come and go
   * at runtime (F3.1/F3.3); a listener left behind keeps its adapter — and the
   * layer's whole state — alive for the lifetime of the map.
   */
  protected listen(type: string, handler: (e: never) => void): void {
    const { map } = this.ctx;
    map.on(type as never, handler as never);
    this.disposers.push(() => map.off(type as never, handler as never));
  }

  abstract get sourceIds(): string[];
  abstract get layerIds(): string[];
  /** `layerIds` and the highlight's, which is ours and not part of the layer's handle */
  get allLayerIds(): string[] {
    return [...this.layerIds, ...this.markLayers.map((l) => l.id)];
  }
  /** layer ids that should show a pointer cursor / be clickable */
  get interactiveLayerIds(): string[] {
    return [];
  }

  async mount(ctx: AdapterContext): Promise<void> {
    this.ctx = ctx;
    await this.addToMap();
    this.applyVisibility(this.def.visible);
    if (this.def.opacity !== 1) this.applyOpacity(this.def.opacity);
    this.trackStatus();
  }

  /** remove this layer's MapLibre layers, sources and listeners (F3.3) */
  unmount(): void {
    if (this.unmounted || !this.ctx) return;
    this.unmounted = true;
    for (const dispose of this.disposers) dispose();
    this.disposers = [];
    const { map } = this.ctx;
    for (const id of this.allLayerIds) {
      if (map.getLayer(id)) map.removeLayer(id);
    }
    for (const id of this.sourceIds) {
      if (map.getSource(id)) map.removeSource(id);
      FeatureStates.forget(map, id);
    }
  }

  /** may be async (e.g. WMTS resolves its capabilities first) */
  protected abstract addToMap(): void | Promise<void>;

  applyVisibility(visible: boolean): void {
    const { map } = this.ctx;
    for (const id of this.allLayerIds) {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
      }
    }
  }

  applyOpacity(opacity: number): void {
    const { map } = this.ctx;
    for (const [layerId, prop, base] of this.opacityEntries) {
      if (map.getLayer(layerId)) {
        const value = opacity === 1 ? base : typeof base === "number" ? base * opacity : ["*", base, opacity];
        map.setPaintProperty(layerId, prop as never, value as never);
      }
    }
  }

  /**
   * Legend for this layer (F4): config override wins, otherwise the adapter's
   * auto-legend (WMS GetLegendGraphic, style-derived swatches, …).
   */
  legend(): LegendSpec | null {
    const l = this.def.legend;
    if (l === false) return null;
    if (Array.isArray(l)) {
      return {
        kind: "entries",
        entries: l.map((e: LegendEntryDef) => ({
          label: e.label,
          color: e.color,
          image: e.image,
          shape: e.shape ?? "square",
        })),
      };
    }
    if (typeof l === "string" && l !== "auto") return { kind: "image", url: l };
    return this.autoLegend();
  }

  protected autoLegend(): LegendSpec | null {
    return null;
  }

  /** whether "zoom to layer" is available (F2.2) */
  get zoomable(): boolean {
    return !!this.def.bounds;
  }

  /** [west, south, east, north] or null when unknown */
  async bounds(): Promise<[number, number, number, number] | null> {
    return this.def.bounds ?? null;
  }

  /** default status tracking via source events; adapters may override */
  protected trackStatus(): void {
    const sourceIds = new Set(this.sourceIds);
    /* MapLibre counts a source that failed as loaded, and reports it so whenever its
       layers are shown or hidden: after an error only new data makes the layer ready */
    let failed = false;
    const onData = (e: {
      sourceId?: string;
      isSourceLoaded?: boolean;
      sourceDataType?: string;
      tile?: { state?: string };
    }) => {
      if (!e.sourceId || !sourceIds.has(e.sourceId)) return;
      /* a raster tile the server does not have (404) comes as data too, with the state "errored" */
      if (e.sourceDataType === "content" || e.tile?.state === "loaded") failed = false;
      if (e.isSourceLoaded && !failed) this.status.value = "ready";
    };
    const onError = (e: { sourceId?: string }) => {
      if (e.sourceId && sourceIds.has(e.sourceId)) {
        failed = true;
        this.status.value = "error";
      }
    };
    this.listen("sourcedata", onData as (e: never) => void);
    /* the last tile under way may be one MapLibre gives up: a parent it asked for in place of a failed tile */
    this.listen("sourcedataabort", onData as (e: never) => void);
    this.listen("error", onError as (e: never) => void);
  }

  featureInfo?(query: FeatureInfoQuery): Promise<AdapterFeatureInfo | null>;

  /** one decoded tile of the layer's source — only tiled vector adapters implement it */
  readTile?(query: TileQuery): Promise<TileResult>;

  /**
   * A host filter on this layer's style layers (Map0Layers.setFilter has the
   * contract). MapLibre validates a filter and, when it rejects one, reports an
   * error event and keeps the previous filter — so success is read back from
   * the map rather than assumed.
   */
  setFilter(filter: LayerFilter | null, options: LayerFilterOptions = {}): boolean {
    const targets =
      options.styleLayer === undefined
        ? this.filterable
        : this.filterable.filter((t) => t.name === options.styleLayer);
    if (targets.length === 0) return false;
    const { map } = this.ctx;
    let applied = true;
    for (const { layerId, own, internal } of targets) {
      if (!map.getLayer(layerId)) {
        applied = false;
        continue;
      }
      const authored =
        filter === null ? own : own === undefined || options.replace ? filter : ["all", own, filter];
      const next =
        internal === undefined ? authored : authored === undefined ? internal : ["all", internal, authored];
      map.setFilter(layerId, (next ?? null) as never);
      if (!sameFilter(map.getFilter(layerId), next)) applied = false;
    }
    if (applied && options.styleLayer === undefined) {
      this.layerFilter = filter ?? undefined;
      for (const { id, own } of this.markLayers) map.setFilter(id, this.markFilter(own) as never);
    }
    return applied;
  }

  /** the source whose features can carry state — null where none are on the map (image layers) */
  protected get stateSource(): string | null {
    return null;
  }

  /** the source layer a feature is in, on tiled sources; throws when only the host can tell */
  protected stateSourceLayer(_requested?: string): string | undefined {
    return undefined;
  }

  private requireStateSource(): string {
    if (this.stateSource === null) throw new Error(`a "${this.def.type}" layer has no features on the map`);
    return this.stateSource;
  }

  /** Map0Layers.setFeatureState has the contract; throws the reason instead of answering false */
  setFeatureState(featureId: FeatureId, state: Record<string, unknown>, options: FeatureStateOptions = {}): void {
    const source = this.requireStateSource();
    /* what a host reads off a rendered feature without one: `feature.id` is undefined */
    if (featureId === undefined || featureId === null)
      throw new Error('the feature has no id — "promoteId" on the layer makes one of its properties the id');
    const sourceLayer = this.stateSourceLayer(options.sourceLayer);
    FeatureStates.of(this.ctx.map, "host").set({ source, sourceLayer }, featureId, state);
  }

  /** Map0Layers.removeFeatureState has the contract; throws the reason instead of answering false */
  removeFeatureState(featureId?: FeatureId, key?: string, options: FeatureStateOptions = {}): void {
    const source = this.requireStateSource();
    if (featureId === undefined && key !== undefined) throw new Error("removing a single key needs a feature id");
    /* the whole layer means all of its source layers, not the default one */
    const everywhere = featureId === undefined && options.sourceLayer === undefined;
    const sourceLayer = everywhere ? undefined : this.stateSourceLayer(options.sourceLayer);
    FeatureStates.of(this.ctx.map, "host").remove({ source, sourceLayer }, featureId, key);
  }

  /**
   * How to find a rendered feature again on the map, or null when its id cannot
   * tell: it has none, or another feature answers to it as well. A `promoteId` is
   * the author's word that it does.
   */
  markFor(hit: MapGeoJSONFeature): FeatureMark | null {
    const source = this.stateSource;
    if (source === null || hit.id === undefined || this.idsCollide || this.isCluster(hit)) return null;
    const sourceLayer = this.stateSourceLayer(hit.sourceLayer);
    if (!(this.def as { promoteId?: unknown }).promoteId) {
      const properties = JSON.stringify(hit.properties);
      const namesakes = this.ctx.map.querySourceFeatures(source, {
        sourceLayer,
        filter: ["==", ["id"], hit.id],
      } as never);
      if (namesakes.some((f) => JSON.stringify(f.properties) !== properties)) {
        this.idsCollide = true;
        return null;
      }
    }
    return { id: hit.id, sourceLayer };
  }

  mark({ id, sourceLayer }: FeatureMark, key: HighlightKey): void {
    if (this.stateSource === null || this.unmounted) return;
    this.ensureMarkLayers(this.stateSource);
    FeatureStates.of(this.ctx.map, "map0").set({ source: this.stateSource, sourceLayer }, id, { [key]: true });
  }

  unmark({ id, sourceLayer }: FeatureMark, key: HighlightKey): void {
    if (this.stateSource === null || this.unmounted) return;
    FeatureStates.of(this.ctx.map, "map0").remove({ source: this.stateSource, sourceLayer }, id, key);
  }

  /** the source layers a click can hit — [undefined] on sources that have none */
  protected get markSourceLayers(): Array<string | undefined> {
    return [undefined];
  }

  /** what keeps generated features (cluster bubbles) out of the highlight, if anything */
  protected get markable(): unknown {
    return undefined;
  }

  /**
   * The highlight on this layer's own source, directly above it, transparent
   * until a feature is marked. Added with the first mark: MapLibre lays out the
   * loaded tiles once more for it, while adding it with the layer would make
   * every map draw every feature twice, clicked or not.
   */
  private ensureMarkLayers(source: string): void {
    const { map, accent } = this.ctx;
    if (this.markLayers.length > 0 || !map.getSource(source)) return;
    const before = layerAbove(map, this.layerIds);
    const specs = highlightLayers(accent, (key) => ["boolean", ["feature-state", key], false]);
    this.markSourceLayers.forEach((sourceLayer, i) => {
      for (const { type, filter: own, paint } of specs) {
        const id = `m0h-${this.def.id}-${i}-${type}`;
        const filter = this.markFilter(own);
        map.addLayer(
          {
            id,
            type,
            source,
            ...(sourceLayer !== undefined ? { "source-layer": sourceLayer } : {}),
            ...(filter !== undefined ? { filter } : {}),
            ...(this.def.minZoom !== undefined ? { minzoom: this.def.minZoom } : {}),
            ...(this.def.maxZoom !== undefined ? { maxzoom: this.def.maxZoom } : {}),
            paint,
          } as never,
          before,
        );
        this.markLayers.push({ id, own });
      }
    });
  }

  /** a highlight layer's filter: its geometry type, no clusters, and what the host lets through */
  private markFilter(own: unknown): unknown {
    const host = isLegacyFilter(this.layerFilter) ? undefined : this.layerFilter;
    const parts = [own, this.markable, host].filter((part) => part !== undefined);
    return parts.length > 1 ? ["all", ...parts] : parts[0];
  }

  /** Whether a rendered hit is a generated cluster belonging to this adapter. */
  isCluster(_feature: MapGeoJSONFeature): boolean {
    return false;
  }

  /**
   * A click landed on one of this adapter's cluster bubbles: zoom in until it
   * breaks apart. Only clustering adapters implement it — a cluster hit on an
   * adapter without the hook falls through to the ordinary feature info query.
   */
  expandCluster?(feature: MapGeoJSONFeature): Promise<void>;
}
