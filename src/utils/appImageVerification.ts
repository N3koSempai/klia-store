// Lógica pura de la verificación de AppImage (sin Tauri ni React).

export type AppImageVerifyStatus = "verified" | "unverifiable" | "mismatch";

// Por qué no se pudo concluir (ver `appimage_verify.rs`).
export type AppImageVerifyReason =
	| "no_origin"
	| "not_found"
	| "no_digest"
	| "no_releases"
	| "repo_not_found"
	| "network"
	| "rate_limited"
	| "github_error"
	| "bad_response"
	| "file_unreadable"
	| "not_an_appimage"
	| "invalid_repo"
	| "unknown";

// Cómo se llegó al resultado: "file" = el origen que declara el propio archivo;
// "repo" = un repositorio que eligió el usuario; "hash" = un SHA-256 que
// aportó el usuario. Los dos últimos valen lo que valga esa fuente.
export type VerificationSource = "file" | "repo" | "hash";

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
	// Ausente en resultados guardados antes de existir la verificación manual.
	source?: VerificationSource;
}

export const isManual = (stored: StoredVerification | null | undefined) =>
	stored?.source === "repo" || stored?.source === "hash";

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

// Fallos que no dicen nada del archivo (sin red, límite de GitHub, error del
// servidor, respuesta ilegible, archivo no accesible ahora): no se guardan,
// para volver a intentarlo en vez de dar el resultado por bueno.
const TRANSIENT_REASONS: AppImageVerifyReason[] = [
	"network",
	"rate_limited",
	"github_error",
	"bad_response",
	"file_unreadable",
	"invalid_repo",
	"unknown",
];

export const isTransientFailure = (result: AppImageVerification): boolean =>
	result.status === "unverifiable" &&
	result.reason !== null &&
	TRANSIENT_REASONS.includes(result.reason);

// Convierte un error crudo del backend en un resultado explicable.
export const failureResult = (error: unknown): AppImageVerification => {
	const code = typeof error === "string" ? error : "";
	const reason: AppImageVerifyReason =
		code === "not_an_appimage" || code === "file_unreadable" ? code : "unknown";
	return { status: "unverifiable", reason, repo: null, tag: null, sha256: "" };
};

// Con el límite de GitHub agotado, seguir con el resto solo gasta intentos.
export const shouldStopBatch = (result: AppImageVerification): boolean =>
	result.reason === "rate_limited";

// Los nombres de usuario de GitHub solo llevan letras, números y guiones; así
// un host como "gitlab.com" no se confunde con un dueño. Refleja el backend.
const SLUG = /^[A-Za-z0-9._-]{1,100}$/;
const OWNER = /^[A-Za-z0-9-]{1,100}$/;

// "dueño/repo", "github.com/dueño/repo" o una URL completa -> "dueño/repo".
export const parseRepoInput = (raw: string): string | null => {
	let text = raw
		.trim()
		.replace(/^https?:\/\//, "")
		.replace(/^www\./, "");
	text = text.replace(/^github\.com\//, "");
	const [owner, repoRaw] = text.split("/");
	const repo = repoRaw?.replace(/\.git$/, "");
	if (!owner || !repo || !OWNER.test(owner) || !SLUG.test(repo)) return null;
	return `${owner}/${repo}`;
};

// Primer SHA-256 (64 hex) en un texto pegado: acepta "sha256:<hash>" y las
// líneas "<hash>  archivo" de los .sha256. Refleja el backend.
export const extractSha256 = (raw: string): string | null => {
	for (const token of raw.split(/\s+/)) {
		const clean = token.replace(/^\*/, "").replace(/^sha256:/, "");
		if (/^[0-9a-fA-F]{64}$/.test(clean)) return clean.toLowerCase();
	}
	return null;
};
