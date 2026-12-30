import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type WineArch = "win32" | "win64";

export interface WinePrefix {
	path: string;
	arch: WineArch;
}

export interface WineHost {
	version: string | null;
	win32: boolean;
	vulkan: boolean;
	winetricks: boolean;
	cabextract: boolean;
	prefixes: WinePrefix[];
}

export interface WineFile {
	path: string;
	file_name: string;
	kind: "exe" | "msi" | "lnk";
	installer: boolean;
}

export interface WineApp {
	id: string;
	name: string;
	// Lo que se lanza (ruta del host): .exe, .lnk o .msi.
	target: string;
	prefix: string;
	// El entorno se creó para esta app, así que se puede borrar con ella.
	ownsPrefix: boolean;
	// Tal como los escribió el usuario; se interpretan al lanzar.
	args: string;
	env: string;
}

export const WINE_COMPONENTS = ["vcrun2022", "corefonts", "dotnet48"] as const;
export type WineComponent = (typeof WINE_COMPONENTS)[number];

// DXVK y los componentes son del entorno, no de la app: varias pueden compartirlo.
export interface PrefixExtras {
	dxvk?: string;
	components?: WineComponent[];
}

interface WineStore {
	apps: WineApp[];
	extras: Record<string, PrefixExtras>;
	// Lo que hay en el host; null hasta la primera consulta (no se persiste).
	host: WineHost | null;
	loadHost: () => Promise<WineHost | null>;
	addApp: (app: WineApp) => void;
	updateApp: (app: WineApp) => void;
	// Con `deletePrefix` borra también el entorno. Devuelve el error, si lo hay.
	removeApp: (app: WineApp, deletePrefix: boolean) => Promise<string | null>;
	installDxvk: (prefix: string) => Promise<void>;
	removeDxvk: (prefix: string) => Promise<void>;
	installComponent: (prefix: string, component: WineComponent) => Promise<void>;
}

export const useWineStore = create<WineStore>()(
	persist(
		(set, get) => {
			const setExtras = (prefix: string, change: PrefixExtras) =>
				set({
					extras: {
						...get().extras,
						[prefix]: { ...get().extras[prefix], ...change },
					},
				});

			return {
				apps: [],
				extras: {},
				host: null,

				loadHost: async () => {
					try {
						const host = await invoke<WineHost>("wine_host_info");
						set({ host });
						return host;
					} catch (error) {
						console.error("Error reading the Wine setup:", error);
						return null;
					}
				},

				addApp: (app) => set({ apps: [...get().apps, app] }),
				updateApp: (app) =>
					set({ apps: get().apps.map((a) => (a.id === app.id ? app : a)) }),

				removeApp: async (app, deletePrefix) => {
					if (deletePrefix) {
						try {
							await invoke("wine_delete_prefix", { prefix: app.prefix });
						} catch (error) {
							console.error(`Error deleting ${app.prefix}:`, error);
							return String(error);
						}
						const { [app.prefix]: _gone, ...extras } = get().extras;
						set({ extras });
					}
					set({ apps: get().apps.filter((a) => a.id !== app.id) });
					return null;
				},

				installDxvk: async (prefix) => {
					const version = await invoke<string>("wine_install_dxvk", { prefix });
					setExtras(prefix, { dxvk: version });
				},

				removeDxvk: async (prefix) => {
					await invoke("wine_remove_dxvk", { prefix });
					setExtras(prefix, { dxvk: undefined });
				},

				installComponent: async (prefix, component) => {
					await invoke("wine_install_component", { prefix, component });
					const done = get().extras[prefix]?.components ?? [];
					setExtras(prefix, {
						components: [...new Set([...done, component])],
					});
				},
			};
		},
		{
			name: "klia-wine",
			partialize: ({ apps, extras }) => ({ apps, extras }),
		},
	),
);
