import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
	type AppImageVerification,
	fingerprintOf,
	isTransientFailure,
	type StoredVerification,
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
}

const META_CONCURRENCY = 3;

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
	// Carpeta para la que el usuario ya dijo "ahora no" a verificar todo.
	verifyPromptDismissedFor: string | null;
	setFolder: (folder: string | null) => void;
	scan: () => Promise<void>;
	verify: (app: AppImageEntry) => Promise<AppImageVerification | null>;
	verifyAll: (apps: AppImageEntry[]) => Promise<void>;
	dismissVerifyPrompt: () => void;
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

			verify: async (app) => {
				set({ verifying: { ...get().verifying, [app.path]: true } });
				try {
					const result = await invoke<AppImageVerification>("verify_appimage", {
						path: app.path,
					});
					// Un fallo pasajero (sin red, límite de GitHub) no es un
					// resultado: no se guarda y se podrá reintentar.
					if (!isTransientFailure(result)) {
						set({
							verification: {
								...get().verification,
								[app.path]: { ...result, fingerprint: fingerprintOf(app) },
							},
						});
					}
					return result;
				} catch (error) {
					console.error(`Error verifying ${app.path}:`, error);
					return null;
				} finally {
					const { [app.path]: _done, ...rest } = get().verifying;
					set({ verifying: rest });
				}
			},

			// Uno por uno: hashear archivos grandes en paralelo satura el disco y
			// todos comparten la misma cuota de la API de GitHub.
			verifyAll: async (apps) => {
				for (const app of apps) {
					await get().verify(app);
				}
			},

			dismissVerifyPrompt: () =>
				set({ verifyPromptDismissedFor: get().folder }),
		}),
		{
			name: "klia-appimage",
			partialize: ({ folder, verification, verifyPromptDismissedFor }) => ({
				folder,
				verification,
				verifyPromptDismissedFor,
			}),
		},
	),
);
