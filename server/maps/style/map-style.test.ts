import type { StylePropertySpecification } from "@maplibre/maplibre-gl-style-spec";
import {
  createPropertyExpression,
  latest,
  validateStyleMin,
} from "@maplibre/maplibre-gl-style-spec";
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createMapAnswers } from "../answer-map.ts";
import { mapColors } from "./colors.ts";
import { mapStyle } from "./map-style.ts";

const looks = ["light", "dark"] as const;
const server = "https://questing.test";
const ask = async (address: string) => {
  const tiny = fileURLToPath(new URL("../tiny/", import.meta.url));
  const path = decodeURIComponent(address.replace(`${server}/map/`, ""));
  return createMapAnswers({ folder: tiny }, server)(new Request(address), path);
};

/** How light a "#RRGGBB" color is, the way WCAG counts it. */
function lightness(color: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
    const part = parseInt(color.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** Every piece of text in part of a style. */
function textsIn(part: unknown): string[] {
  if (typeof part === "string") return [part];
  if (!part || typeof part !== "object") return [];
  return Object.values(part as Record<string, unknown>).flatMap(textsIn);
}

for (const look of looks) {
  const style = mapStyle(look, server);

  test(`the ${look} style is one the map library accepts`, async () => {
    assert.deepEqual(validateStyleMin(style), []);
    const answer = await ask(`${server}/map/styles/${look}.json`);
    assert.equal(answer.headers.get("cache-control"), "public, max-age=300");
    assert.deepEqual(await answer.json(), JSON.parse(JSON.stringify(style)));
  });

  test(`everything the ${look} style asks for is on our own server`, async () => {
    const addresses = textsIn(style).filter((text) => text.includes("//"));
    assert.equal(addresses.length, 4);
    for (const address of addresses) assert.ok(address.startsWith(`${server}/map/`), address);

    const fonts = new Set(textsIn(style.layers).filter((text) => text.startsWith("Noto")));
    assert.ok(fonts.size > 0);
    for (const font of fonts) {
      for (const range of ["0-255", "256-511", "8192-8447"]) {
        const address = style.glyphs?.replace("{fontstack}", font).replace("{range}", range) ?? "";
        assert.equal((await ask(address)).status, 200, address);
      }
    }
    assert.ok(Array.isArray(style.sprite));
    for (const { url } of style.sprite as { url: string }[]) {
      for (const ending of [".json", ".png", "@2x.json", "@2x.png"]) {
        assert.equal((await ask(url + ending)).status, 200, url + ending);
      }
    }
  });

  test(`the ${look} style's icons exist`, async () => {
    const icons = (await (await ask(`${server}/map/sprites/${look}.json`)).json()) as object;
    const named = style.layers.flatMap((layer) =>
      layer.type === "symbol" ? textsIn(layer.layout?.["icon-image"]) : [],
    );
    for (const icon of ["arrow", "capital", "townspot"]) assert.ok(named.includes(icon), icon);
    const signs = named.filter((name) => name.endsWith("-"));
    assert.ok(signs.includes("generic_shield-"));
    const wanted = signs.flatMap((sign) => [1, 2, 3, 4, 5].map((n) => `${sign}${String(n)}char`));
    for (const icon of ["arrow", "capital", "townspot", ...wanted]) assert.ok(icon in icons, icon);
  });

  test(`names on the ${look} map are easy to read`, () => {
    const { land, mountainsAndWoods, smallNames, waterNames } = mapColors[look];
    // Water names have an edge in the land's color, so that is what they are read against.
    for (const [name, behind] of [
      [smallNames, land],
      [smallNames, mountainsAndWoods],
      [waterNames, land],
    ] as const) {
      const [darker = 0, lighter = 0] = [lightness(name), lightness(behind)].sort((a, b) => a - b);
      const contrast = (lighter + 0.05) / (darker + 0.05);
      assert.ok(contrast >= 4.5, `${name} on ${behind} is ${contrast.toFixed(2)} to 1`);
    }
  });

  test(`no words on the ${look} map are small`, () => {
    let checked = 0;
    for (const layer of style.layers) {
      if (layer.type !== "symbol" || !layer.layout?.["text-field"]) continue;
      const size = createPropertyExpression(
        layer.layout["text-size"],
        layer.id,
        latest.layout_symbol["text-size"] as unknown as StylePropertySpecification,
      );
      assert.ok(size.result === "success", layer.id);
      for (let zoom = 0; zoom <= 20; zoom += 0.5) {
        for (let rank = 0; rank <= 18; rank++) {
          const place = { type: "Point", properties: { population_rank: rank } } as const;
          const points = size.value.evaluate({ zoom }, place) as number;
          assert.ok(points >= 13, `${layer.id} is ${String(points)} at zoom ${String(zoom)}`);
          checked++;
        }
      }
    }
    assert.ok(checked > 0);
  });

  test(`the ${look} style has only our colors`, () => {
    const ours = Object.values<string>({ ...mapColors[look] });
    const used = textsIn(style.layers).filter((text) => /^(?:#|rgb)/.test(text));
    for (const color of used) assert.ok(ours.includes(color), color);
    for (const color of ours) assert.ok(used.includes(color), `${color} is never drawn`);
  });
}

test("light and dark ask for the same tiles, letters and icons", () => {
  const [light, dark] = looks.map((look) =>
    textsIn(mapStyle(look, server))
      .filter((text) => text.includes("//"))
      .sort(),
  );
  assert.deepEqual(light, dark);
});
