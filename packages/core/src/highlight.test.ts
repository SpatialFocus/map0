import { describe, expect, it } from "vitest";
import { normalizeConfig, type LayerDef } from "@map0/schema";
import { isLegacyFilter } from "./adapters/types.js";
import type { CoreEvents } from "./events.js";
import { numberedGeoJsonUrl, usableId, withFeatureIds } from "./feature-ids.js";
import { wireFeatureInfo } from "./featureinfo.js";
import { HighlightManager } from "./highlight.js";
import { makeT } from "./i18n.js";
import { LayerManager } from "./layers.js";
import { Emitter } from "./signals.js";
import { fakeMap } from "./testing/fake-map.js";

const point = (id: unknown, name: string) => ({
  type: "Feature",
  ...(id === undefined ? {} : { id }),
  properties: { name },
  geometry: { type: "Point", coordinates: [0, 0] },
});
const collection = (...features: unknown[]) => ({ type: "FeatureCollection", features });

describe("feature ids for GeoJSON", () => {
  it("takes for an id what arrives in the tiles as one", () => {
    expect([0, 7, "7", "0012"].map(usableId)).toEqual([0, 7, 7, 12]);
    /* text becomes 0 or its leading digits on the way, so features would share an id */
    expect(["layer.12", "12-a", "", " 7", -1, 1.5, NaN, 2 ** 60, null, undefined, {}].map(usableId)).toEqual(Array(11).fill(null));
  });

  it("numbers the features that have none, around the ids that are there", () => {
    const doc = collection(point(undefined, "a"), point(2, "b"), point("layer.1", "c"), point("3", "d"), point(undefined, "e"));
    const before = structuredClone(doc);
    const out = withFeatureIds(doc) as { features: Array<{ id: unknown }> };
    expect(out.features.map((f) => f.id)).toEqual([1, 2, 4, "3", 5]);
    expect(doc).toEqual(before); // inline data is the config object
  });

  it("hands a document back as it is when there is nothing to do", () => {
    const doc = collection(point(5, "a"), point(6, "b"));
    expect(withFeatureIds(doc)).toBe(doc);
    expect(withFeatureIds(null)).toBeNull();
    const geometry = { type: "Point", coordinates: [0, 0] };
    expect(withFeatureIds(geometry)).toBe(geometry);
    expect(withFeatureIds(point(undefined, "a"))).toMatchObject({ id: 1 });
  });

  describe("from a URL", () => {
    /* loading through it is the smoke test's: MapLibre calls the protocol from its worker */
    it("goes through map0's protocol, encoded as one part", () => {
      expect(numberedGeoJsonUrl("https://e.org/a b.geojson?x=1&y=2")).toBe(
        "m0geojson://https%3A%2F%2Fe.org%2Fa%2520b.geojson%3Fx%3D1%26y%3D2",
      );
    });

    it("leaves alone what fetch() cannot load, and what is no URL", () => {
      expect(numberedGeoJsonUrl("pmtiles://https://e.org/x")).toBe("pmtiles://https://e.org/x");
      expect(numberedGeoJsonUrl("/trees.json")).toBe("/trees.json"); // no page to resolve it against in this test
    });
  });

  it("leaves a layer with a promoteId alone", async () => {
    const source = async (def: object) => {
      const { map } = await setup([{ type: "geojson", id: "g", title: "G", data: "https://e.org/x.geojson", ...def } as never]);
      return (map.getSource("m0s-g") as { data: unknown }).data;
    };
    expect(await source({})).toMatch(/^m0geojson:/);
    expect(await source({ data: collection(point("layer.1", "a")) })).toMatchObject({ features: [{ id: 1 }] });
    expect(await source({ promoteId: "code" })).toBe("https://e.org/x.geojson");
    expect(await source({ promoteId: "code", data: collection(point("layer.1", "a")) })).toMatchObject({ features: [{ id: "layer.1" }] });
  });
});

