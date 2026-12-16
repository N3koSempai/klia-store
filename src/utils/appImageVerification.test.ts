import assert from "node:assert/strict";
import { test } from "node:test";
import {
	extractSha256,
	failureResult,
	fingerprintOf,
	isManual,
	isTransientFailure,
	parseRepoInput,
	type StoredVerification,
	shouldStopBatch,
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

test("todos los fallos que no dependen del archivo se consideran pasajeros", () => {
	const base = {
		repo: null,
		tag: null,
		sha256: "x",
		status: "unverifiable" as const,
	};
	for (const reason of [
		"github_error",
		"bad_response",
		"file_unreadable",
		"unknown",
	] as const) {
		assert.equal(isTransientFailure({ ...base, reason }), true, reason);
	}
	for (const reason of [
		"no_origin",
		"not_found",
		"no_digest",
		"no_releases",
		"repo_not_found",
	] as const) {
		assert.equal(isTransientFailure({ ...base, reason }), false, reason);
	}
});

test("un error crudo del backend se traduce a un motivo", () => {
	assert.equal(failureResult("file_unreadable").reason, "file_unreadable");
	assert.equal(failureResult("not_an_appimage").reason, "not_an_appimage");
	assert.equal(failureResult(new Error("boom")).reason, "unknown");
});

test("el lote se detiene solo al agotarse el límite de GitHub", () => {
	const base = {
		repo: null,
		tag: null,
		sha256: "x",
		status: "unverifiable" as const,
	};
	assert.equal(shouldStopBatch({ ...base, reason: "rate_limited" }), true);
	assert.equal(shouldStopBatch({ ...base, reason: "network" }), false);
});

test("acepta el repositorio escrito de varias formas", () => {
	for (const input of [
		"cemu-project/Cemu",
		"github.com/cemu-project/Cemu",
		"https://github.com/cemu-project/Cemu.git",
		"https://github.com/cemu-project/Cemu/releases/tag/v2.6",
		"  cemu-project/Cemu ",
	]) {
		assert.equal(parseRepoInput(input), "cemu-project/Cemu", input);
	}
	for (const input of [
		"",
		"Cemu",
		"a/b c",
		"https://gitlab.com/a/b",
		"../x/y",
	]) {
		assert.equal(parseRepoInput(input), null, input);
	}
});

test("extrae el SHA-256 de un texto pegado", () => {
	const h = "0c20c4aeb800bb13d9bab9474ef45a6f8fcde6402cad9b32ac2a1bbd03186313";
	assert.equal(extractSha256(h), h);
	assert.equal(
		extractSha256(`SHA256:${h.toUpperCase()}`.replace("SHA256", "sha256")),
		h,
	);
	assert.equal(extractSha256(`${h}  Cemu.AppImage`), h);
	assert.equal(extractSha256(h.slice(1)), null);
	assert.equal(extractSha256("hola"), null);
});

test("solo se marcan como manuales los resultados con fuente del usuario", () => {
	const base = {
		status: "verified" as const,
		reason: null,
		repo: null,
		tag: null,
		sha256: "x",
		fingerprint: "1:1",
	};
	assert.equal(isManual({ ...base, source: "repo" }), true);
	assert.equal(isManual({ ...base, source: "hash" }), true);
	assert.equal(isManual({ ...base, source: "file" }), false);
	assert.equal(isManual({ ...base }), false);
	assert.equal(isManual(null), false);
});
