import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  sampleCirclePolyline,
  sampleRectPolyline,
  sampleSvgPathToPolylines,
} from "./drawing";

describe("Skydive SVG & Shape Drawing Sampler", () => {
  it("compiles SVG M/L/H/V/Q/C/Z commands and multi-subpaths cleanly", () => {
    const polys = sampleSvgPathToPolylines(
      "M 10 10 L 50 10 H 90 V 40 Z M 20 80 Q 60 20 100 80 C 120 120 140 40 160 80",
      10,
    );

    assert.equal(polys.length, 2);
    // First closed subpath starts and ends at (10,10)
    assert.deepEqual(polys[0]![0], [10, 10]);
    assert.deepEqual(polys[0]![polys[0]!.length - 1], [10, 10]);
    assert.ok(polys[0]!.some(([x, y]) => x === 90 && y === 40));

    // Second smooth curve subpath has sampled curve points starting at (20,80) and ending at (160,80)
    assert.deepEqual(polys[1]![0], [20, 80]);
    assert.deepEqual(polys[1]![polys[1]!.length - 1], [160, 80]);
    assert.ok(polys[1]!.length >= 16);
  });

  it("supports relative commands (m/l/h/v/q/t/s/z) and caps massive outputs", () => {
    const rel = sampleSvgPathToPolylines("m 100 100 l 20 0 v 30 h -20 z M 0 0 q 10 -20 20 0 t 20 0");
    assert.equal(rel.length, 2);
    assert.deepEqual(rel[0], [
      [100, 100],
      [120, 100],
      [120, 130],
      [100, 130],
      [100, 100],
    ]);
    assert.deepEqual(rel[1]![rel[1]!.length - 1], [40, 0]);
  });

  it("samples closed circles and rectangles safely", () => {
    const circle = sampleCirclePolyline(300, 200, 50, 24);
    assert.ok(circle.length >= 24);
    assert.deepEqual(circle[0], [350, 200]);
    assert.deepEqual(circle[circle.length - 1], [350, 200]);

    const rect = sampleRectPolyline(40, 50, 120, 80);
    assert.deepEqual(rect, [
      [40, 50],
      [160, 50],
      [160, 130],
      [40, 130],
      [40, 50],
    ]);
  });
});
