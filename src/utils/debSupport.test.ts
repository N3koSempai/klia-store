import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isDebSupportEnabled } from "./debSupport.ts";

describe("isDebSupportEnabled", () => {
	it("defaults on for deb-based and unknown systems", () => {
		assert.equal(isDebSupportEnabled(null, "debian"), true);
		assert.equal(isDebSupportEnabled(null, "unknown"), true);
	});

	it("defaults off for unsupported systems and before detection", () => {
		assert.equal(isDebSupportEnabled(null, "unsupported"), false);
		assert.equal(isDebSupportEnabled(null, null), false);
	});

	it("lets the user preference win", () => {
		assert.equal(isDebSupportEnabled(true, "unsupported"), true);
		assert.equal(isDebSupportEnabled(false, "debian"), false);
	});
});
