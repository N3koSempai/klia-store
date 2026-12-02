import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import type { InstalledAppInfo } from "../store/installedAppsStore";
import { useInstalledAppsStore } from "../store/installedAppsStore";
import { dbCacheManager } from "../utils/dbCache";
import { applyDebUpdates, debFailureKey } from "../utils/debOperations";
import {
	type DebPlanChange,
	type DebTarget,
	selectSystemRefs,
} from "../utils/debUpdates";
import {
	updateFlatpakApp,
	updateSystemFlatpaks,
} from "../utils/flatpakOperations";
import { resolveGithubRepoForUpdate } from "../utils/githubReleaseApps";
import { fetchAvailableUpdates } from "../utils/updateChecker";

interface UpdateAllProgress {
	totalApps: number;
	currentAppIndex: number;
	currentAppName: string;
	currentAppProgress: number;
}

interface UpdateSummary {
	successCount: number;
	errorCount: number;
}

export interface DebBatch {
	targets: DebTarget[];
	/** Plan que el usuario revisó; el backend aborta si ya no coincide. */
	changes: DebPlanChange[];
}

interface UseUpdateAllReturn {
	updateAll: (
		appsToUpdate: InstalledAppInfo[],
		systemUpdatesCount: number,
		deb?: DebBatch | null,
	) => Promise<void>;
	isUpdatingDeb: boolean;
	isUpdatingAll: boolean;
	updateAllProgress: UpdateAllProgress;
	updateAllOutput: string[];
	systemUpdatesCount: number;
	isUpdatingSystem: boolean;
	systemUpdateProgress: number;
	updateSummary: UpdateSummary | null;
	clearUpdateAll: () => void;
}

