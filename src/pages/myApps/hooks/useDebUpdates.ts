import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo } from "react";
import { useDebAppsStore } from "../../../store/debAppsStore";
import type { InstalledAppInfo } from "../../../store/installedAppsStore";
import type {
	DebUpdateStatus,
	DebUpdatesReport,
} from "../../../utils/debUpdates";

// Estado de actualización de las apps .deb. Se vuelve a comprobar cada vez que
// cambia la lista instalada. Solo lectura: no pide contraseña ni usa la red.
export const useDebUpdates = (debApps: InstalledAppInfo[] | null) => {
	const result = useDebAppsStore((s) => s.checkResult);

	useEffect(() => {
		if (debApps === null) return;
		// Ya comprobada esta misma lista (p. ej. al volver a la página): no repetir.
		if (useDebAppsStore.getState().checkResult?.apps === debApps) return;
		let cancelled = false;
		invoke<DebUpdatesReport>("get_deb_updates", {
			packages: debApps.map((a) => a.appId),
		})
			.catch((error) => {
				console.error("Error checking deb updates:", error);
				return null;
			})
			.then((report) => {
				if (!cancelled)
					useDebAppsStore.getState().setCheckResult({ apps: debApps, report });
			});
		return () => {
			cancelled = true;
		};
	}, [debApps]);

	const statuses = useMemo(() => {
		const map: Record<string, DebUpdateStatus> = {};
		for (const status of result?.report?.packages ?? []) {
			map[status.package] = status;
		}
		return map;
	}, [result]);

	const pending = useMemo(
		() => Object.values(statuses).filter((s) => s.state === "update"),
		[statuses],
	);

	const isChecking = debApps === null || result?.apps !== debApps;

	return {
		statuses,
		pending,
		isChecking,
		listsUpdatedAt: result?.report?.lists_updated_at ?? null,
	};
};
