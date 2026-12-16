import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface AppImageEntry {
	path: string;
	file_name: string;
	name: string;
	version: string;
	size: number;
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
	setFolder: (folder: string | null) => void;
	scan: () => Promise<void>;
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

			setFolder: (folder) => {
				set({ folder, apps: null, meta: {}, error: null });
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
		}),
		{
			name: "klia-appimage",
			partialize: ({ folder }) => ({ folder }),
		},
	),
);
