import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { isDebSupportEnabled, type SystemInfo } from "../utils/debSupport";

interface DebSupportStore {
	// null = automático según el sistema detectado.
	preference: boolean | null;
	// Se detecta en cada arranque; no se persiste.
	system: SystemInfo | null;
	setPreference: (value: boolean) => void;
	detectSystem: () => Promise<void>;
}

export const useDebSupportStore = create<DebSupportStore>()(
	persist(
		(set) => ({
			preference: null,
			system: null,

			setPreference: (value) => set({ preference: value }),
			detectSystem: async () => {
				try {
					set({ system: await invoke<SystemInfo>("get_system_info") });
				} catch (error) {
					console.error("Failed to detect the system:", error);
					set({ system: { family: "unknown", name: null } });
				}
			},
		}),
		{
			name: "klia-deb-support",
			partialize: ({ preference }) => ({ preference }),
		},
	),
);

export const useDebSupportEnabled = () =>
	useDebSupportStore((s) =>
		isDebSupportEnabled(s.preference, s.system?.family ?? null),
	);
