import { describe, expect, it } from "vitest";
import { mergeConfigs, normalizeConfig, resolveConfigExtends, validateConfig } from "./index.js";
import type { Map0Config } from "./index.js";

const minimal: Map0Config = {
  version: 1,
  basemaps: [{ type: "style", url: "https://example.org/style.json" }],
};

describe("validateConfig", () => {
  it("accepts a minimal config", () => {
    const r = validateConfig(minimal);
    expect(r.valid).toBe(true);
    expect(r.errors).toEqual([]);
  });

  it("rejects non-objects with $ path", () => {
    const r = validateConfig("nope");
    expect(r.valid).toBe(false);
    expect(r.errors[0]?.path).toBe("$");
  });

  it("requires version 1", () => {
    const r = validateConfig({ ...minimal, version: 2 });
    expect(r.errors.some((e) => e.path === "$.version")).toBe(true);
  });

  it("requires at least one basemap", () => {
    const r = validateConfig({ version: 1, basemaps: [] });
    expect(r.errors.some((e) => e.path === "$.basemaps")).toBe(true);
  });

  it("flags a wms layer without url/layers, with precise paths", () => {
    const r = validateConfig({
      ...minimal,
      layers: [{ type: "group", children: [{ type: "wms", title: "broken" }] }],
    });
    expect(r.valid).toBe(false);
    const paths = r.errors.map((e) => e.path);
    expect(paths).toContain("$.layers[0].children[0].url");
    expect(paths).toContain("$.layers[0].children[0].layers");
  });

  it("validates geoparquet layers like geojson, but by url", () => {
    const ok = validateConfig({
      ...minimal,
      layers: [
        {
          type: "geoparquet",
          title: "Bäume",
          url: "https://e.org/trees.parquet",
          cluster: { radius: 40 },
          style: { "circle-color": "#0e7490" },
          popup: { title: "{{art}}" },
        },
      ],
    });
    expect(ok.valid).toBe(true);
    expect(ok.errors).toEqual([]);

    const broken = validateConfig({
      ...minimal,
      layers: [{ type: "geoparquet", title: "kaputt", cluster: { radius: 0 } }],
    });
    expect(broken.valid).toBe(false);
    const paths = broken.errors.map((e) => e.path);
    expect(paths).toContain("$.layers[0].url");
    expect(paths).toContain("$.layers[0].cluster.radius");

    /* transport policy applies to the parquet URL like any other */
    const insecure = validateConfig({
      ...minimal,
      layers: [{ type: "geoparquet", url: "http://e.org/trees.parquet" }],
    });
    expect(insecure.errors.some((e) => e.path === "$.layers[0].url")).toBe(true);
  });

  it("accepts crs on geojson and geoparquet layers as a code or { code, def }", () => {
    const ok = validateConfig({
      ...minimal,
      layers: [
        { type: "geojson", data: "https://e.org/gk.geojson", crs: "EPSG:31256" },
        {
          type: "geoparquet",
          url: "https://e.org/gk.parquet",
          crs: { code: "EPSG:99999", def: "+proj=tmerc +lat_0=0 +lon_0=16.3333 +k=1 +x_0=0 +y_0=-5000000 +ellps=bessel +units=m +no_defs" },
        },
      ],
    });
    expect(ok.valid).toBe(true);
    expect(ok.errors).toEqual([]);

    const broken = validateConfig({
      ...minimal,
      layers: [
        { type: "geojson", data: "https://e.org/a.geojson", crs: 31256 as never },
        { type: "geojson", data: "https://e.org/b.geojson", crs: { def: "+proj=longlat" } as never },
        { type: "geoparquet", url: "https://e.org/c.parquet", crs: { code: "EPSG:31256", label: "GK" } as never },
        { type: "geojson", data: "https://e.org/d.geojson", crs: "" },
      ],
    });
    expect(broken.valid).toBe(false);
    const paths = broken.errors.map((e) => e.path);
    expect(paths).toContain("$.layers[0].crs");
    expect(paths).toContain("$.layers[1].crs");
    expect(paths).toContain("$.layers[3].crs");
    /* a stray key is a warning, like everywhere else in the validator */
    const stray = [...broken.errors, ...broken.warnings].filter((w) => w.path.startsWith("$.layers[2].crs"));
    expect(stray.map((w) => w.message).join(" ")).toMatch(/label/);

    /* a wfs asks the server for WGS84 — crs is not one of its keys */
    const wfs = validateConfig({
      ...minimal,
      layers: [{ type: "wfs", url: "https://e.org/wfs", typeNames: "a:b", crs: "EPSG:31256" } as never],
    });
    expect(wfs.warnings.some((w) => w.path === "$.layers[0].crs" && /unknown key "crs"/.test(w.message))).toBe(true);
  });

  it("validates wfs layers: endpoint + typeNames, paging knobs, shared feature options", () => {
    const ok = validateConfig({
      ...minimal,
      layers: [
        {
          type: "wfs",
          title: "Brunnen",
          url: "https://data.wien.gv.at/daten/geo",
          typeNames: "ogdwien:TRINKBRUNNENOGD",
          limit: 3000,
          pageSize: 1000,
          params: { cql_filter: "BEZIRK=9" },
          cluster: true,
          popup: { title: "{{name}}" },
        },
      ],
    });
    expect(ok.valid).toBe(true);
    expect(ok.errors).toEqual([]);

    const broken = validateConfig({
      ...minimal,
      layers: [
        { type: "wfs", url: "https://e.org/wfs", version: "3.0.0", limit: 0, params: { a: 1 } },
      ],
    });
    expect(broken.valid).toBe(false);
    const paths = broken.errors.map((e) => e.path);
    expect(paths).toContain("$.layers[0].typeNames");
    expect(paths).toContain("$.layers[0].version");
    expect(paths).toContain("$.layers[0].limit");
    expect(paths).toContain("$.layers[0].params.a");
  });

  it("validates ogcapi-features layers: collection url, paging knobs, shared feature options", () => {
    const ok = validateConfig({
      ...minimal,
      layers: [
        {
          type: "ogcapi-features",
          title: "Stations",
          url: "https://demo.ldproxy.net/zoomstack/collections/railway_stations",
          limit: 5000,
          pageSize: 1000,
          params: { bbox: "-5,50,2,56" },
          cluster: true,
          popup: { title: "{{name}}" },
        },
      ],
    });
    expect(ok.valid).toBe(true);
    expect(ok.errors).toEqual([]);

    const broken = validateConfig({
      ...minimal,
      layers: [{ type: "ogcapi-features", pageSize: 0, params: "bbox" }],
    });
    expect(broken.valid).toBe(false);
    const paths = broken.errors.map((e) => e.path);
    expect(paths).toContain("$.layers[0].url");
    expect(paths).toContain("$.layers[0].pageSize");
    expect(paths).toContain("$.layers[0].params");
  });

  it("accepts a style-layer id on vector and feature layers, and only warns about one that is no name", () => {
    const fill = { type: "fill", paint: { "fill-color": "#ccc" } };
    const ok = validateConfig({
      ...minimal,
      layers: [
        { type: "vector", id: "a", title: "A", url: "pmtiles://https://e.org/a.pmtiles", style: [{ ...fill, id: "base" }, { type: "line", id: "selected" }] },
        /* the same names in another layer: the namespace is per layer */
        { type: "geojson", id: "b", title: "B", data: "https://e.org/b.geojson", style: [{ ...fill, id: "base" }, fill] },
      ],
    });
    expect(ok.errors).toEqual([]);
    expect(ok.warnings).toEqual([]);

    const bad = validateConfig({
      ...minimal,
      layers: [
        { type: "vector", id: "a", title: "A", url: "https://e.org/{z}/{x}/{y}.pbf", style: [{ ...fill, id: "x" }, { type: "line", id: "x" }] },
        { type: "geojson", id: "b", title: "B", data: "https://e.org/b.geojson", style: [{ ...fill, id: "" }, { paint: {} }] },
        { type: "wfs", id: "c", title: "C", url: "https://e.org/wfs", typeNames: "t", style: [{ ...fill, id: 7 }] },
      ],
    } as never);
    /* a style layer without a type cannot be drawn; an id nobody can address can be ignored, as it was before the JS API read it */
    expect(bad.errors.map((e) => e.path)).toEqual(["$.layers[1].style[1]"]);
    expect(bad.warnings.map((e) => e.path)).toEqual([
      "$.layers[0].style[1].id",
      "$.layers[1].style[0].id",
      "$.layers[2].style[0].id",
    ]);
  });

  it("accepts a hover with a tooltip, a mark, or both", () => {
    const check = (hover: unknown) =>
      validateConfig({ ...minimal, layers: [{ type: "geojson", id: "a", title: "A", data: "https://e.org/a.geojson", hover }] } as never);
    for (const ok of [false, { content: "{{name}}" }, { highlight: true }, { content: "{{name}}", highlight: true }])
      expect(check(ok)).toMatchObject({ valid: true, errors: [], warnings: [] });
    for (const bad of [true, {}, "{{name}}"]) expect(check(bad).errors.map((e) => e.path)).toEqual(["$.layers[0].hover"]);
    expect(check({ content: 1, highlight: "yes" }).errors.map((e) => e.path)).toEqual([
      "$.layers[0].hover.content",
      "$.layers[0].hover.highlight",
    ]);
  });

  it("accepts promoteId on a vector layer as a name or per source layer", () => {
    const vector = (promoteId: unknown) => ({
      ...minimal,
      layers: [{ type: "vector", id: "a", title: "A", url: "https://e.org/{z}/{x}/{y}.pbf", style: [{ type: "fill" }], promoteId }],
    });
    for (const ok of ["number", { parcels: "number", buildings: "code" }]) {
      const result = validateConfig(vector(ok) as never);
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([]);
    }
    expect(validateConfig(vector(["number"]) as never).errors.map((e) => e.path)).toEqual(["$.layers[0].promoteId"]);
    expect(validateConfig(vector({ parcels: 7 }) as never).errors.map((e) => e.path)).toEqual(["$.layers[0].promoteId.parcels"]);
  });

  it("rejects a non-boolean cooperativeGestures", () => {
    const result = validateConfig({
      version: 1,
      map: { cooperativeGestures: "yes" },
      basemaps: [{ type: "style", url: "https://e.org/s.json" }],
    });
    expect(result.valid).toBe(false);
    expect(result.errors[0]?.path).toBe("$.map.cooperativeGestures");
  });

  it("validates opacity range", () => {
    const r = validateConfig({
      ...minimal,
      layers: [{ type: "raster", url: "https://e.org/{z}/{x}/{y}.png", opacity: 2 }],
    });
    expect(r.errors.some((e) => e.path.endsWith(".opacity"))).toBe(true);
  });

  it("accepts a cog layer with a color ramp", () => {
    const r = validateConfig({
      ...minimal,
      layers: [
        {
          type: "cog",
          url: "https://example.org/data.tif",
          color: { scheme: "BrewerSpectral7", min: 1.7, max: 1.8, continuous: true },
        },
      ],
    });
    expect(r.valid).toBe(true);
    expect(r.errors).toEqual([]);
  });

  it("accepts a cog hillshade layer, rejects color + hillshade together", () => {
    const ok = validateConfig({
      ...minimal,
      layers: [
        {
          type: "cog",
          url: "https://example.org/dgm.tif",
          hillshade: { exaggeration: 0.6, illuminationDirection: 315 },
        },
      ],
    });
    expect(ok.valid).toBe(true);

    const r = validateConfig({
      ...minimal,
      layers: [
        {
          type: "cog",
          url: "https://example.org/dgm.tif",
          color: { scheme: "CartoEarth", min: 0, max: 100 },
          hillshade: true,
        },
      ],
    });
    expect(r.errors.some((e) => e.path === "$.layers[0].hillshade")).toBe(true);

    const bad = validateConfig({
      ...minimal,
      layers: [{ type: "cog", url: "https://example.org/dgm.tif", hillshade: { exaggeration: 2 } }],
    });
    expect(bad.errors.some((e) => e.path === "$.layers[0].hillshade.exaggeration")).toBe(true);
  });

  it("flags a broken cog layer with precise paths", () => {
    const r = validateConfig({
      ...minimal,
      layers: [{ type: "cog", color: { min: 5, max: 5, continuous: "yes" } }],
    });
    const paths = r.errors.map((e) => e.path);
    expect(paths).toContain("$.layers[0].url");
    expect(paths).toContain("$.layers[0].color.scheme");
    expect(paths).toContain("$.layers[0].color.max"); // max must be > min
    expect(paths).toContain("$.layers[0].color.continuous");
  });

  it("accepts a cog layer classified by exact values and ranges", () => {
    const r = validateConfig({
      ...minimal,
      layers: [
        {
          type: "cog",
          url: "https://example.org/binary.tif",
          color: {
            classes: [
              { value: 0, color: "#67a9cf", label: "unversiegelt" },
              { value: 1, color: "#ef8a62" },
              { from: 2, to: 5, color: "#999" },
              { from: 5, to: 10, color: "#33333380", label: "5 – 9" },
            ],
          },
        },
      ],
    });
    expect(r.errors).toEqual([]);
  });

  it("flags broken cog classes with precise paths", () => {
    const r = validateConfig({
      ...minimal,
      layers: [
        {
          type: "cog",
          url: "https://example.org/binary.tif",
          color: {
            scheme: "BrewerSpectral9", // cannot combine a ramp with classes
            classes: [
              { value: 0, color: "red" }, // not hex
              { value: 0, color: "#fff" }, // duplicate value
              { value: 1, from: 2, to: 3, color: "#fff" }, // value and range together
              { from: 3, to: 3, color: "#fff" }, // empty range
              { color: "#fff" }, // neither value nor range
            ],
          },
        },
      ],
    });
    const paths = r.errors.map((e) => e.path);
    expect(paths).toContain("$.layers[0].color.scheme");
    expect(paths).toContain("$.layers[0].color.classes[0].color");
    expect(paths).toContain("$.layers[0].color.classes[1].value");
    expect(paths).toContain("$.layers[0].color.classes[2]");
    expect(paths).toContain("$.layers[0].color.classes[3].to");
    expect(paths).toContain("$.layers[0].color.classes[4]");
  });

  it("rejects overlapping class ranges but lets them touch", () => {
    const touching = validateConfig({
      ...minimal,
      layers: [
        {
          type: "cog",
          url: "https://example.org/data.tif",
          color: {
            classes: [
              { from: 0, to: 10, color: "#fff" },
              { from: 10, to: 20, color: "#000" },
            ],
          },
        },
      ],
    });
    expect(touching.errors).toEqual([]);

    const overlapping = validateConfig({
      ...minimal,
      layers: [
        {
          type: "cog",
          url: "https://example.org/data.tif",
          color: {
            classes: [
              { from: 0, to: 10, color: "#fff" },
              { from: 9, to: 20, color: "#000" },
            ],
          },
        },
      ],
    });
    expect(
      overlapping.errors.some((e) => e.path === "$.layers[0].color.classes[1]"),
    ).toBe(true);
  });

  it("rejects unknown layer types", () => {
    const r = validateConfig({ ...minimal, layers: [{ type: "sensorthings", url: "x" }] });
    expect(r.errors.some((e) => e.path === "$.layers[0].type")).toBe(true);
  });
});

