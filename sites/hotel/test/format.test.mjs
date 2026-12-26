// content.md 11G and D-159: the original pages print money, dates and times the way the shaped screens do, so a person
// who switches between them sees the same words. Whole rupees with Indian grouping, "14 March" with no year, 24-hour time.
import assert from "node:assert/strict";
import test from "node:test";
import { makeFormat, withRegion } from "../js/copy.js";

const fmt = makeFormat({ locale: "en-IN", currency: "INR", timeZone: "Asia/Kolkata" });

test("money is whole rupees with Indian grouping", () => {
  assert.equal(fmt.money(4200), "₹4,200");
  assert.equal(fmt.money(120000), "₹1,20,000");
  assert.equal(fmt.money(0), "₹0");
});

test("an amount with paise keeps two decimals and is never rounded to look whole", () => {
  assert.equal(fmt.money(12345.5), "₹12,345.50");
  assert.equal(fmt.money(99.99), "₹99.99");
});

test("a date is day and month with no year", () => {
  assert.equal(fmt.date("2027-03-14"), "14 March");
  assert.equal(fmt.date("2026-12-31"), "31 December");
});

test("a time is 24-hour", () => {
  assert.equal(fmt.time("2027-03-14T08:30:00Z"), "14:00");
  assert.equal(fmt.time("2027-03-14T09:40:00Z"), "15:10");
});

test("a bare language gets the region IN, so grouping does not depend on how the data names the locale", () => {
  assert.equal(withRegion("en"), "en-IN");
  assert.equal(withRegion("hi"), "hi-IN");
  assert.equal(withRegion("en-GB"), "en-GB", "a tag that names a region is left alone");
  const bare = makeFormat({ locale: "en", currency: "INR", timeZone: "Asia/Kolkata" });
  assert.equal(bare.money(120000), "₹1,20,000");
  assert.equal(bare.date("2027-03-14"), "14 March");
});