export function useUpdateAll(onComplete?: () => void): UseUpdateAllReturn {
	const { t } = useTranslation();
	const [isUpdatingDeb, setIsUpdatingDeb] = useState(false);
	const getUpdateInfo = useInstalledAppsStore((state) => state.getUpdateInfo);
	const clearAvailableUpdate = useInstalledAppsStore(
		(state) => state.clearAvailableUpdate,
	);
	const [isUpdatingAll, setIsUpdatingAll] = useState(false);
	const [updateAllProgress, setUpdateAllProgress] = useState<UpdateAllProgress>(
		{
			totalApps: 0,
			currentAppIndex: 0,
			currentAppName: "",
			currentAppProgress: 0,
		},
	);
	const [updateAllOutput, setUpdateAllOutput] = useState<string[]>([]);
	const [systemUpdatesCount, setSystemUpdatesCount] = useState(0);
	const [isUpdatingSystem, setIsUpdatingSystem] = useState(false);
	const [systemUpdateProgress, setSystemUpdateProgress] = useState(0);
	const [updateSummary, setUpdateSummary] = useState<UpdateSummary | null>(
		null,
	);

	const updateAll = useCallback(
		async (
			appsToUpdate: InstalledAppInfo[],
			initialSystemUpdates: number,
			deb: DebBatch | null = null,
		) => {
			if (appsToUpdate.length === 0 && initialSystemUpdates === 0 && !deb) {
				return;
			}
			// El lote deb es un paso más del progreso general.
			const debSteps = deb ? 1 : 0;

			setIsUpdatingAll(true);
			setUpdateAllOutput([]);
			setSystemUpdatesCount(initialSystemUpdates);
			setIsUpdatingSystem(false);
			setUpdateAllProgress({
				totalApps: appsToUpdate.length,
				currentAppIndex: 0,
				currentAppName: "",
				currentAppProgress: 0,
			});

			let errorCount = 0;
			const successfullyUpdatedAppIds: string[] = [];
			let debSuccessCount = 0;

			// Los .deb van primero: la contraseña se pide justo tras confirmar,
			// con el plan recién revisado, y no al final de una espera larga.
			if (deb) {
				setIsUpdatingDeb(true);
				setUpdateAllOutput([t("debUpdates.applying")]);
				const result = await applyDebUpdates(deb.targets, deb.changes, (line) =>
					setUpdateAllOutput((prev) => [...prev, line]),
				);
				if (result.exitCode === 0) {
					debSuccessCount = deb.targets.length;
					setUpdateAllOutput((prev) => [
						...prev,
						"",
						`✓ ${t("debUpdates.applied")}`,
					]);
				} else {
					errorCount++;
					setUpdateAllOutput((prev) => [
						...prev,
						"",
						`✗ ${t(debFailureKey(result), { code: result.exitCode })}`,
					]);
				}
				setUpdateAllProgress((prev) => ({ ...prev, currentAppIndex: 1 }));
				setIsUpdatingDeb(false);
			}

			// ===== PHASE 1: Update user apps =====
			for (let i = 0; i < appsToUpdate.length; i++) {
				const app = appsToUpdate[i];

				// Update progress for current app
				setUpdateAllProgress({
					totalApps: appsToUpdate.length,
					currentAppIndex: debSteps + i,
					currentAppName: app.name,
					currentAppProgress: 0,
				});

				setUpdateAllOutput((prev) => [
					...prev,
					"",
					`[${i + 1}/${appsToUpdate.length}] Actualizando ${app.name} (${app.appId})...`,
				]);

				try {
					const githubRepo = resolveGithubRepoForUpdate(
						app.appId,
						app.source,
						getUpdateInfo(app.appId),
					);
					const result = await updateFlatpakApp(
						app.appId,
						(progress) => {
							// Update progress bar
							setUpdateAllProgress((prev) => ({
								...prev,
								currentAppProgress: progress.progress ?? 0,
							}));

							// Add output line to terminal
							setUpdateAllOutput((prev) => [...prev, progress.output]);
						},
						githubRepo,
					);

					if (result.success) {
						setUpdateAllOutput((prev) => [
							...prev,
							"",
							`✓ ${app.name} actualizado exitosamente`,
						]);
						clearAvailableUpdate(app.appId);
						successfullyUpdatedAppIds.push(app.appId);
					} else {
						errorCount++;
						setUpdateAllOutput((prev) => [
							...prev,
							"",
							`✗ Error al actualizar ${app.name} (código: ${result.exitCode})`,
						]);
					}
				} catch (error) {
					errorCount++;
					setUpdateAllOutput((prev) => [
						...prev,
						"",
						`✗ Error al actualizar ${app.name}: ${error}`,
					]);
				}

				// Mark this app as complete
				setUpdateAllProgress({
					totalApps: appsToUpdate.length,
					currentAppIndex: debSteps + i + 1,
					currentAppName: app.name,
					currentAppProgress: 100,
				});
			}

			// ===== PHASE 2: Update system packages =====
			if (initialSystemUpdates > 0) {
				const finishSystemStep = () =>
					setUpdateAllProgress((prev) => ({
						...prev,
						currentAppIndex: debSteps + prev.totalApps + 1,
					}));

				try {
					// Se vuelve a consultar (algunos runtimes pueden haber llegado
					// como dependencias) y se piden por nombre: nunca un
					// `flatpak update` global, que incluiría las apps excluidas.
					const refs = selectSystemRefs(
						await fetchAvailableUpdates(),
						new Set(
							useInstalledAppsStore
								.getState()
								.installedAppsInfo.map((a) => a.appId),
						),
					);
					setSystemUpdatesCount(refs.length);
					setIsUpdatingSystem(true);

					if (refs.length > 0) {
						setSystemUpdateProgress(0);
						setUpdateAllOutput((prev) => [
							...prev,
							"",
							`Actualizando ${refs.length} paquete(s) del sistema (runtimes, extensiones, etc.)...`,
						]);

						const result = await updateSystemFlatpaks(refs, (progress) => {
							// Update progress bar
							setSystemUpdateProgress(progress.progress ?? 0);

							// Add output line to terminal
							setUpdateAllOutput((prev) => [...prev, progress.output]);
						});

						if (result.success) {
							setUpdateAllOutput((prev) => [
								...prev,
								"",
								"✓ Paquetes del sistema actualizados exitosamente",
							]);
							setSystemUpdateProgress(100);
						} else {
							errorCount++;
							setUpdateAllOutput((prev) => [
								...prev,
								"",
								`✗ Error al actualizar paquetes del sistema (código: ${result.exitCode})`,
							]);
						}
					} else {
						// All system updates were already installed during user app updates
						setSystemUpdateProgress(100);
						setUpdateAllOutput((prev) => [
							...prev,
							"",
							"✓ Los paquetes del sistema ya fueron actualizados como dependencias",
						]);
					}
				} catch (error) {
					errorCount++;
					setUpdateAllOutput((prev) => [
						...prev,
						"",
						`✗ Error al actualizar paquetes del sistema: ${error}`,
					]);
				}

				// Mark system updates as complete
				finishSystemStep();
				setIsUpdatingSystem(false);
			}

			// Mark permissions as outdated for successfully updated apps
			if (successfullyUpdatedAppIds.length > 0) {
				try {
					await dbCacheManager.markPermissionsAsOutdatedBatch(
						successfullyUpdatedAppIds,
					);
				} catch (error) {
					console.error(
						"Error marking permissions as outdated after batch update:",
						error,
					);
				}
			}

			// ===== PHASE 3: Complete =====
			setUpdateSummary({
				successCount: successfullyUpdatedAppIds.length + debSuccessCount,
				errorCount,
			});
			setIsUpdatingAll(false);
			if (errorCount === 0) {
				setUpdateAllOutput((prev) => [
					...prev,
					"",
					"✓ Todas las actualizaciones completadas exitosamente",
				]);
			} else {
				setUpdateAllOutput((prev) => [
					...prev,
					"",
					`⚠ Actualizaciones completadas con ${errorCount} error(es)`,
				]);
			}

			// Call completion callback if provided
			if (onComplete) {
				onComplete();
			}
		},
		[onComplete, getUpdateInfo, clearAvailableUpdate, t],
	);

	const clearUpdateAll = useCallback(() => {
		setUpdateAllOutput([]);
		setUpdateAllProgress({
			totalApps: 0,
			currentAppIndex: 0,
			currentAppName: "",
			currentAppProgress: 0,
		});
		setSystemUpdateProgress(0);
		setUpdateSummary(null);
	}, []);

	return {
		updateAll,
		isUpdatingAll,
		isUpdatingDeb,
		updateAllProgress,
		updateAllOutput,
		systemUpdatesCount,
		isUpdatingSystem,
		systemUpdateProgress,
		updateSummary,
		clearUpdateAll,
	};
}
