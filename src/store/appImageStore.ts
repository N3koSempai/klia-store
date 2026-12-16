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

interface AppImageStore {
	// Carpeta que el usuario eligió; null = aún no eligió ninguna.
	folder: string | null;
	// Resultado del último escaneo (no se persiste).
	apps: AppImageEntry[] | null;
	isScanning: boolean;
	// "folder_missing" cuando la carpeta ya no existe.
	error: string | null;
	setFolder: (folder: string | null) => void;
	scan: () => Promise<void>;
}

export const useAppImageStore = create<AppImageStore>()(
	persist(
		(set, get) => ({
			folder: null,
			apps: null,
			isScanning: false,
			error: null,

			setFolder: (folder) => {
				set({ folder, apps: null, error: null });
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
					if (get().folder === folder) set({ apps });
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
