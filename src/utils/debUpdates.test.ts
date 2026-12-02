import assert from "node:assert/strict";
import { test } from "node:test";
import {
	groupState,
	originHost,
	planDependencies,
	selectSystemRefs,
	targetsKey,
	toggleGroup,
	toggleId,
} from "./debUpdates.ts";

test("system refs never include user apps, even excluded ones", () => {
	const updates = [
		{ appId: "org.example.Excluded", branch: "stable" },
		{ appId: "org.gnome.Platform", branch: "50" },
		{ appId: "org.gnome.Platform", branch: "51" },
		{ appId: "org.gnome.Platform", branch: "51" },
	];
	assert.deepEqual(
		selectSystemRefs(updates, new Set(["org.example.Excluded"])),
		["org.gnome.Platform//50", "org.gnome.Platform//51"],
	);
});

test("only user apps pending means no system refs", () => {
	assert.deepEqual(
		selectSystemRefs(
			[{ appId: "a.b.C", branch: "stable" }],
			new Set(["a.b.C"]),
		),
		[],
	);
});

test("group checkbox is tri-state", () => {
	const ids = ["a", "b"];
	assert.equal(groupState(ids, new Set()), "none");
	assert.equal(groupState(ids, new Set(["a"])), "some");
	assert.equal(groupState(ids, new Set(ids)), "all");
	assert.deepEqual([...toggleGroup(new Set(["a", "z"]), ids)], ["a", "z", "b"]);
	assert.deepEqual([...toggleGroup(new Set(["a", "b", "z"]), ids)], ["z"]);
	assert.deepEqual([...toggleId(new Set(["a"]), "a")], []);
});

test("dependencies are the plan changes nobody asked for", () => {
	const changes = [
		{ package: "app", from: "1", to: "2" },
		{ package: "libx:i386", from: null, to: "1" },
	];
	assert.deepEqual(
		planDependencies(changes, [{ package: "app", version: "2" }]),
		[changes[1]],
	);
});

test("selection key ignores order and tracks versions", () => {
	const a = { package: "a", version: "1" };
	const b = { package: "b", version: "1" };
	assert.equal(targetsKey([a, b]), targetsKey([b, a]));
	assert.notEqual(targetsKey([a]), targetsKey([{ ...a, version: "2" }]));
});

test("origin host", () => {
	assert.equal(
		originHost("https://dl.google.com/linux/deb stable/main"),
		"dl.google.com",
	);
	assert.equal(originHost("file:/srv/repo ./"), "srv");
});