describe("extends (C6)", () => {
  it("merges objects deep, child wins, arrays replace", () => {
    const base = {
      basemaps: [{ type: "style", url: "https://base.example/s.json" }],
      theme: { primary: "#0e7490", radius: "md" },
      i18n: { locale: "de" },
    };
    const child = {
      version: 1,
      theme: { primary: "#7c3aed" },
      basemaps: [{ type: "empty" }],
    };
    const merged = mergeConfigs(base, child);
    expect(merged.version).toBe(1);
    expect(merged.theme).toEqual({ primary: "#7c3aed", radius: "md" }); // deep merge
    expect(merged.basemaps).toEqual([{ type: "empty" }]); // arrays replace
    expect(merged.i18n).toEqual({ locale: "de" }); // inherited
  });

  it("resolves a chain with relative URLs and strips the extends key", async () => {
    const files: Record<string, unknown> = {
      "https://sdi.example/configs/map.json": {
        version: 1,
        extends: "./org.json",
        theme: { primary: "#111111" },
      },
      "https://sdi.example/configs/org.json": {
        extends: "/global.json",
        theme: { primary: "#222222", radius: "lg" },
        i18n: { locale: "de" },
      },
      "https://sdi.example/global.json": {
        basemaps: [{ type: "style", url: "https://sdi.example/style.json" }],
        theme: { font: "Inter" },
      },
    };
    const fetchImpl = (async (url: string) => ({
      ok: true,
      url,
      json: async () => files[url],
    })) as never;
    const merged = (await resolveConfigExtends(files["https://sdi.example/configs/map.json"], {
      baseUrl: "https://sdi.example/configs/map.json",
      fetchImpl,
    })) as Record<string, unknown>;
    expect(merged.extends).toBeUndefined();
    expect(merged.version).toBe(1);
    expect(merged.theme).toEqual({ primary: "#111111", radius: "lg", font: "Inter" });
    expect(merged.i18n).toEqual({ locale: "de" });
    expect(Array.isArray(merged.basemaps)).toBe(true);
  });

  it("detects cycles", async () => {
    const files: Record<string, unknown> = {
      "https://e.org/a.json": { extends: "./b.json", version: 1 },
      "https://e.org/b.json": { extends: "./a.json" },
    };
    const fetchImpl = (async (url: string) => ({ ok: true, url, json: async () => files[url] })) as never;
    await expect(
      resolveConfigExtends(files["https://e.org/a.json"], {
        baseUrl: "https://e.org/a.json",
        fetchImpl,
      }),
    ).rejects.toThrow(/cycle/);
  });

  it("passes through configs without extends untouched", async () => {
    const cfg = { version: 1, basemaps: [] };
    expect(await resolveConfigExtends(cfg)).toBe(cfg);
  });
});