/** a map with `layers`, wired for clicks and hover; `hits` is what the pointer is over, top-most first */
async function setup(layers: LayerDef[]) {
  const map = fakeMap();
  const handlers = new Map<string, (e: unknown) => unknown>();
  const manager = new LayerManager(map as never, normalizeConfig({ version: 1, basemaps: [{ type: "empty" }], layers }));
  await manager.mountAll({ map: map as never, accent: "#123456" });
  const highlight = new HighlightManager(map as never, "#123456");
  const emitter = new Emitter<CoreEvents>();
  const clicks: CoreEvents["featureclick"][] = [];
  const hovers: CoreEvents["featurehover"][] = [];
  emitter.on("featureclick", (e) => clicks.push(e));
  emitter.on("featurehover", (e) => hovers.push(e));
  let hits: unknown[] = [];
  let locked = false;
  const on = map.on.getMockImplementation()!;
  map.on.mockImplementation((type: string, handler: never) => {
    handlers.set(type, handler);
    on(type, handler);
  });
  Object.assign(map, {
    getCanvas: () => ({ style: {} }),
    queryRenderedFeatures: (_at: unknown, { layers: ids }: { layers: string[] }) =>
      hits.filter((h) => ids.includes((h as { layer: { id: string } }).layer.id)),
  });
  wireFeatureInfo(map as never, manager, emitter, highlight, makeT("en"), () => locked);
  const event = { point: { x: 10, y: 10 }, lngLat: { lng: 0, lat: 0 } };
  const over = (...next: unknown[]) => { hits = next; };
  return {
    map, manager, highlight, clicks, hovers,
    click: async (...next: unknown[]) => { over(...next); await handlers.get("click")!(event); },
    move: (...next: unknown[]) => { over(...next); handlers.get("mousemove")!(event); },
    leave: () => handlers.get("mouseout")!(event),
    lock: () => { locked = true; },
    copies: () => ((map.getSource("m0s-highlight") as { data?: { features: GeoJSON.Feature[] } })?.data?.features ?? []),
  };
}

const parcels: LayerDef = {
  type: "vector", id: "parcels", title: "Parcels", url: "https://tiles.test/{z}/{x}/{y}.pbf", sourceLayer: "parcels",
  style: [{ type: "fill", paint: { "fill-color": "#ccc" } }, { type: "symbol", "source-layer": "labels", layout: {} }],
};
const roads: LayerDef = {
  type: "geojson", id: "roads", title: "Roads", data: collection(point(1, "a")) as never,
  style: [{ type: "line", paint: { "line-color": "#333" } }],
};
const hit = (layer: string, id: unknown, properties: object = {}, sourceLayer?: string) => ({
  type: "Feature", layer: { id: layer }, id, properties, sourceLayer, source: `m0s-${layer.split("-")[1]}`,
  geometry: { type: "Point", coordinates: [1, 2] },
});
const parcel = (id: unknown, properties: object = { number: id }) => hit("m0l-parcels-0", id, properties, "parcels");
const road = (id: unknown, properties: object = {}) => hit("m0l-roads-0", id, properties);
const SELECTED = { "map0-selected": true };
const HOVERED = { "map0-hover": true };

