import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";
import type { InstalledAppInfo } from "../../../store/installedAppsStore";
import type {
	DebUpdateStatus,
	DebUpdatesReport,
} from "../../../utils/debUpdates";

interface CheckResult {
	apps: InstalledAppInfo[];
	report: DebUpdatesReport | null;
}

// Estado de actualización de las apps .deb. Se vuelve a comprobar cada vez que
// cambia la lista instalada. Solo lectura: no pide contraseña ni usa la red.
export const useDebUpdates = (debApps: InstalledAppInfo[] | null) => {
	const [result, setResult] = useState<CheckResult | null>(null);

	useEffect(() => {
		if (debApps === null) return;
		let cancelled = false;
		invoke<DebUpdatesReport>("get_deb_updates", {
			packages: debApps.map((a) => a.appId),
		})
			.catch((error) => {
				console.error("Error checking deb updates:", error);
				return null;
			})
			.then((report) => {
				if (!cancelled) setResult({ apps: debApps, report });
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
