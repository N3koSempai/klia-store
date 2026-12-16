import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
	type AppImageVerification,
	failureResult,
	fingerprintOf,
	isTransientFailure,
	type StoredVerification,
	type VerificationSource,
	validVerification,
} from "../utils/appImageVerification";

export interface AppImageEntry {
	path: string;
	file_name: string;
	name: string;
	version: string;
	size: number;
	// Segundos desde la época; junto con `size` identifica el archivo verificado.
	modified: number;
	executable: boolean;
}

// Lo que se lee de dentro del AppImage (sin ejecutarlo). Todo es opcional:
// un AppImage raro puede no traer nada y la tarjeta usa el nombre del archivo.
export interface AppImageMeta {
	name?: string | null;
	version?: string | null;
	comment?: string | null;
	categories: string[];
	icon_path?: string | null;
	// "dueño/repo" de GitHub, de la información de actualización del archivo.
	github_repo?: string | null;
	// Repo que sugieren los metadatos del propio archivo (no es una garantía).
	suggested_repo?: string | null;
}

const META_CONCURRENCY = 3;

// Carpeta de datos que dejó la app (ver `find_appimage_data`).
export interface AppImageData {
	path: string;
	kind: "config" | "share" | "cache" | "portable";
	size_kb: number;
}

export interface DeleteReport {
	file_deleted: boolean;
	data_deleted: string[];
	failed: string[];
}

interface AppImageStore {
	// Carpeta que el usuario eligió; null = aún no eligió ninguna.
	folder: string | null;
	// Resultado del último escaneo (no se persiste).
	apps: AppImageEntry[] | null;
	isScanning: boolean;
	// Metadatos por ruta; se completan en segundo plano tras el escaneo.
	meta: Record<string, AppImageMeta>;
	// "folder_missing" cuando la carpeta ya no existe.
	error: string | null;
	// Resultados de verificación por ruta (persistidos, con la huella del
	// archivo para saber si siguen vigentes).
	verification: Record<string, StoredVerification>;
	// Rutas que se están verificando ahora mismo.
	verifying: Record<string, true>;
	// AppImage que ya están en el menú del escritorio (no se persiste: se lee
	// del sistema, que es la fuente de verdad).
	installed: Record<string, true>;
	// Rutas quitadas del listado por el usuario (el archivo sigue en disco).
	hidden: string[];
	// Carpeta para la que el usuario ya dijo "ahora no" a verificar todo.
	verifyPromptDismissedFor: string | null;
	setFolder: (folder: string | null) => void;
	scan: () => Promise<void>;
	verify: (
		app: AppImageEntry,
		options?: { repo?: string },
	) => Promise<AppImageVerification>;
	// Compara con un SHA-256 que aporta el usuario (ya validado).
	verifyHash: (
		app: AppImageEntry,
		expected: string,
	) => Promise<AppImageVerification>;
	dismissVerifyPrompt: () => void;
	refreshInstalled: () => Promise<void>;
	// Devuelve null si todo fue bien, o el código del error.
	installToMenu: (
		app: AppImageEntry,
		meta?: AppImageMeta,
	) => Promise<string | null>;
	uninstallFromMenu: (app: AppImageEntry) => Promise<string | null>;
	hide: (path: string) => void;
	unhideAll: () => void;
	deleteApp: (
		app: AppImageEntry,
		name: string,
		dataPaths: string[],
	) => Promise<DeleteReport | string>;
}

type StoreGet = () => AppImageStore;
type StoreSet = (partial: Partial<AppImageStore>) => void;

// Lee los metadatos de los AppImage que aún no los tienen, unos pocos a la vez
// para no saturar el disco. Un fallo en uno no afecta a los demás.
async function loadMeta(
	apps: AppImageEntry[],
	folder: string,
	get: StoreGet,
	set: StoreSet,
) {
	const pending = apps.filter((a) => !(a.path in get().meta));
	const worker = async () => {
		for (let app = pending.shift(); app; app = pending.shift()) {
			let meta: AppImageMeta = { categories: [] };
			try {
				meta = await invoke<AppImageMeta>("get_appimage_meta", {
					path: app.path,
				});
			} catch (error) {
				console.error(`Error reading metadata of ${app.path}:`, error);
			}
			// Se descarta si el usuario cambió de carpeta mientras tanto.
			if (get().folder !== folder) return;
			set({ meta: { ...get().meta, [app.path]: meta } });
		}
	};
	await Promise.all(Array.from({ length: META_CONCURRENCY }, worker));
}

function remember(
	get: StoreGet,
	set: StoreSet,
	app: AppImageEntry,
	result: AppImageVerification,
	source: VerificationSource,
) {
	if (isTransientFailure(result)) return;
	set({
		verification: {
			...get().verification,
			[app.path]: { ...result, fingerprint: fingerprintOf(app), source },
		},
	});
}