describe("normalizeConfig", () => {
  it("applies defaults for a minimal config", () => {
    const n = normalizeConfig(minimal);
    expect(n.basemaps[0]?.id).toBeTruthy();
    expect(n.defaultBasemapId).toBe(n.basemaps[0]?.id);
    expect(n.map.projection).toBe("mercator");
    expect(n.controls.navigation).toBe(true);
    expect(n.controls.basemapSwitcher).toBe(false); // only one basemap
    expect(n.theme.primary).toBeTruthy();
    expect(n.layers).toEqual([]);
  });

  it("flattens groups into ordered layers and keeps a TOC tree", () => {
    const n = normalizeConfig({
      ...minimal,
      layers: [
        {
          type: "group",
          title: "Umwelt",
          children: [
            { type: "wms", title: "Lärm", url: "https://e.org/ows", layers: "laerm" },
            { type: "geojson", title: "Bäume", data: "https://e.org/trees.json" },
          ],
        },
        { type: "raster", title: "Overlay", url: "https://e.org/{z}/{x}/{y}.png" },
      ],
    });
    expect(n.layers.map((l) => l.title)).toEqual(["Lärm", "Bäume", "Overlay"]);
    expect(n.layers[0]?.groupPath).toEqual(["Umwelt"]);
    expect(n.layers[0]?.visible).toBe(true);
    expect(n.layers[0]?.opacity).toBe(1);
    expect(n.toc).toHaveLength(2);
    expect(n.toc[0]?.kind).toBe("group");
  });

  it("assigns unique slug ids and enables the basemap switcher for 2+ basemaps", () => {
    const n = normalizeConfig({
      version: 1,
      basemaps: [
        { type: "style", url: "https://e.org/a.json", title: "Karte" },
        { type: "raster", url: "https://e.org/{z}/{x}/{y}.jpg", title: "Ortho", default: true },
      ],
      layers: [
        { type: "geojson", title: "Punkte", data: "https://e.org/a.json" },
        { type: "geojson", title: "Punkte", data: "https://e.org/b.json" },
      ],
    });
    expect(n.defaultBasemapId).toBe("ortho");
    expect(n.controls.basemapSwitcher).not.toBe(false);
    const ids = n.layers.map((l) => l.id);
    expect(new Set(ids).size).toBe(2);
  });
});

