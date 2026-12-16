import assert from "node:assert/strict";
import { test } from "node:test";
import { nextPopup } from "./notifications.ts";

const list = [
	{ id: "a", popup: false },
	{ id: "b", popup: true },
	{ id: "c", popup: true },
];

test("sale la primera notificación con popup que no se ha visto", () => {
	assert.equal(nextPopup(list, () => false)?.id, "b");
});

test("las ya vistas no vuelven a salir y pasa a la siguiente", () => {
	assert.equal(nextPopup(list, (id) => id === "b")?.id, "c");
	assert.equal(
		nextPopup(list, (id) => id !== "a"),
		null,
	);
});

test("sin popups marcados no sale nada", () => {
	assert.equal(
		nextPopup([{ id: "a" }], () => false),
		null,
	);
	assert.equal(
		nextPopup([], () => false),
		null,
	);
});
