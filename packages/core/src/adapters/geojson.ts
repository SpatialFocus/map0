import type { GeoJsonLayerDef, NormalizedLayer, SimpleStyle, StyleLayerSpec } from "@map0/schema";
import type { GeoJSONSource, MapGeoJSONFeature } from "maplibre-gl";
import { deriveFromStyleLayers, entryFromPaint } from "./legend-derive.js";
import {
  declaredGeoJsonCrs,
  isWgs84Code,
  layerCrs,
  projectorToWgs84,
  reprojectGeoJson,
  type CrsSource,
} from "../reproject.js";
import type { LayerFilter, LayerFilterOptions } from "../api.js";
import { ensureGeoJsonProtocol, numberedGeoJsonUrl, withFeatureIds } from "../feature-ids.js";
import { FeatureStates } from "../feature-states.js";
import {
  SourceAdapter,
  sameFilter,
  type AdapterFeatureInfo,
  type FeatureInfoQuery,
  type LegendEntry,
  type LegendSpec,
} from "./types.js";

export type NormalizedGeoJson = GeoJsonLayerDef & NormalizedLayer & { type: "geojson" };

/** a bubble MapLibre generated — by more than one property, a feature may have a `cluster` of its own */
const IS_CLUSTER = [
  "all",
  ["==", ["get", "cluster"], true],
  ["==", ["typeof", ["get", "cluster_id"]], "number"],
  ["==", ["typeof", ["get", "point_count"]], "number"],
];

const OPACITY_PROPS: Record<string, string[]> = {
  fill: ["fill-opacity"],
  line: ["line-opacity"],
  circle: ["circle-opacity", "circle-stroke-opacity"],
  symbol: ["icon-opacity", "text-opacity"],
  raster: ["raster-opacity"],
  "fill-extrusion": ["fill-extrusion-opacity"],
  heatmap: ["heatmap-opacity"],
};

interface ExpandedStyle {
  fill?: Record<string, unknown>;
  line?: Record<string, unknown>;
  circle?: Record<string, unknown>;
}

/** Split a flat simple-style object into per-geometry paint objects (with defaults). */
export function expandSimpleStyle(style: SimpleStyle | undefined, accent: string): ExpandedStyle {
  const out: ExpandedStyle = {};
  if (style && !Array.isArray(style)) {
    for (const [key, value] of Object.entries(style)) {
      const kind = key.startsWith("fill-")
        ? "fill"
        : key.startsWith("line-")
          ? "line"
          : key.startsWith("circle-")
            ? "circle"
            : null;
      if (!kind) continue;
      (out[kind] ??= {})[key] = value;
    }
  }
  if (!out.fill && !out.line && !out.circle) {
    out.fill = { "fill-color": accent, "fill-opacity": 0.25 };
    out.line = { "line-color": accent, "line-width": 2 };
    out.circle = {
      "circle-color": accent,
      "circle-radius": 5,
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 1.5,
    };
  }
  return out;
}