describe("selection highlight", () => {
  it("marks a feature with an id on its own source, and moves the mark with the next click", async () => {
    const { map, click, clicks, copies } = await setup([roads, parcels]);
    await click(parcel(17));
    expect(map.featureStates("m0s-parcels")).toEqual({ "parcels/17": SELECTED });
    await click(parcel(23), road(1));
    expect(map.featureStates("m0s-parcels")).toEqual({ "parcels/23": SELECTED });
    expect(map.featureStates("m0s-roads")).toEqual({ "/1": SELECTED });
    expect(copies()).toEqual([]);
    /* how map0 finds its features again is no business of the host page */
    expect(clicks[0]!.results[0]).not.toHaveProperty("marks");
    expect(clicks[0]!.results[0]!.highlightFeatures).toHaveLength(1);
    await click();
    expect(map.featureStates("m0s-parcels")).toEqual({});
    expect(map.featureStates("m0s-roads")).toEqual({});
  });

  it("draws the highlight directly above its layer, from the first click on", async () => {
    /* drawn bottom-up: roads are configured first, so they lie on top */
    const { map, manager, click } = await setup([roads, parcels]);
    const before = map.getLayersOrder();
    expect(before).toEqual(["m0l-parcels-0", "m0l-parcels-1", "m0l-roads-0"]);
    await click(parcel(17));
    expect(map.getLayersOrder()).toEqual([
      "m0l-parcels-0", "m0l-parcels-1", "m0h-parcels-0-fill", "m0h-parcels-0-line", "m0h-parcels-0-circle", "m0l-roads-0",
    ]);
    /* only for the source layer that can be clicked, not the labels' */
    expect(map.getLayer("m0h-parcels-0-fill")).toMatchObject({ source: "m0s-parcels", "source-layer": "parcels" });
    const handle = manager.all.find((l) => l.def.id === "parcels")!;
    expect(handle.layerIds).toEqual(["m0l-parcels-0", "m0l-parcels-1"]);
    expect([...manager.overlayIds.layers]).toContain("m0h-parcels-0-fill"); // kept on a basemap switch
    await click(parcel(23));
    expect(map.getLayersOrder()).toHaveLength(6);
  });

  it("copies the geometry of a feature without an id, above the top-most layer it is from", async () => {
    const lines = { ...roads, id: "lines" } as LayerDef;
    const { map, click, copies, highlight } = await setup([lines, roads, parcels]);
    await click(road(undefined), parcel(undefined));
    expect(copies().map((f) => f.properties)).toEqual([SELECTED, SELECTED]);
    const order = map.getLayersOrder();
    const top = order.indexOf("m0l-roads-0");
    expect(order.slice(top + 1)).toEqual(["m0l-highlight-fill", "m0l-highlight-line", "m0l-highlight-circle", "m0l-lines-0"]);
    /* the location marker belongs to no layer and stays on top */
    highlight.set([point(undefined, "here") as never], "location");
    expect(copies()).toHaveLength(1);
    expect(map.getLayersOrder().at(-1)).toBe("m0l-highlight-circle");
    highlight.clear("location");
    expect(copies()).toEqual([]);
  });

  it("does not trust an id two features share, from then on", async () => {
    const { map, click, copies } = await setup([parcels]);
    /* tiles that number their features each for itself */
    map.querySourceFeatures.mockReturnValue([parcel(1, { number: "A" }), parcel(1, { number: "B" })] as never);
    await click(parcel(1, { number: "A" }));
    expect(map.featureStates("m0s-parcels")).toEqual({});
    expect(copies()).toHaveLength(1);
    map.querySourceFeatures.mockReturnValue([]);
    await click(parcel(2));
    expect(map.featureStates("m0s-parcels")).toEqual({});
    expect(copies()).toHaveLength(1);
  });

  it("takes the author's word for a promoteId", async () => {
    const { map, click } = await setup([{ ...parcels, promoteId: "number" } as LayerDef]);
    await click(parcel(17));
    expect(map.querySourceFeatures).not.toHaveBeenCalled();
    expect(map.featureStates("m0s-parcels")).toEqual({ "parcels/17": SELECTED });
  });

  it("survives a basemap switch and a host page clearing its own states", async () => {
    const { map, manager, click, highlight } = await setup([parcels]);
    await click(parcel(17));
    manager.setFeatureState("parcels", 17, { mine: 1 });
    map.switchStyle();
    expect(map.featureStates("m0s-parcels")).toEqual({ "parcels/17": { ...SELECTED, mine: 1 } });
    manager.removeFeatureState("parcels");
    expect(map.featureStates("m0s-parcels")).toEqual({ "parcels/17": SELECTED });
    highlight.clear();
    expect(map.featureStates("m0s-parcels")).toEqual({});
  });

  it("goes with its layer: hidden with it, filtered with it, removed with it", async () => {
    const { map, manager, click } = await setup([roads]);
    const id = (await manager.addLayer({ ...parcels, id: "added" } as never))!;
    const added = (n: number) => hit("m0l-added-0", n, {}, "parcels");
    const onlyFields = ["==", ["get", "kind"], "field"];
    manager.setFilter(id, onlyFields);
    await click(added(17));
    const POLYGON = ["==", ["geometry-type"], "Polygon"];
    expect(map.getFilter("m0h-added-0-fill")).toEqual(["all", POLYGON, onlyFields]);
    expect(map.getFilter("m0h-added-0-line")).toEqual(onlyFields);
    manager.setFilter(id, null);
    expect(map.getFilter("m0h-added-0-fill")).toEqual(POLYGON);
    expect(map.getFilter("m0h-added-0-line")).toBeUndefined();
    /* the old filter syntax works on a style layer but cannot be combined with ours */
    manager.setFilter(id, ["==", "kind", "field"]);
    expect(map.getFilter("m0h-added-0-fill")).toEqual(POLYGON);

    manager.setVisibility(id, false);
    expect(map.setLayoutProperty).toHaveBeenCalledWith("m0h-added-0-fill", "visibility", "none");
    manager.removeLayer(id);
    expect(map.getLayersOrder()).toEqual(["m0l-roads-0"]);
    await click(); // the selection was on the removed layer
  });

  it("stays above its layer when a filter on a clustered layer replaces the source", async () => {
    const pois: LayerDef = { type: "geojson", id: "pois", title: "POIs", cluster: true, data: collection(point(1, "a")) as never };
    const { map, manager, click } = await setup([roads, pois]);
    await click(hit("m0l-pois-circle", 1));
    const order = map.getLayersOrder();
    expect(order.indexOf("m0h-pois-0-circle")).toBeGreaterThan(order.indexOf("m0l-pois-cluster"));
    /* a bubble may have the id of a feature */
    expect(JSON.stringify(map.getFilter("m0h-pois-0-circle"))).toContain("point_count");
    expect(manager.setFilter("pois", ["==", ["get", "name"], "a"])).toBe(true);
    expect(map.getLayersOrder()).toEqual(order);
    expect(map.featureStates("m0s-pois")).toEqual({ "/1": SELECTED });
  });
});