/* ---- review findings R1/R3: the config as a system boundary ---- */

describe("validateConfig — invariants (R3)", () => {
  it("rejects duplicate explicit ids across basemaps and layers", () => {
    const r = validateConfig({
      ...minimal,
      basemaps: [{ type: "empty", id: "base" }],
      layers: [
        { type: "raster", id: "dup", url: "https://e.org/{z}/{x}/{y}.png" },
        { type: "group", children: [{ type: "raster", id: "dup", url: "https://e.org/a/{z}/{x}/{y}.png" }] },
        { type: "raster", id: "base", url: "https://e.org/b/{z}/{x}/{y}.png" },
      ],
    });
    expect(r.valid).toBe(false);
    const paths = r.errors.map((e) => e.path);
    expect(paths).toContain("$.layers[1].children[0].id");
    expect(paths).toContain("$.layers[2].id");
  });

  it("warns about unknown keys but still opens the map (C5)", () => {
    const r = validateConfig({
      ...minimal,
      contorls: { navigation: false },
      layers: [{ type: "raster", url: "https://e.org/{z}/{x}/{y}.png", opactiy: 0.5 }],
    });
    expect(r.valid).toBe(true); // forward-compatible parsing: reported, not fatal
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.path)).toEqual(
      expect.arrayContaining(["$.contorls", "$.layers[0].opactiy"]),
    );
  });

  it("enforces the https policy (N6) but allows loopback and relative URLs", () => {
    const bad = validateConfig({
      ...minimal,
      basemaps: [{ type: "raster", url: "http://tiles.example.org/{z}/{x}/{y}.png" }],
    });
    expect(bad.errors.some((e) => e.path === "$.basemaps[0].url")).toBe(true);

    const ok = validateConfig({
      version: 1,
      basemaps: [{ type: "raster", url: "http://localhost:8080/{z}/{x}/{y}.png" }],
      layers: [{ type: "geojson", data: "./trees.geojson" }],
    });
    expect(ok.valid).toBe(true);
  });

  it("rejects javascript: URLs", () => {
    const r = validateConfig({
      ...minimal,
      layers: [{ type: "raster", url: "javascript:alert(1)" }],
    });
    expect(r.errors.some((e) => e.path === "$.layers[0].url")).toBe(true);
  });

  it("validates nested control and permalink shapes", () => {
    const r = validateConfig({
      ...minimal,
      controls: { legend: { position: "middle", open: "yes" }, scale: { unit: "furlongs" } },
      permalink: { param: "map 0" },
    });
    const paths = r.errors.map((e) => e.path);
    expect(paths).toContain("$.controls.legend.position");
    expect(paths).toContain("$.controls.legend.open");
    expect(paths).toContain("$.controls.scale.unit");
    expect(paths).toContain("$.permalink.param");
  });

  it("still accepts the fully configured example shape", () => {
    const r = validateConfig({
      version: 1,
      $schema: "https://map0.example.org/schema/v1.json",
      meta: { title: "Demo" },
      map: { center: [16.37, 48.2], zoom: 12, projection: "globe", hash: false, cooperativeGestures: true },
      basemaps: [{ type: "style", url: "https://e.org/style.json", title: "Karte", default: true }],
      layers: [
        {
          type: "group",
          title: "Umwelt",
          collapsed: true,
          children: [
            {
              type: "wms",
              url: "https://e.org/ows",
              layers: "laerm",
              info: { title: "{{name}}", fields: [{ key: "name", label: "Name" }] },
              legend: [{ label: "laut", color: "#f00", shape: "square" }],
              metadata: { url: "https://e.org/meta", title: "Metadaten" },
            },
          ],
        },
        {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
          cluster: { enabled: true, radius: 40 },
          popup: { content: "<b>{{name}}</b>" },
          hover: { content: "{{name}}" },
        },
      ],
      controls: { layerSwitcher: { position: "top-right", open: "auto", allowAdd: false } },
      search: { provider: { url: "https://geo.example/api?q={query}", format: "geojson" } },
      print: { formats: ["png"], sizes: ["A4-landscape"], dpi: [150], elements: ["title"] },
      theme: { mode: "dark", primary: "#0e7490", radius: "lg" },
      i18n: { locale: "de", overrides: { de: { "layers.title": "Themen" } } },
      permalink: { param: "karte" },
    });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
  });
});