async function fetchGeoJson(url: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetching ${url} failed: ${res.status} ${res.statusText}`);
  return res.json();
}

export class GeoJsonAdapter extends SourceAdapter<NormalizedGeoJson> {
  private srcId = `m0s-${this.def.id}`;
  /** what the source is fed: def.data, or its WGS84 copy when the document is in another CRS */
  private data: unknown;
  /** a URL whose features get their ids while it loads (feature-ids.ts) */
  private numbered = false;
  private ids: string[] = [];
  private interactive: string[] = [];
  private derivedLegend: LegendEntry[] = [];
  /** a host filter on the source itself — clustered layers only, see setFilter() */
  private sourceFilter: LayerFilter | undefined;

  get sourceIds(): string[] {
    return [this.srcId];
  }
  get layerIds(): string[] {
    return this.ids;
  }
  override get interactiveLayerIds(): string[] {
    return this.interactive;
  }

  private get clusterOpts(): { enabled: boolean; radius: number; maxZoom: number } {
    const c = this.def.cluster;
    if (c === true) return { enabled: true, radius: 50, maxZoom: 14 };
    if (typeof c === "object")
      return { enabled: c.enabled ?? true, radius: c.radius ?? 50, maxZoom: c.maxZoom ?? 14 };
    return { enabled: false, radius: 50, maxZoom: 14 };
  }

  /**
   * `crs` on the layer — or a legacy `crs` member in inline data — says the
   * coordinates are not WGS84: fetch the document here and reproject it once.
   * Otherwise def.data goes to MapLibre untouched, URLs included (loaded in
   * its worker, as before).
   */
  private async resolveData(): Promise<unknown> {
    const data = this.def.data;
    const declared = typeof data === "string" ? null : declaredGeoJsonCrs(data);
    const crs: CrsSource | null =
      layerCrs(this.def.crs) ?? (declared && !isWgs84Code(declared) ? { code: declared } : null);
    if (!crs || isWgs84Code(crs.code)) return data;
    const project = await projectorToWgs84(crs);
    const doc = typeof data === "string" ? await fetchGeoJson(data) : data;
    return project ? reprojectGeoJson(doc, project) : doc;
  }

  /**
   * Without `promoteId`, features that have no usable id get one, so that a
   * highlight or a host's feature state reaches one of them, and all of it.
   */
  private async numberFeatures(): Promise<void> {
    if (this.def.promoteId) return;
    if (typeof this.data === "string") {
      await ensureGeoJsonProtocol();
      this.numbered = true;
    } else this.data = withFeatureIds(this.data);
  }

  protected async addToMap(): Promise<void> {
    this.data = await this.resolveData();
    await this.numberFeatures();
    const { map, accent } = this.ctx;
    const cluster = this.clusterOpts;

    map.addSource(this.srcId, this.sourceSpec() as never);

    const zoomRange = {
      ...(this.def.minZoom !== undefined ? { minzoom: this.def.minZoom } : {}),
      ...(this.def.maxZoom !== undefined ? { maxzoom: this.def.maxZoom } : {}),
    };

    if (Array.isArray(this.def.style)) {
      /* full style-spec layers provided by the config author */
      this.derivedLegend = deriveFromStyleLayers(this.def.style);
      this.def.style.forEach((spec: StyleLayerSpec, i) => {
        const id = `m0l-${this.def.id}-${i}`;
        map.addLayer({ ...(spec as object), id, source: this.srcId, ...zoomRange } as never);
        this.ids.push(id);
        this.filterable.push({ layerId: id, name: spec.id, own: spec.filter });
        this.registerOpacity(id, spec.type, (spec as { paint?: Record<string, unknown> }).paint);
        if (spec.type !== "symbol") this.interactive.push(id);
      });
    } else {
      const expanded = expandSimpleStyle(this.def.style, accent);
      const notClustered = this.markable ?? null;
      /* Only summarise a style the author actually wrote. Without a `style` key we
         render fill + line + circle speculatively (the geometry is unknown until the
         data arrives), and turning that guess into legend swatches invents symbols
         the layer may never draw. */
      if (this.def.style) {
        for (const [kind, paint] of Object.entries(expanded)) {
          const entry = entryFromPaint(kind, paint);
          if (entry) this.derivedLegend.push(entry);
        }
      }

      if (expanded.fill) {
        const id = `m0l-${this.def.id}-fill`;
        const filter = ["==", ["geometry-type"], "Polygon"];
        map.addLayer({
          id,
          type: "fill",
          source: this.srcId,
          filter,
          paint: expanded.fill as never,
          ...zoomRange,
        } as never);
        this.ids.push(id);
        this.filterable.push({ layerId: id, internal: filter });
        this.interactive.push(id);
        this.registerOpacity(id, "fill", expanded.fill);
      }
      if (expanded.line) {
        const id = `m0l-${this.def.id}-line`;
        const filter = ["==", ["geometry-type"], "LineString"];
        map.addLayer({
          id,
          type: "line",
          source: this.srcId,
          filter,
          paint: expanded.line as never,
          ...zoomRange,
        } as never);
        this.ids.push(id);
        this.filterable.push({ layerId: id, internal: filter });
        this.interactive.push(id);
        this.registerOpacity(id, "line", expanded.line);
      }
      if (expanded.circle) {
        const id = `m0l-${this.def.id}-circle`;
        const filter = notClustered
          ? ["all", ["==", ["geometry-type"], "Point"], notClustered]
          : ["==", ["geometry-type"], "Point"];
        map.addLayer({
          id,
          type: "circle",
          source: this.srcId,
          filter: filter as never,
          paint: expanded.circle as never,
          ...zoomRange,
        } as never);
        this.ids.push(id);
        this.filterable.push({ layerId: id, internal: filter });
        this.interactive.push(id);
        this.registerOpacity(id, "circle", expanded.circle);
      }

      if (cluster.enabled) {
        /* cluster bubbles (no count label in v0 — needs glyphs; see docs/06-architecture.md) */
        const id = `m0l-${this.def.id}-cluster`;
        map.addLayer({
          id,
          type: "circle",
          source: this.srcId,
          filter: IS_CLUSTER as never,
          paint: {
            "circle-color": accent,
            "circle-opacity": 0.75,
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 2,
            "circle-radius": [
              "step",
              ["get", "point_count"],
              14,
              25,
              20,
              100,
              27,
            ],
          } as never,
        } as never);
        this.ids.push(id);
        /* not filterable: a cluster has no properties of its own. A host filter on a
           clustered layer goes on the source instead (setFilter), and the bubbles follow */
        this.interactive.push(id);
        this.registerOpacity(id, "circle", { "circle-opacity": 0.75 });
      }
    }
  }

  /** the source as MapLibre gets it — again whenever the host filter on it changes */
  private sourceSpec(): Record<string, unknown> {
    const cluster = this.clusterOpts;
    return {
      type: "geojson",
      data: this.numbered ? numberedGeoJsonUrl(this.data as string) : this.data,
      ...(cluster.enabled
        ? { cluster: true, clusterRadius: cluster.radius, clusterMaxZoom: cluster.maxZoom }
        : {}),
      ...(this.def.promoteId ? { promoteId: this.def.promoteId } : {}),
      ...(this.def.attribution ? { attribution: this.def.attribution } : {}),
      ...(this.sourceFilter !== undefined ? { filter: this.sourceFilter } : {}),
    };
  }

  /**
   * On a clustered layer a filter for the whole layer has to act before the
   * clustering: on the style layers it would hide every bubble (a cluster has
   * none of the features' properties) while the points it lets through stay
   * inside those bubbles. So it becomes the `filter` of the GeoJSON source,
   * and bubbles and counts follow it. A filter for one named style layer
   * (`styleLayer`) stays a style-layer filter, as on any other layer.
   */
  override setFilter(filter: LayerFilter | null, options: LayerFilterOptions = {}): boolean {
    if (!this.clusterOpts.enabled || options.styleLayer !== undefined) return super.setFilter(filter, options);
    const applied = this.setSourceFilter(filter ?? undefined);
    /* null puts the whole layer back as configured, named style layers included */
    return filter === null ? super.setFilter(null) && applied : applied;
  }

  /**
   * MapLibre has no setter for a source's filter, so the source is added anew,
   * and with it the style layers on it: as they are now (visibility, opacity,
   * filters set on them), each back in front of the layer it was in front of.
   * MapLibre validates the filter with the source; when it refuses, it reports
   * an `error` event and adds nothing — the previous source comes back then.
   */
  private setSourceFilter(filter: LayerFilter | undefined): boolean {
    const { map } = this.ctx;
    if (!map.getSource(this.srcId)) return false;
    if (sameFilter(this.sourceFilter, filter)) return true;

    const order = map.getLayersOrder();
    const mine = new Set(this.allLayerIds);
    const layers = order.flatMap((id, i) => {
      const layer = mine.has(id) ? map.getLayer(id) : undefined;
      return layer ? [{ spec: layer.serialize(), before: order.slice(i + 1).find((next) => !mine.has(next)) }] : [];
    });
    for (const { spec } of layers) map.removeLayer(spec.id);
    map.removeSource(this.srcId);

    const previous = this.sourceFilter;
    this.sourceFilter = filter;
    map.addSource(this.srcId, this.sourceSpec() as never);
    const applied = !!map.getSource(this.srcId);
    if (!applied) {
      this.sourceFilter = previous;
      map.addSource(this.srcId, this.sourceSpec() as never);
    }
    for (const { spec, before } of layers) map.addLayer(spec, before);
    FeatureStates.restore(map, { source: this.srcId }); // they went with the old source
    return applied;
  }

  protected override get stateSource(): string {
    return this.srcId;
  }

  protected override get markable(): unknown {
    return this.clusterOpts.enabled ? ["!", IS_CLUSTER] : undefined;
  }

  protected override autoLegend(): LegendSpec | null {
    return this.derivedLegend.length > 0
      ? { kind: "entries", entries: this.derivedLegend }
      : null;
  }

  override get zoomable(): boolean {
    return true;
  }

  private cachedBounds: [number, number, number, number] | null | undefined;

  override async bounds(): Promise<[number, number, number, number] | null> {
    if (this.def.bounds) return this.def.bounds;
    if (this.cachedBounds !== undefined) return this.cachedBounds;
    const { geojsonBounds } = await import("../bbox.js");
    const data = this.data ?? this.def.data;
    if (typeof data === "string") {
      try {
        const res = await fetch(data); // usually served from HTTP cache
        this.cachedBounds = res.ok ? geojsonBounds(await res.json()) : null;
      } catch {
        this.cachedBounds = null;
      }
    } else {
      this.cachedBounds = geojsonBounds(data);
    }
    return this.cachedBounds;
  }

  private registerOpacity(
    layerId: string,
    type: string,
    paint: Record<string, unknown> | undefined,
  ): void {
    for (const prop of OPACITY_PROPS[type] ?? []) {
      const value = paint?.[prop];
      const base = typeof value === "number" || Array.isArray(value) ? value : 1;
      this.opacityEntries.push([layerId, prop, base]);
    }
  }

  override async featureInfo(query: FeatureInfoQuery): Promise<AdapterFeatureInfo | null> {
    if (this.def.popup === false) return null;
    const { map } = this.ctx;
    const pad = 4;
    const box: [[number, number], [number, number]] = [
      [query.point.x - pad, query.point.y - pad],
      [query.point.x + pad, query.point.y + pad],
    ];
    const hits = map
      .queryRenderedFeatures(box, { layers: this.interactive.filter((id) => map.getLayer(id)) })
      .filter((f) => !this.isCluster(f));
    if (hits.length === 0) return null;
    /* de-duplicate (tiled sources can return a feature multiple times) */
    const seen = new Set<string>();
    const unique = hits.filter((f) => {
      const key = JSON.stringify(f.properties ?? {});
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return {
      layerId: this.def.id,
      layerTitle: this.def.title,
      popup: this.def.popup,
      features: unique.slice(0, 10).map((f) => (f.properties ?? {}) as Record<string, unknown>),
      highlightFeatures: unique.slice(0, 10).map((f) => ({
        type: "Feature" as const,
        geometry: f.geometry,
        properties: {},
      })),
      marks: unique.slice(0, 10).map((f) => this.markFor(f)),
    };
  }

  override isCluster(feature: MapGeoJSONFeature): boolean {
    const props = feature.properties;
    return this.clusterOpts.enabled &&
      feature.source === this.srcId &&
      this.ids.includes(feature.layer.id) &&
      feature.geometry.type === "Point" &&
      props?.cluster === true &&
      typeof props.cluster_id === "number" &&
      typeof props.point_count === "number";
  }

  /** click on a cluster bubble: ease to the zoom at which MapLibre splits it */
  override async expandCluster(feature: MapGeoJSONFeature): Promise<void> {
    if (!this.isCluster(feature)) return;
    const clusterId = feature.properties?.cluster_id;
    if (typeof clusterId !== "number" || feature.geometry.type !== "Point") return;
    const { map } = this.ctx;
    const source = map.getSource<GeoJSONSource>(this.srcId);
    if (!source) return;
    const zoom = await source.getClusterExpansionZoom(clusterId);
    map.easeTo({ center: feature.geometry.coordinates as [number, number], zoom });
  }
}
