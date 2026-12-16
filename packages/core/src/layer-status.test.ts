import { describe, expect, it } from "vitest";
import { normalizeConfig, type LayerDef } from "@map0/schema";
import { LayerManager } from "./layers.js";
import { fakeMap } from "./testing/fake-map.js";

/** a mounted layer and the events MapLibre 6.22 sends for its source, as recorded in a browser */
async function mounted(layer: LayerDef) {
  const map = fakeMap();
  const manager = new LayerManager(
    map as never,
    normalizeConfig({ version: 1, basemaps: [{ type: "empty" }], layers: [layer] }),
  );
  await manager.mountAll({ map: map as never, accent: "#123456" });
  const sourceId = `m0s-${layer.id}`;
  const data = (event: object, isSourceLoaded: boolean) => map.fire("sourcedata", { sourceId, isSourceLoaded, ...event });
  return {
    status: () => manager.state.value[0]!.status,
    /** the source itself: its GeoJSON, TileJSON or PMTiles header */
    sourceFails: () => map.fire("error", { sourceId, isSourceLoaded: true }),
    tileFails: () => map.fire("error", { sourceId, isSourceLoaded: false, tile: { state: "errored" } }),
    tileLoads: ({ last }: { last: boolean }) => data({ tile: { state: "loaded" } }, last),
    /** a raster tile answered with 404: no error, but no data either */
    tileMissing: ({ last }: { last: boolean }) => data({ tile: { state: "errored" } }, last),
    /** a tile still under way that is not needed any more, and was the last one */
    tileGivenUp: () => map.fire("sourcedataabort", { sourceId, isSourceLoaded: true, tile: { state: "loading" } }),
    /** a source (added again) got its data and starts on its tiles */
    sourceLoads: () => {
      data({ sourceDataType: "metadata" }, false);
      data({ sourceDataType: "content" }, false);
    },
    /** its layers were shown or hidden, by the user or by the zoom range */
    visibility: () => data({ sourceDataType: "visibility" }, true),
    noTilesInView: () => data({ sourceDataType: "idle" }, true),
  };
}

const places: LayerDef = { type: "geojson", id: "places", title: "Places", data: "https://data.test/places.geojson" };
const tilejson: LayerDef = {
  type: "vector", id: "roads", title: "Roads", url: "https://tiles.test/roads.json", sourceLayer: "roads",
  style: [{ type: "line", paint: { "line-color": "#333" } }],
};
const ortho: LayerDef = { type: "raster", id: "ortho", title: "Ortho", url: "https://tiles.test/{z}/{x}/{y}.png" };
const wms: LayerDef = { type: "wms", id: "wms", title: "WMS", url: "https://wms.test/", layers: "a" };

describe("layer status", () => {
  it.each([places, tilejson])("stays in error when the source of a $type layer failed", async (layer) => {
    const { status, sourceFails, visibility } = await mounted(layer);
    expect(status()).toBe("loading");
    sourceFails();
    expect(status()).toBe("error");
    visibility(); // MapLibre's next frame, or the user's checkbox
    expect(status()).toBe("error");
  });

  it("is ready once a failed source has loaded after all, with or without tiles in view", async () => {
    /* a basemap switch adds the sources again, and they load again */
    const shown = await mounted(places);
    shown.sourceFails();
    shown.sourceLoads();
    expect(shown.status()).toBe("error");
    shown.tileLoads({ last: true });
    expect(shown.status()).toBe("ready");

    const hidden = await mounted(places);
    hidden.sourceFails();
    hidden.sourceLoads();
    hidden.noTilesInView();
    expect(hidden.status()).toBe("ready");
  });

  it.each([ortho, wms])("recovers from a single failed tile of a $type layer", async (layer) => {
    const { status, sourceLoads, tileFails, tileLoads } = await mounted(layer);
    sourceLoads();
    tileFails();
    tileLoads({ last: false });
    expect(status()).toBe("error");
    tileLoads({ last: true });
    expect(status()).toBe("ready");
  });

  it("recovers when the last tile to arrive is one the server does not have", async () => {
    const { status, sourceLoads, tileFails, tileLoads, tileMissing } = await mounted(ortho);
    sourceLoads();
    tileFails();
    tileLoads({ last: false });
    tileMissing({ last: true });
    expect(status()).toBe("ready");
  });

  it("recovers when MapLibre gives up the parent it asked for in place of the failed tile", async () => {
    const { status, sourceLoads, tileFails, tileLoads, tileGivenUp } = await mounted(ortho);
    sourceLoads();
    tileFails();
    tileLoads({ last: false });
    expect(status()).toBe("error");
    tileGivenUp();
    expect(status()).toBe("ready");
  });

  it("stays in error while no tile loads, whatever else MapLibre reports", async () => {
    const { status, sourceLoads, tileFails, tileMissing, tileGivenUp, visibility } = await mounted(ortho);
    sourceLoads();
    tileFails();
    tileMissing({ last: true });
    tileGivenUp();
    visibility();
    expect(status()).toBe("error");
  });

  it("is ready when the server has no tile here, which is no error", async () => {
    const { status, sourceLoads, tileMissing } = await mounted(ortho);
    sourceLoads();
    tileMissing({ last: true });
    expect(status()).toBe("ready");
  });
});
