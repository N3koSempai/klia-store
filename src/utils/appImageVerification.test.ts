import assert from "node:assert/strict";
import { test } from "node:test";
import {
	fingerprintOf,
	isTransientFailure,
	type StoredVerification,
	validVerification,
} from "./appImageVerification.ts";

const stored = (
	over: Partial<StoredVerification> = {},
): StoredVerification => ({
	status: "verified",
	reason: null,
	repo: "o/r",
	tag: "1.0",
	sha256: "abc",
	fingerprint: fingerprintOf({ size: 10, modified: 5 }),
	...over,
});

test("el resultado vale mientras el archivo no cambie", () => {
	assert.ok(validVerification(stored(), { size: 10, modified: 5 }));
});

test("un archivo reemplazado invalida el resultado guardado", () => {
	assert.equal(
		validVerification(stored(), { size: 11, modified: 5 }),
		undefined,
	);
	assert.equal(
		validVerification(stored(), { size: 10, modified: 6 }),
		undefined,
	);
	assert.equal(
		validVerification(undefined, { size: 10, modified: 5 }),
		undefined,
	);
});

test("los fallos de red no se guardan como resultado", () => {
	const base = { repo: null, tag: null, sha256: "x" };
	assert.equal(
		isTransientFailure({ ...base, status: "unverifiable", reason: "network" }),
		true,
	);
	assert.equal(
		isTransientFailure({
			...base,
			status: "unverifiable",
			reason: "rate_limited",
		}),
		true,
	);
	assert.equal(
		isTransientFailure({
			...base,
			status: "unverifiable",
			reason: "no_origin",
		}),
		false,
	);
	assert.equal(
		isTransientFailure({ ...base, status: "mismatch", reason: null }),
		false,
	);
});
