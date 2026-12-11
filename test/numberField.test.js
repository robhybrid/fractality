import assert from "node:assert/strict";
import test from "node:test";
import { nudge, placesOf, stepOf } from "../src/ui/numberField.js";

test("stepOf is one unit in the last written decimal place", () => {
  assert.equal(stepOf("1.25"), 0.01);
  assert.equal(stepOf("3"), 1);
  assert.equal(stepOf("0.1230"), 0.0001);
  assert.equal(stepOf("2.5e-3"), 0.0001);
  assert.equal(stepOf(""), 1);
});

test("nudge steps at the finest written place and keeps the width", () => {
  assert.equal(nudge("1.25", 1), "1.26");
  assert.equal(nudge("1.29", 1), "1.30");
  assert.equal(nudge("1.30", -1), "1.29");
  assert.equal(nudge("3", 1), "4");
  assert.equal(nudge("0.01", -1), "0.00");
  assert.equal(nudge("0.00", -1), "-0.01");
  assert.equal(nudge("-0.01", 1), "0.00");
  assert.equal(nudge("-1.99", -1), "-2.00");
  assert.equal(nudge("9.99", 1), "10.00");
  assert.equal(nudge(".5", 1), "0.6");
  assert.equal(nudge("2.5e-3", 1), "2.6e-3");
  assert.equal(nudge("-", 1), null);
});

test("nudge is exact past double precision", () => {
  assert.equal(nudge("0.123456789012345678901", 1), "0.123456789012345678902");
  assert.equal(nudge("1.000000000000000000000", -1), "0.999999999999999999999");
});

test("placesOf follows the slider step", () => {
  assert.equal(placesOf(0.01), 2);
  assert.equal(placesOf(0.001), 3);
  assert.equal(placesOf(1), 0);
  assert.equal(placesOf(1e-7), 7);
});
