// Lógica pura de las apps de Windows (Wine); sin Tauri para poder probarla.

export interface WineEnvVar {
	key: string;
	value: string;
}

/** Argumentos como los escribiría en una terminal: espacios separan, comillas agrupan. */
export function parseArgs(text: string): string[] {
	const args: string[] = [];
	let current = "";
	let quote: string | null = null;
	let started = false;
	for (const char of text) {
		if (quote) {
			if (char === quote) quote = null;
			else current += char;
		} else if (char === '"' || char === "'") {
			quote = char;
			started = true;
		} else if (/\s/.test(char)) {
			if (started) args.push(current);
			current = "";
			started = false;
		} else {
			// Las barras invertidas se conservan: son rutas de Windows.
			current += char;
			started = true;
		}
	}
	if (started) args.push(current);
	return args;
}

const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Una variable por línea (`CLAVE=valor`). `invalidLine` es la primera mal escrita. */
export function parseEnv(text: string): {
	vars: WineEnvVar[];
	invalidLine: string | null;
} {
	const vars: WineEnvVar[] = [];
	for (const raw of text.split("\n")) {
		const line = raw.trim();
		if (!line) continue;
		const at = line.indexOf("=");
		const key = line.slice(0, at);
		if (at < 1 || !ENV_KEY.test(key) || key === "WINEPREFIX") {
			return { vars: [], invalidLine: line };
		}
		vars.push({ key, value: line.slice(at + 1) });
	}
	return { vars, invalidLine: null };
}

export const baseName = (path: string): string =>
	path.split("/").filter(Boolean).pop() ?? path;

export const stripExtension = (name: string): string =>
	name.replace(/\.(exe|msi|lnk)$/i, "");

/** Nombre inicial a partir del archivo: sin extensión ni coletillas de instalador. */
export function suggestedName(fileName: string): string {
	const name = stripExtension(fileName)
		.replace(/[-_. ]*(setup|installer|install)\b/gi, "")
		.replace(/[-_ ]*(x64|x86|win64|win32)\b/gi, "")
		.replace(/[-_ ]*v?\d+(\.\d+)+/gi, "")
		.replace(/[-_]+/g, " ")
		.trim();
	return name || stripExtension(fileName);
}

// Accesos y ejecutables que un instalador deja y casi nunca son la app.
const NOISE =
	/unins|uninstall|desinstal|crash|report|update|redist|vc_?redist|setup|readme|help|website|home ?page|license/i;

/** Lo que apareció tras instalar, con los accesos directos primero. */
export function launchCandidates(before: string[], after: string[]): string[] {
	const known = new Set(before);
	const added = after.filter((path) => !known.has(path));
	// Reinstalar sobre un entorno existente no añade nada: se ofrece todo.
	const pool = added.length > 0 ? added : after;
	const useful = pool.filter((path) => !NOISE.test(baseName(path)));
	const rank = (path: string) => (/\.lnk$/i.test(path) ? 0 : 1);
	return [...(useful.length > 0 ? useful : pool)].sort(
		(a, b) => rank(a) - rank(b) || baseName(a).localeCompare(baseName(b)),
	);
}

/** Identificador de carpeta: minúsculas, números y guiones (lo exige el backend). */
export function prefixId(name: string, stamp: number): string {
	const slug = name
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.slice(0, 40)
		.replace(/^-+|-+$/g, "");
	return `${slug || "app"}-${stamp.toString(36)}`;
}
