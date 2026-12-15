/**
 * The feature states a host page sets through `api.layers.setFeatureState`,
 * kept beside MapLibre's own. MapLibre stores them with the source, so they are
 * gone whenever the source is added anew: on every basemap switch (setStyle),
 * when the filter of a clustered layer changes, and in the map the print dialog
 * renders. This copy puts them back.
 */
import type { Map as MapLibreMap } from "maplibre-gl";

/** where a state goes: a source, and on vector tiles one of its source layers */
export interface FeatureStateTarget {
  source: string;
  sourceLayer?: string;
}

export type FeatureId = string | number;

interface Entry {
  target: FeatureStateTarget & { id: FeatureId };
  state: Record<string, unknown>;
}

/* MapLibre compares ids as strings: 17 and "17" are one feature */
const keyOf = ({ sourceLayer = "" }: FeatureStateTarget, id: FeatureId): string => `${sourceLayer}\u0000${id}`;

const stores = new WeakMap<MapLibreMap, FeatureStates>();

export class FeatureStates {
  private readonly bySource = new Map<string, Map<string, Entry>>();

  private constructor(private readonly map: MapLibreMap) {
    map.on("style.load", () => this.applyTo(map));
  }

  /** the states of one map — created with the first one set on it */
  static of(map: MapLibreMap): FeatureStates {
    let store = stores.get(map);
    if (!store) stores.set(map, (store = new FeatureStates(map)));
    return store;
  }

  /** the states of a map, when any were ever set on it */
  static peek(map: MapLibreMap): FeatureStates | undefined {
    return stores.get(map);
  }

  /** merged into what the feature has already, like MapLibre does */
  set(target: FeatureStateTarget, id: FeatureId, state: Record<string, unknown>): void {
    let entries = this.bySource.get(target.source);
    if (!entries) this.bySource.set(target.source, (entries = new Map()));
    const key = keyOf(target, id);
    const entry: Entry = entries.get(key) ?? { target: { ...target, id }, state: {} };
    Object.assign(entry.state, state);
    entries.set(key, entry);
    /* between setStyle() and style.load there is no source (and MapLibre throws):
       applyTo() catches up */
    if (this.map.getSource(target.source)) this.map.setFeatureState(entry.target, state);
  }

  /**
   * Remove one key of a feature's state, the feature's whole state, or — without
   * an id — the states of a source layer or of the whole source.
   *
   * Always key by key, and only keys that were set. MapLibre's shorter calls miss
   * changes it has not drawn yet: mark A, clear everything, mark B within one
   * frame leaves A marked, which is what a pointer moving quickly does.
   */
  remove(target: FeatureStateTarget, id?: FeatureId, key?: string): void {
    const entries = this.bySource.get(target.source);
    if (!entries) return;
    const onMap = !!this.map.getSource(target.source);
    const matching =
      id !== undefined
        ? [keyOf(target, id)]
        : [...entries].flatMap(([k, { target: t }]) =>
            target.sourceLayer === undefined || t.sourceLayer === target.sourceLayer ? [k] : [],
          );
    for (const k of matching) {
      const entry = entries.get(k);
      if (!entry) continue;
      for (const name of key === undefined ? Object.keys(entry.state) : [key]) {
        if (!Object.hasOwn(entry.state, name)) continue;
        delete entry.state[name];
        if (onMap) this.map.removeFeatureState(entry.target, name);
      }
      if (Object.keys(entry.state).length === 0) entries.delete(k);
    }
  }

  /** the source is gone for good: a layer added under the same id starts clean */
  forget(source: string): void {
    this.bySource.delete(source);
  }

  /** set every state again — on this map after a style change, or on a copy of it */
  applyTo(map: MapLibreMap, only?: string): void {
    for (const [source, entries] of this.bySource) {
      if ((only !== undefined && source !== only) || !map.getSource(source)) continue;
      for (const { target, state } of entries.values()) map.setFeatureState(target, { ...state });
    }
  }
}
