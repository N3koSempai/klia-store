import { invoke } from "@tauri-apps/api/core";
import { useCallback } from "react";
import { useDebAppsStore } from "../../../store/debAppsStore";
import type { DebAppRust } from "../../../types/installedPackages";
import { toDebAppInfo } from "../../../utils/installedApps";

// Lista de paquetes .deb instalados, cargada bajo demanda y guardada en un store
// global para que persista al navegar. `load(true)` fuerza un refresco.
export const useDebApps = () => {
	const debApps = useDebAppsStore((s) => s.debApps);
	const isLoadingDebs = useDebAppsStore((s) => s.isLoadingDebs);

	const loadDebApps = useCallback(async (force = false) => {
		const {
			debApps: current,
			setDebApps,
			setIsLoadingDebs,
		} = useDebAppsStore.getState();
		if (!force && current !== null) return;
		setIsLoadingDebs(true);
		try {
			const response = await invoke<DebAppRust[]>("get_installed_debs");
			setDebApps(response.map(toDebAppInfo));
		} catch (error) {
			console.error("Error loading deb apps:", error);
			// Fallo silencioso: se conserva la lista anterior, si la había.
			setDebApps((previous) => previous ?? []);
		} finally {
			setIsLoadingDebs(false);
		}
	}, []);

	return { debApps, isLoadingDebs, loadDebApps };
};