describe("normalizeConfig — id namespace (R3)", () => {
  it("never generates an id that an author already used", () => {
    const n = normalizeConfig({
      version: 1,
      basemaps: [{ type: "empty", title: "Karte" }],
      layers: [
        { type: "geojson", title: "Punkte", data: "https://e.org/a.json" },
        { type: "geojson", id: "punkte", data: "https://e.org/b.json" },
      ],
    });
    const ids = [n.basemaps[0]!.id, ...n.layers.map((l) => l.id)];
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("punkte");
  });
});

describe("urlPolicyError — the URL policy for URLs typed at runtime", () => {
  it("answers exactly what the validator would say about a config URL", async () => {
    const { urlPolicyError } = await import("./validate.js");
    expect(urlPolicyError("https://data.example.gv.at/trees.geojson")).toBeNull();
    expect(urlPolicyError("/data/demo-areas.geojson")).toBeNull();
    expect(urlPolicyError("data/local.geojson")).toBeNull();
    expect(urlPolicyError("http://localhost:5173/x.geojson")).toBeNull();
    expect(urlPolicyError("http://127.0.0.1:8080/x.geojson")).toBeNull();
    expect(urlPolicyError("pmtiles://https://e.org/tiles.pmtiles")).toBeNull();
    expect(urlPolicyError("http://data.example.gv.at/trees.geojson")).toMatch(/use https/);
    expect(urlPolicyError("ftp://e.org/x.geojson")).toMatch(/unsupported URL scheme "ftp:"/);
    /* and the validator itself still goes through the same policy */
    const result = validateConfig({
      version: 1,
      basemaps: [{ type: "empty" }],
      layers: [{ type: "geojson", id: "x", data: "http://data.example.gv.at/trees.geojson" }],
    });
    expect(result.valid).toBe(false);
    expect(result.errors.map((e) => e.message).join(" ")).toMatch(/use https/);
  });
});