export const useAppImageStore = create<AppImageStore>()(
	persist(
		(set, get) => ({
			folder: null,
			apps: null,
			isScanning: false,
			meta: {},
			error: null,
			verification: {},
			verifying: {},
			installed: {},
			hidden: [],
			verifyPromptDismissedFor: null,

			setFolder: (folder) => {
				set({
					folder,
					apps: null,
					meta: {},
					error: null,
					verifyPromptDismissedFor: null,
				});
				if (folder) void get().scan();
			},

			scan: async () => {
				const { folder } = get();
				if (!folder) return;
				set({ isScanning: true, error: null });
				try {
					const apps = await invoke<AppImageEntry[]>("scan_appimages", {
						folder,
					});
					// Si cambió la carpeta mientras escaneaba, se descarta el resultado.
					if (get().folder === folder) {
						set({ apps });
						void loadMeta(apps, folder, get, set);
						void get().refreshInstalled();
					}
				} catch (error) {
					console.error("Error scanning AppImages:", error);
					if (get().folder === folder) {
						set({
							apps: [],
							error: typeof error === "string" ? error : "scan_failed",
						});
					}
				} finally {
					set({ isScanning: false });
				}
			},

			// Guarda el resultado salvo que sea un fallo pasajero (sin red, límite de
			// GitHub…): esos no dicen nada del archivo y se podrán reintentar.
			verify: async (app, options) => {
				set({ verifying: { ...get().verifying, [app.path]: true } });
				// Un repositorio elegido antes por el usuario se conserva al reverificar.
				const previous = validVerification(get().verification[app.path], app);
				const repo =
					options?.repo ??
					(previous?.source === "repo"
						? (previous.repo ?? undefined)
						: undefined);
				try {
					const result = await invoke<AppImageVerification>("verify_appimage", {
						path: app.path,
						repo: repo ?? null,
					});
					remember(get, set, app, result, repo ? "repo" : "file");
					return result;
				} catch (error) {
					console.error(`Error verifying ${app.path}:`, error);
					return failureResult(error);
				} finally {
					const { [app.path]: _done, ...rest } = get().verifying;
					set({ verifying: rest });
				}
			},

			verifyHash: async (app, expected) => {
				set({ verifying: { ...get().verifying, [app.path]: true } });
				try {
					const result = await invoke<AppImageVerification>(
						"compare_appimage_hash",
						{ path: app.path, expected },
					);
					remember(get, set, app, result, "hash");
					return result;
				} catch (error) {
					console.error(`Error comparing hash of ${app.path}:`, error);
					return failureResult(error);
				} finally {
					const { [app.path]: _done, ...rest } = get().verifying;
					set({ verifying: rest });
				}
			},

			refreshInstalled: async () => {
				const apps = get().apps ?? [];
				try {
					const paths = await invoke<string[]>("appimage_menu_state", {
						paths: apps.map((a) => a.path),
					});
					set({ installed: Object.fromEntries(paths.map((p) => [p, true])) });
				} catch (error) {
					console.error("Error reading the menu state:", error);
				}
			},

			installToMenu: async (app, meta) => {
				try {
					await invoke("install_appimage_menu", {
						path: app.path,
						name: meta?.name || app.name,
						comment: meta?.comment ?? null,
						categories: meta?.categories ?? [],
						iconPath: meta?.icon_path ?? null,
					});
					set({ installed: { ...get().installed, [app.path]: true } });
					return null;
				} catch (error) {
					console.error(`Error adding ${app.path} to the menu:`, error);
					return typeof error === "string" ? error : "unknown";
				}
			},

			uninstallFromMenu: async (app) => {
				try {
					await invoke("uninstall_appimage_menu", { path: app.path });
					const { [app.path]: _gone, ...rest } = get().installed;
					set({ installed: rest });
					return null;
				} catch (error) {
					console.error(`Error removing ${app.path} from the menu:`, error);
					return typeof error === "string" ? error : "unknown";
				}
			},

			hide: (path) => set({ hidden: [...new Set([...get().hidden, path])] }),
			unhideAll: () => set({ hidden: [] }),

			deleteApp: async (app, name, dataPaths) => {
				try {
					const report = await invoke<DeleteReport>("delete_appimage", {
						path: app.path,
						name,
						dataPaths,
					});
					if (report.file_deleted) {
						const { [app.path]: _i, ...installed } = get().installed;
						const { [app.path]: _v, ...verification } = get().verification;
						const { [app.path]: _m, ...meta } = get().meta;
						set({
							installed,
							verification,
							meta,
							apps: (get().apps ?? []).filter((a) => a.path !== app.path),
							hidden: get().hidden.filter((p) => p !== app.path),
						});
					}
					return report;
				} catch (error) {
					console.error(`Error deleting ${app.path}:`, error);
					return typeof error === "string" ? error : "unknown";
				}
			},

			dismissVerifyPrompt: () =>
				set({ verifyPromptDismissedFor: get().folder }),
		}),
		{
			name: "klia-appimage",
			partialize: ({
				folder,
				verification,
				verifyPromptDismissedFor,
				hidden,
			}) => ({
				folder,
				verification,
				verifyPromptDismissedFor,
				hidden,
			}),
		},
	),
);