describe("hover mark", () => {
  const marked = { ...parcels, hover: { highlight: true } } as LayerDef;

  it("is opt-in", async () => {
    const { map, move, hovers } = await setup([{ ...parcels, hover: { content: "{{number}}" } } as LayerDef]);
    move(parcel(17));
    expect(hovers).toEqual([{ point: [10, 10], html: "17" }]);
    expect(map.setFeatureState).not.toHaveBeenCalled();
  });

  it("follows the pointer, works without a tooltip, and leaves the selection alone", async () => {
    const { map, click, move, leave, hovers } = await setup([marked]);
    await click(parcel(17));
    move(parcel(17));
    expect(map.featureStates("m0s-parcels")).toEqual({ "parcels/17": { ...SELECTED, ...HOVERED } });
    map.setFeatureState.mockClear();
    move(parcel(17));
    expect(map.setFeatureState).not.toHaveBeenCalled(); // same feature, nothing to do
    move(parcel(23));
    expect(map.featureStates("m0s-parcels")).toEqual({ "parcels/17": SELECTED, "parcels/23": HOVERED });
    leave();
    expect(map.featureStates("m0s-parcels")).toEqual({ "parcels/17": SELECTED });
    expect(hovers).toEqual([]);
  });

  it("marks the feature the tooltip describes: the top-most with either", async () => {
    const tip = { ...roads, hover: { content: "{{name}}" } } as LayerDef;
    const { map, move, hovers } = await setup([tip, marked]);
    move(road(1, { name: "A 1" }), parcel(17));
    expect(hovers.at(-1)).toMatchObject({ html: "A 1" });
    expect(map.featureStates("m0s-parcels")).toEqual({});
    move(parcel(17));
    expect(hovers.at(-1)).toBeNull();
    expect(map.featureStates("m0s-parcels")).toEqual({ "parcels/17": HOVERED });
  });

  it("copies the geometry where there is no id", async () => {
    const { move, leave, copies } = await setup([marked]);
    move(parcel(undefined, { name: "x" }));
    expect(copies().map((f) => f.properties)).toEqual([HOVERED]);
    leave();
    expect(copies()).toEqual([]);
  });

  it("never marks a cluster bubble, and goes away while measuring", async () => {
    const pois = { type: "geojson", id: "pois", title: "POIs", cluster: true, hover: { content: "{{name}}", highlight: true }, data: collection(point(1, "a")) } as LayerDef;
    const { map, move, lock, hovers, copies } = await setup([pois]);
    move(hit("m0l-pois-cluster", 1, { cluster: true, cluster_id: 1, point_count: 3 }));
    expect(hovers.at(-1)).toMatchObject({ html: "3 features" });
    expect(map.featureStates("m0s-pois")).toEqual({});
    expect(copies()).toEqual([]);
    move(hit("m0l-pois-circle", 1, { name: "a" }));
    expect(map.featureStates("m0s-pois")).toEqual({ "/1": HOVERED });
    lock();
    move(hit("m0l-pois-circle", 1, { name: "a" }));
    expect(map.featureStates("m0s-pois")).toEqual({});
    expect(hovers.at(-1)).toBeNull();
  });
});

it("tells MapLibre's two filter syntaxes apart", () => {
  const legacy = [["==", "kind", "a"], ["in", "kind", "a", "b"], ["!in", "kind", "a"], ["all", ["has", "x"], ["==", "$type", "Point"]], ["has", "$id"]];
  const expressions = [["==", ["get", "kind"], "a"], ["in", ["get", "n"], ["literal", [1]]], ["has", "x"], ["all", ["has", "x"], ["!", ["has", "y"]]], true, undefined];
  expect(legacy.map(isLegacyFilter)).toEqual(legacy.map(() => true));
  expect(expressions.map(isLegacyFilter)).toEqual(expressions.map(() => false));
});
