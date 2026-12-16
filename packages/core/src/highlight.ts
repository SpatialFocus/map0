import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import type { Feature } from "geojson";
import type { OverlayIds } from "./basemaps.js";
import type { FeatureId } from "./feature-states.js";

/** what a feature is highlighted for: the key of its feature state, or of a copy's properties */
export type HighlightKey = "map0-selected" | "map0-hover";

/** a feature the map can find again by its id */
export interface FeatureMark {
  id: FeatureId;
  sourceLayer?: string;
}

/** the part of a layer adapter the highlight needs */
export interface HighlightableLayer {
  readonly def: { id: string };
  /** every MapLibre layer drawn for it, to find its place in the stack */
  readonly allLayerIds: readonly string[];
  mark(mark: FeatureMark, key: HighlightKey): void;
  unmark(mark: FeatureMark, key: HighlightKey): void;
}

/** a feature to highlight; without a `mark` only a copy of its geometry can do it */
export interface HighlightTarget {
  layer: HighlightableLayer;
  feature: Feature;
  mark?: FeatureMark | null;
}

/** how strong the hover mark is next to the selection */
const HOVER_STRENGTH = 0.5;

/**
 * The highlight, one style layer per geometry type. `is` reads a key — from the
 * feature state on a layer's own source, from the properties of a copy.
 */
export function highlightLayers(accent: string, is: (key: HighlightKey) => unknown[]) {
  const strength = (full: number): unknown[] => [
    "case",
    is("map0-selected"),
    full,
    is("map0-hover"),
    full * HOVER_STRENGTH,
    0,
  ];
  return [
    {
      type: "fill",
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: { "fill-color": accent, "fill-opacity": strength(0.22) },
    },
    {
      type: "line",
      filter: undefined, // lines and the outlines of polygons
      paint: { "line-color": accent, "line-width": 2.5, "line-opacity": strength(1) },
    },
    {
      type: "circle",
      filter: ["==", ["geometry-type"], "Point"],
      paint: {
        "circle-radius": 10,
        "circle-color": accent,
        "circle-opacity": strength(0.25),
        "circle-stroke-color": accent,
        "circle-stroke-width": 2.5,
        "circle-stroke-opacity": strength(1),
      },
    },
  ];
}

/** the layer directly above all of `ids`, for addLayer/moveLayer; undefined = on top */
export function layerAbove(map: MapLibreMap, ids: readonly string[], ignore: readonly string[] = []): string | undefined {
  const order = map.getLayersOrder().filter((id) => !ignore.includes(id));
  const top = Math.max(-1, ...ids.map((id) => order.indexOf(id)));
  return top < 0 ? undefined : order[top + 1];
}

/**
 * Selection highlight for clicked features (F5.7) and the mark under the pointer.
 *
 * A feature with an id is highlighted where it is drawn, through feature state on
 * its own source: all of it, in every tile and at every zoom level. The geometry
 * a hit test returns is only what the hit tile holds, cut at the tile's edge —
 * copying it into a source of our own is what is left for features without ids.
 */
export class HighlightManager {
  readonly sourceId = "m0s-highlight";
  readonly layerIds = ["m0l-highlight-fill", "m0l-highlight-line", "m0l-highlight-circle"];

  private selected: HighlightTarget[] = [];
  private hovered: HighlightTarget | null = null;
  private hoverKey: string | null = null;
  /** who set what is showing — "location" for the marker of `showLocation` */
  private owner?: string;
  /** features that belong to no layer (the location marker) */
  private loose: Feature[] = [];

  constructor(
    private readonly map: MapLibreMap,
    private readonly accent: string,
  ) {}

  get ids(): OverlayIds {
    return { sources: new Set([this.sourceId]), layers: new Set(this.layerIds) };
  }

  /** highlight what a click hit, instead of everything before */
  select(targets: HighlightTarget[]): void {
    this.unselect();
    this.selected = targets;
    for (const { layer, mark } of targets) if (mark) layer.mark(mark, "map0-selected");
    this.drawCopies();
  }

  /**
   * Mark the feature under the pointer, null for none. `key` tells features
   * apart: called on every move, this does something only when it changes.
   */
  hover(key: string | null, target?: () => HighlightTarget): void {
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    const before = this.hovered;
    if (before?.mark) before.layer.unmark(before.mark, "map0-hover");
    this.hovered = key !== null && target ? target() : null;
    if (this.hovered?.mark) this.hovered.layer.mark(this.hovered.mark, "map0-hover");
    if ((before && !before.mark) || (this.hovered && !this.hovered.mark)) this.drawCopies();
  }

  /** show features of no layer, above everything, instead of the selection */
  set(features: Feature[], owner?: string): void {
    this.unselect();
    this.owner = owner;
    this.loose = features;
    this.drawCopies();
  }

  /** clear everything, or with `owner` only while that owner's features are still showing */
  clear(owner?: string): void {
    if (owner !== undefined && owner !== this.owner) return;
    this.unselect();
    this.drawCopies();
  }

  private unselect(): void {
    for (const { layer, mark } of this.selected) if (mark) layer.unmark(mark, "map0-selected");
    this.selected = [];
    this.loose = [];
    this.owner = undefined;
  }

  private drawCopies(): void {
    const copy = (feature: Feature, key: HighlightKey): Feature => ({
      type: "Feature",
      geometry: feature.geometry,
      properties: { [key]: true },
    });
    const selected = this.selected.filter((t) => !t.mark);
    const hovered = this.hovered && !this.hovered.mark ? [this.hovered] : [];
    const features = [
      ...hovered.map((t) => copy(t.feature, "map0-hover")),
      ...selected.map((t) => copy(t.feature, "map0-selected")),
      ...this.loose.map((feature) => copy(feature, "map0-selected")),
    ];
    if (features.length > 0) {
      this.ensure();
      /* directly above the layers the copies are from, like the marks; one source, so
         above the top-most of them */
      const owners = [...hovered, ...selected].flatMap((t) => [...t.layer.allLayerIds]);
      const before = this.loose.length > 0 ? undefined : layerAbove(this.map, owners, this.layerIds);
      for (const id of this.layerIds) this.map.moveLayer(id, before);
    }
    (this.map.getSource(this.sourceId) as GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features,
    } as never);
  }

  private ensure(): void {
    if (this.map.getSource(this.sourceId)) return;
    this.map.addSource(this.sourceId, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    highlightLayers(this.accent, (key) => ["boolean", ["get", key], false]).forEach(({ type, filter, paint }, i) =>
      this.map.addLayer({
        id: this.layerIds[i]!,
        type,
        source: this.sourceId,
        ...(filter ? { filter } : {}),
        paint,
      } as never),
    );
  }
}
