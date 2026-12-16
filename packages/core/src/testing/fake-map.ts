import { vi } from "vitest";

type LayerSpec = { id: string; filter?: unknown };

/**
 * The slice of a MapLibre map the LayerManager and the adapters touch — enough
 * to mount layers in a unit test, with no WebGL and no DOM. Adding a source
 * twice throws, like the real map.
 */
export function fakeMap() {
  const sources = new Map<string, unknown>();
  /* in style order, bottom first */
  let specs: LayerSpec[] = [];
  const find = (id: string) => specs.find((spec) => spec.id === id);
  /* like MapLibre: states live with their source and are gone when it is */
  type Target = { source: string; sourceLayer?: string; id?: string | number };
  const states = new Map<string, Record<string, Record<string, unknown>>>();
  const listeners: Array<[type: string, handler: () => void]> = [];
  const stateOf = ({ source, sourceLayer = "", id }: Target) => {
    if (!sources.has(source)) throw new Error("Style is not done loading.");
    if ((sources.get(source) as { type?: string }).type === "vector" && !sourceLayer) throw new Error("sourceLayer missing");
    const ofSource = states.get(source) ?? {};
    states.set(source, ofSource);
    return (ofSource[`${sourceLayer}/${id}`] ??= {});
  };
  return {
    setFeatureState: vi.fn((target: Target, state: Record<string, unknown>) => {
      Object.assign(stateOf(target), state);
    }),
    removeFeatureState: vi.fn((target: Target, key: string) => {
      delete stateOf(target)[key];
    }),
    /** the features that carry state: "<source layer>/<id>" → state */
    featureStates: (source: string) =>
      Object.fromEntries(Object.entries(states.get(source) ?? {}).filter(([, state]) => Object.keys(state).length > 0)),
    /** what setStyle() with map0's transformStyle does: same sources, new ones to MapLibre */
    switchStyle: (during: () => void = () => {}) => {
      const kept = [...sources];
      sources.clear();
      states.clear();
      during();
      for (const [id, source] of kept) sources.set(id, source);
      for (const [type, handler] of listeners) if (type === "style.load") handler();
    },
    /** an event from MapLibre, to everyone who listens */
    fire: (type: string, event: object) => {
      for (const [on, handler] of listeners) if (on === type) (handler as (e: object) => void)(event);
    },
    /* like MapLibre: the filter lives on the layer, getFilter hands out a copy */
    setFilter: vi.fn((id: string, filter: unknown) => {
      const spec = find(id);
      if (spec) spec.filter = filter ?? undefined;
    }),
    getFilter: (id: string) => structuredClone(find(id)?.filter),
    on: vi.fn((type: string, handler: () => void) => {
      listeners.push([type, handler]);
    }),
    off: vi.fn(),
    getZoom: () => 5,
    addSource: (id: string, spec: object) => {
      if (sources.has(id)) throw new Error("duplicate source");
      const source = { ...spec };
      /* not enumerable: tests compare sources with the spec they were given */
      Object.defineProperty(source, "setData", { value: (data: unknown) => Object.assign(source, { data }) });
      sources.set(id, source);
    },
    querySourceFeatures: vi.fn((): unknown[] => []),
    getSource: (id: string) => sources.get(id),
    removeSource: (id: string) => {
      states.delete(id);
      return sources.delete(id);
    },
    /* like MapLibre: on top, or below the layer named `before` */
    addLayer: (spec: LayerSpec, before?: string) => {
      const at = before === undefined ? -1 : specs.findIndex((other) => other.id === before);
      if (at < 0) specs.push(spec);
      else specs.splice(at, 0, spec);
    },
    getLayer: (id: string) => {
      const spec = find(id);
      return spec && { ...spec, serialize: () => structuredClone(spec) };
    },
    getLayersOrder: () => specs.map((spec) => spec.id),
    moveLayer: (id: string, before?: string) => {
      const spec = find(id)!;
      specs = specs.filter((other) => other !== spec);
      const at = before === undefined ? -1 : specs.findIndex((other) => other.id === before);
      if (at < 0) specs.push(spec);
      else specs.splice(at, 0, spec);
    },
    removeLayer: (id: string) => {
      specs = specs.filter((spec) => spec.id !== id);
    },
    setLayoutProperty: vi.fn(),
    setPaintProperty: vi.fn(),
  };
}
