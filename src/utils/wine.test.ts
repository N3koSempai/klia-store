import assert from "node:assert/strict";
import { test } from "node:test";
import {
	launchCandidates,
	parseArgs,
	parseEnv,
	prefixId,
	suggestedName,
} from "./wine.ts";

test("los argumentos respetan comillas y rutas de Windows", () => {
	assert.deepEqual(parseArgs(`-a  "dos palabras" C:\\juegos ''`), [
		"-a",
		"dos palabras",
		"C:\\juegos",
		"",
	]);
	assert.deepEqual(parseArgs("   "), []);
});

test("las variables se leen una por línea y se señala la mala", () => {
	assert.deepEqual(parseEnv("A=1\n\n DXVK_HUD=fps,devinfo ").vars, [
		{ key: "A", value: "1" },
		{ key: "DXVK_HUD", value: "fps,devinfo" },
	]);
	assert.equal(parseEnv("sin igual").invalidLine, "sin igual");
	assert.equal(parseEnv("WINEPREFIX=/x").invalidLine, "WINEPREFIX=/x");
});

test("solo se ofrece lo nuevo, sin desinstaladores y con accesos primero", () => {
	const before = ["/p/wordpad.exe"];
	const after = [
		...before,
		"/p/App/app.exe",
		"/p/App/unins000.exe",
		"/p/Start Menu/App.lnk",
	];
	assert.deepEqual(launchCandidates(before, after), [
		"/p/Start Menu/App.lnk",
		"/p/App/app.exe",
	]);
	assert.deepEqual(launchCandidates(before, before), before);
});

test("el nombre sugerido quita instalador, arquitectura y versión", () => {
	assert.equal(
		suggestedName("Notepad-Plus_Setup-x64-8.6.2.exe"),
		"Notepad Plus",
	);
	assert.equal(suggestedName("setup.exe"), "setup");
});

test("el identificador del entorno solo usa caracteres válidos", () => {
	assert.match(prefixId("Ñandú 2: ¡El juego!", 1000), /^nandu-2-el-juego-rs$/);
	assert.match(prefixId("日本", 1), /^app-1$/);
});
