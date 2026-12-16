// Lógica pura de la verificación de AppImage (sin Tauri ni React).

export type AppImageVerifyStatus = "verified" | "unverifiable" | "mismatch";

// Por qué no se pudo concluir (ver `appimage_verify.rs`).
export type AppImageVerifyReason =
	| "no_origin"
	| "not_found"
	| "network"
	| "rate_limited";

export interface AppImageVerification {
	status: AppImageVerifyStatus;
	reason: AppImageVerifyReason | null;
	repo: string | null;
	tag: string | null;
	sha256: string;
}

// Resultado guardado junto con la huella del archivo que se verificó.
export interface StoredVerification extends AppImageVerification {
	fingerprint: string;
}

interface FileIdentity {
	size: number;
	modified: number;
}

// Un archivo reemplazado cambia de tamaño o de fecha: el resultado guardado
// deja de valer y hay que verificar de nuevo.
export const fingerprintOf = (file: FileIdentity): string =>
	`${file.size}:${file.modified}`;

export const validVerification = (
	stored: StoredVerification | undefined,
	file: FileIdentity,
): StoredVerification | undefined =>
	stored && stored.fingerprint === fingerprintOf(file) ? stored : undefined;

// Un fallo de red o el límite de GitHub no dicen nada del archivo: no se
// guardan, para volver a intentarlo en vez de dar el resultado por bueno.
export const isTransientFailure = (result: AppImageVerification): boolean =>
	result.status === "unverifiable" &&
	(result.reason === "network" || result.reason === "rate_limited");
