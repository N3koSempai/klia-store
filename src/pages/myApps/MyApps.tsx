import ArrowBack from "@mui/icons-material/ArrowBack";
import InfoOutlined from "@mui/icons-material/InfoOutlined";
import Refresh from "@mui/icons-material/Refresh";
import SystemUpdateAlt from "@mui/icons-material/SystemUpdateAlt";
import {
	alpha,
	Box,
	Button,
	Chip,
	CircularProgress,
	Container,
	Dialog,
	DialogContent,
	IconButton,
	Stack,
	Tooltip,
	Typography,
	useTheme,
} from "@mui/material";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ReleaseNotesModal } from "../../components/ReleaseNotesModal";
import { Terminal } from "../../components/Terminal";
import { UninstallDialog } from "../../components/UninstallDialog";
import { UpdateAllModal } from "../../components/UpdateAllModal";
import {
	type SelectableUpdate,
	type UpdateSelection,
	UpdateSelectionDialog,
} from "../../components/UpdateSelectionDialog";
import { useAppVerification } from "../../hooks/useAppVerification";
import { useUninstallApp } from "../../hooks/useUninstallApp";
import { useUpdateAll } from "../../hooks/useUpdateAll";
import { useUpdateApp } from "../../hooks/useUpdateApp";
import { refreshInstalledPackages } from "../../services/installedPackages";
import { useAppImageStore } from "../../store/appImageStore";
import { useDebSupportEnabled } from "../../store/debSupportStore";
import { useInstalledAppsStore } from "../../store/installedAppsStore";
import { useWineStore } from "../../store/wineStore";
import { brand, hues, lines, neutral, status } from "../../theme/tokens";
import { debFailureKey, refreshDebSources } from "../../utils/debOperations";
import { type DebUpdateStatus, originHost } from "../../utils/debUpdates";
import { resolveGithubRepoForUpdate } from "../../utils/githubReleaseApps";
import { sortDebApps, sortInstalledApps } from "../../utils/installedApps";
import { checkAvailableUpdates } from "../../utils/updateChecker";
import { AppCardWrapper } from "./components/AppCardWrapper";
import { AppImageSection } from "./components/AppImageSection";
import { InstalledAppCard } from "./components/InstalledAppCard";
import { type AppSource, SourceToggle } from "./components/SourceToggle";
import { WineSection } from "./components/wine/WineSection";
import { useDebApps } from "./hooks/useDebApps";
import { useDebUpdates } from "./hooks/useDebUpdates";

interface MyAppsProps {
	onBack: () => void;
	onDeveloperSelect?: (
		developerId: string,
		developerName: string,
		appId: string,
	) => void;
}

export const MyApps = ({ onBack, onDeveloperSelect }: MyAppsProps) => {
	const { t, i18n } = useTranslation();
	const theme = useTheme();

	// Access store state directly to ensure reactivity
	const installedApps = useInstalledAppsStore(
		(state) => state.installedAppsInfo,
	);
	const updateCount = useInstalledAppsStore((state) => state.updateCount);
	const hasUpdate = useInstalledAppsStore((state) => state.hasUpdate);
	const availableUpdates = useInstalledAppsStore(
		(state) => state.availableUpdates,
	);
	const getUpdateInfo = useInstalledAppsStore((state) => state.getUpdateInfo);
	const getInstallSource = useInstalledAppsStore(
		(state) => state.getInstallSource,
	);
	const setAvailableUpdates = useInstalledAppsStore(
		(state) => state.setAvailableUpdates,
	);
	const isLoadingUpdates = useInstalledAppsStore(
		(state) => state.isLoadingUpdates,
	);

	const [appPendingUninstall, setAppPendingUninstall] = useState<string | null>(
		null,
	);
	const [selectedAppForNotes, setSelectedAppForNotes] = useState<string | null>(
		null,
	);

	// Fuente activa: "flatpak" (comportamiento actual) o "deb" (apps .deb).
	const [selectedSource, setSource] = useState<AppSource>("flatpak");
	const debEnabled = useDebSupportEnabled();
	const source: AppSource =
		!debEnabled && selectedSource === "deb" ? "flatpak" : selectedSource;
	const appImageCount = useAppImageStore((state) => state.apps?.length ?? 0);
	const wineCount = useWineStore((state) => state.apps.length);
	const { debApps, isLoadingDebs, loadDebApps } = useDebApps();
	const {
		statuses: debStatuses,
		pending: detectedPendingDebs,
		isChecking: isCheckingDebs,
		listsUpdatedAt,
	} = useDebUpdates(debApps);
	const pendingDebs = useMemo(
		() => (debEnabled ? detectedPendingDebs : []),
		[debEnabled, detectedPendingDebs],
	);
	// Los .deb son secundarios: se buscan en segundo plano cuando ya terminó
	// Flatpak, o antes si se abre su pestaña.
	const canLoadDebs = debEnabled && (!isLoadingUpdates || source === "deb");
	useEffect(() => {
		if (canLoadDebs) void loadDebApps();
	}, [canLoadDebs, loadDebApps]);

	// Diálogo de selección: "all" o un solo paquete deb (botón de su tarjeta).
	const [selectionScope, setSelectionScope] = useState<
		"all" | { deb: string } | null
	>(null);
	// Lo elegido para la ejecución en curso; null = flujo Flatpak completo.
	const [selection, setSelection] = useState<UpdateSelection | null>(null);
	const updateRunningRef = useRef(false);

	// Refresco de listas APT (apt-get update vía polkit).
	const [refreshOutput, setRefreshOutput] = useState<string[] | null>(null);
	const [isRefreshingSources, setIsRefreshingSources] = useState(false);

	// Fixed card height for consistent rendering
	const CARD_HEIGHT = 340;

	// Update All modal state
	const [updateAllModalOpen, setUpdateAllModalOpen] = useState(false);
	const [showUpdateAllTerminal, setShowUpdateAllTerminal] = useState(false);
	const [isReloadingUpdates, setIsReloadingUpdates] = useState(false);

	// Use custom hooks for operations
	const { updateApp, updatingApp, isUpdating, updateOutput, clearUpdate } =
		useUpdateApp();

	// Verification hook for supply chain security before updates
	const {
		state: verificationState,
		result: verificationResult,
		verify: verifyApp,
		forceContinue: verificationForceContinue,
		reset: verificationReset,
	} = useAppVerification();

	const {
		uninstallApp,
		uninstallingApp,
		isUninstalling,
		uninstallOutput,
		clearUninstall,
	} = useUninstallApp();

	const {
		updateAll,
		isUpdatingAll,
		isUpdatingDeb,
		updateAllProgress,
		updateAllOutput,
		systemUpdatesCount: _systemUpdatesCount,
		isUpdatingSystem,
		systemUpdateProgress,
		updateSummary,
		clearUpdateAll,
	} = useUpdateAll();

	const reloadAvailableUpdates = useCallback(async () => {
		try {
			const updates = await checkAvailableUpdates();
			setAvailableUpdates(updates);
		} catch (error) {
			console.error("Error reloading available updates:", error);
		}
	}, [setAvailableUpdates]);

	const handleCloseModal = useCallback(() => {
		setSelectedAppForNotes(null);
	}, []);

	const handleShowReleaseNotes = useCallback((appId: string) => {
		setSelectedAppForNotes(appId);
	}, []);

	// Track which app the update dialog is for (covers both verification and update phases)
	const [updateDialogAppId, setUpdateDialogAppId] = useState<string | null>(
		null,
	);
	const [showVerificationDetails, setShowVerificationDetails] = useState(false);
	const autoUpdateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	const executeUpdate = useCallback(
		async (appId: string) => {
			const app = installedApps.find((a) => a.appId === appId);
			const success = await updateApp(appId, app?.name);

			if (success) {
				// Reload available updates after successful update
				await reloadAvailableUpdates();
			}
		},
		[updateApp, installedApps, reloadAvailableUpdates],
	);

	// La verificación compara el manifest de Flathub para detectar ataques a su
	// cadena de suministro. Las apps que se actualizan desde GitHub no pasan por
	// Flathub (ni tienen manifest allí), así que no aplica y se omite.
	const isGithubUpdate = useCallback(
		(appId: string) =>
			resolveGithubRepoForUpdate(
				appId,
				getInstallSource(appId),
				getUpdateInfo(appId),
			) !== undefined,
		[getInstallSource, getUpdateInfo],
	);

	const handleUpdate = useCallback(
		(appId: string) => {
			setUpdateDialogAppId(appId);
			verificationReset();
			clearUpdate();
			if (isGithubUpdate(appId)) {
				void executeUpdate(appId);
				return;
			}
			verifyApp(appId);
		},
		[verifyApp, verificationReset, clearUpdate, isGithubUpdate, executeUpdate],
	);

	// Auto-trigger update when verification succeeds
	useEffect(() => {
		if (verificationState === "success" && updateDialogAppId) {
			// Clear any existing timer to prevent stale timeouts
			if (autoUpdateTimerRef.current) {
				clearTimeout(autoUpdateTimerRef.current);
			}
			// Small delay before starting update so user can see the success state
			autoUpdateTimerRef.current = setTimeout(() => {
				// Only execute if dialog is still open for this app (user didn't close)
				if (updateDialogAppId) {
					executeUpdate(updateDialogAppId);
				}
				autoUpdateTimerRef.current = null;
			}, 1500);
		}
		return () => {
			if (autoUpdateTimerRef.current) {
				clearTimeout(autoUpdateTimerRef.current);
				autoUpdateTimerRef.current = null;
			}
		};
	}, [verificationState, updateDialogAppId, executeUpdate]);

	const handleShowVerificationDetails = useCallback(() => {
		if (verificationResult) {
			setShowVerificationDetails(true);
		}
	}, [verificationResult]);

	const handleCloseUpdateDialog = useCallback(() => {
		// Clear pending auto-update timer
		if (autoUpdateTimerRef.current) {
			clearTimeout(autoUpdateTimerRef.current);
			autoUpdateTimerRef.current = null;
		}
		setUpdateDialogAppId(null);
		setShowVerificationDetails(false);
		verificationReset();
		clearUpdate();
	}, [clearUpdate, verificationReset]);

	// El botón solo abre el diálogo; la desinstalación real corre al confirmar
	// y el usuario elige si se borran también los datos de la app.
	const handleUninstall = useCallback((appId: string) => {
		setAppPendingUninstall(appId);
	}, []);

	const handleConfirmUninstall = useCallback(
		async (deleteData: boolean) => {
			const appId = appPendingUninstall;
			setAppPendingUninstall(null);
			if (!appId) return;
			const app = installedApps.find((a) => a.appId === appId);
			await uninstallApp(appId, app?.name, "flatpak", deleteData);
		},
		[uninstallApp, installedApps, appPendingUninstall],
	);

	// Modo deb: el "appId" es el nombre del paquete dpkg y la desinstalación
	// pasa por apt en el host (pkexec/polkit), no por flatpak.
	const handleUninstallDeb = useCallback(
		async (packageName: string) => {
			const app = debApps?.find((a) => a.appId === packageName);
			await uninstallApp(packageName, app?.name, "deb");
		},
		[uninstallApp, debApps],
	);

	const handleCloseUninstallDialog = useCallback(async () => {
		clearUninstall();
		// Reload installed apps list after uninstall
		await refreshInstalledPackages();
		// Si se desinstaló una app deb, refrescar esa lista también.
		if (source === "deb") {
			void loadDebApps(true);
		}
	}, [clearUninstall, source, loadDebApps]);

	const handleUpdateAll = useCallback(() => {
		// Con .deb pendientes primero se elige; sin ellos, el flujo de siempre.
		if (pendingDebs.length > 0) {
			setSelectionScope("all");
			return;
		}
		setSelection(null);
		setUpdateAllModalOpen(true);
	}, [pendingDebs]);

	const handleConfirmSelection = useCallback((chosen: UpdateSelection) => {
		setSelectionScope(null);
		setSelection(chosen);
		setUpdateAllModalOpen(true);
	}, []);

	const handleUpdateDeb = useCallback((packageName: string) => {
		setSelectionScope({ deb: packageName });
	}, []);

	const handleRefreshSources = useCallback(async () => {
		setIsRefreshingSources(true);
		setRefreshOutput([]);
		const result = await refreshDebSources((line) =>
			setRefreshOutput((prev) => [...(prev ?? []), line]),
		);
		setRefreshOutput((prev) => [
			...(prev ?? []),
			"",
			result.exitCode === 0
				? `✓ ${t("myApps.listUpdated")}`
				: `✗ ${t(debFailureKey(result), { code: result.exitCode })}`,
		]);
		setIsRefreshingSources(false);
		void loadDebApps(true);
	}, [loadDebApps, t]);

	const isSelected = useCallback(
		(appId: string) => selection?.flatpakIds.has(appId) ?? true,
		[selection],
	);
	const includeSystem = selection?.includeSystem ?? true;

	const executeUpdateAll = useCallback(
		async (appsToInclude: Array<{ appId: string; appName: string }>) => {
			if (updateRunningRef.current) return;
			// Las apps de GitHub no se verifican (ver isGithubUpdate), así que no
			// llegan en appsToInclude; se actualizan si siguen seleccionadas.
			const appsToUpdate = installedApps.filter(
				(app) =>
					appsToInclude.some((a) => a.appId === app.appId) ||
					(isSelected(app.appId) &&
						hasUpdate(app.appId) &&
						isGithubUpdate(app.appId)),
			);
			// Las apps excluidas no cuentan como actualizaciones del sistema.
			const systemCount = includeSystem
				? Math.max(
						0,
						updateCount -
							installedApps.filter((app) => hasUpdate(app.appId)).length,
					)
				: 0;

			updateRunningRef.current = true;
			try {
				await updateAll(appsToUpdate, systemCount, selection?.deb);
				await reloadAvailableUpdates();
			} finally {
				updateRunningRef.current = false;
			}
		},
		[
			installedApps,
			updateCount,
			updateAll,
			reloadAvailableUpdates,
			hasUpdate,
			isGithubUpdate,
			isSelected,
			includeSystem,
			selection,
		],
	);

	const handleCloseUpdateAllModal = useCallback(async () => {
		setUpdateAllModalOpen(false);
		setShowUpdateAllTerminal(false);
		clearUpdateAll();
		if (selection?.deb) void loadDebApps(true);
		setSelection(null);
		// Reload updates to refresh the button state
		setIsReloadingUpdates(true);
		await reloadAvailableUpdates();
		setIsReloadingUpdates(false);
	}, [clearUpdateAll, reloadAvailableUpdates, selection, loadDebApps]);

	const handleToggleUpdateAllTerminal = useCallback(() => {
		setShowUpdateAllTerminal((prev) => !prev);
	}, []);

	// Get selected app info for modal - memoized
	const selectedApp = useMemo(
		() => installedApps.find((app) => app.appId === selectedAppForNotes),
		[installedApps, selectedAppForNotes],
	);
	const updateInfo = useMemo(
		() =>
			selectedAppForNotes ? getUpdateInfo(selectedAppForNotes) : undefined,
		[selectedAppForNotes, getUpdateInfo],
	);

	// Sort apps: those with updates first, then alphabetically
	const sortedApps = useMemo(
		() => sortInstalledApps(installedApps, availableUpdates, isLoadingUpdates),
		[installedApps, availableUpdates, isLoadingUpdates],
	);

	// Apps .deb: primero las que tienen actualización, luego alfabético.
	const sortedDebApps = useMemo(
		() =>
			sortInstalledApps(
				sortDebApps(debApps ?? []),
				Object.fromEntries(pendingDebs.map((d) => [d.package, d])),
				false,
			),
		[debApps, pendingDebs],
	);

	// Updates that aren't for a user-installed app (runtimes, extensions...).
	const systemUpdates = useMemo(
		() =>
			updateCount -
			installedApps.reduce(
				(n, app) => n + (app.appId in availableUpdates ? 1 : 0),
				0,
			),
		[updateCount, installedApps, availableUpdates],
	);

	// Todo lo actualizable, de ambas fuentes.
	const flatpakCount = updateCount;
	const debCount = pendingDebs.length;
	const totalUpdateCount = flatpakCount + debCount;
	// Deb no cuenta aquí: nunca bloquea "Actualizar todo". Sus actualizaciones
	// se suman cuando llegan.
	const isCheckingFlatpak = isReloadingUpdates || isLoadingUpdates;
	const showUpdateAll = totalUpdateCount > 0 || isLoadingUpdates;

	const toSelectableDeb = (status: DebUpdateStatus): SelectableUpdate => ({
		id: status.package,
		name:
			debApps?.find((a) => a.appId === status.package)?.name ?? status.package,
		from: status.installed_version,
		to: status.candidate_version,
		detail: status.origin ? originHost(status.origin) : undefined,
	});

	const displayedCount =
		source === "deb"
			? (debApps?.length ?? 0)
			: source === "appimage"
				? appImageCount
				: source === "wine"
					? wineCount
					: installedApps.length;

	return (
		<Box
			sx={{
				minHeight: "100vh",
				bgcolor: "background.default",
				pt: 4,
				pb: 8,
			}}
		>
			<Container maxWidth="xl">
				{/* --- HEADER SECTION --- */}
				<Box
					sx={{
						display: "flex",
						flexDirection: { xs: "column", md: "row" },
						alignItems: { xs: "flex-start", md: "flex-start" },
						justifyContent: "space-between",
						mb: 5,
						gap: 3,
					}}
				>
					{/* IZQUIERDA: Navegación y Título */}
					<Stack direction="row" alignItems="center" spacing={2}>
						<IconButton
							onClick={onBack}
							sx={{
								border: `1px solid ${theme.palette.divider}`,
								borderRadius: 3,
								color: "text.primary",
								"&:hover": {
									bgcolor: alpha(theme.palette.primary.main, 0.1),
								},
							}}
						>
							<ArrowBack />
						</IconButton>

						<Box>
							<Stack direction="row" alignItems="center" spacing={2}>
								<Typography
									variant="h4"
									component="h1"
									sx={{ fontWeight: 700, letterSpacing: "-0.02em" }}
								>
									{t("myApps.title")}
								</Typography>

								{/* Contador de Apps estilo Chip */}
								<Chip
									label={
										displayedCount === 1
											? t("myApps.appInstalled", {
													count: displayedCount,
												})
											: t("myApps.appsInstalled", {
													count: displayedCount,
												})
									}
									size="small"
									sx={{
										fontWeight: 600,
										bgcolor: alpha(theme.palette.text.secondary, 0.1),
										color: "text.secondary",
									}}
								/>
							</Stack>

							{/* Subtítulo */}
							<Typography
								variant="body2"
								color="text.secondary"
								sx={{ mt: 0.5 }}
							>
								{t("myApps.subtitle")}
							</Typography>

							{/* Selector de fuente: Flatpak (actual) / Deb */}
							<SourceToggle
								value={source}
								onChange={setSource}
								sources={
									debEnabled
										? ["flatpak", "deb", "appimage", "wine"]
										: ["flatpak", "appimage", "wine"]
								}
								updates={{ flatpak: flatpakCount, deb: debCount }}
							/>
						</Box>
					</Stack>

					{/* DERECHA: Botón de Actualizar y Texto de Sistema */}
					{(showUpdateAll || source === "deb") && (
						<Stack
							alignItems={{ xs: "flex-start", md: "flex-end" }}
							spacing={1}
						>
							{showUpdateAll && (
								<Button
									variant="contained"
									onClick={handleUpdateAll}
									startIcon={
										isCheckingFlatpak ? (
											<CircularProgress size={20} color="inherit" />
										) : (
											<SystemUpdateAlt />
										)
									}
									disabled={
										isUpdatingAll || isRefreshingSources || isCheckingFlatpak
									}
									size="large"
									sx={{
										px: 3,
										py: 1,
										borderRadius: 2,
										textTransform: "none",
										fontSize: "1rem",
										fontWeight: 600,
										boxShadow: `0 4px 14px ${alpha(theme.palette.primary.main, 0.4)}`,
										background: `linear-gradient(45deg, ${theme.palette.primary.main}, ${theme.palette.info.main})`,
									}}
								>
									{isCheckingFlatpak
										? t("myApps.checkingUpdates")
										: debCount > 0
											? // La elipsis avisa de que falta un paso: elegir.
												`${t("debUpdates.updateAll", { count: totalUpdateCount })}…`
											: totalUpdateCount === 1
												? t("myApps.updateAllCount", {
														count: totalUpdateCount,
													})
												: t("myApps.updateAllCount_plural", {
														count: totalUpdateCount,
													})}
								</Button>
							)}

							{/* El texto explicativo debajo del botón */}
							{showUpdateAll && (debCount > 0 || systemUpdates > 0) && (
								<Stack direction="row" alignItems="center" spacing={0.5}>
									<InfoOutlined
										sx={{ fontSize: 14, color: "text.secondary" }}
									/>
									<Typography
										variant="caption"
										sx={{ color: "text.secondary", fontWeight: 500 }}
									>
										{[
											debCount > 0 &&
												`Flatpak ${flatpakCount} · Deb ${debCount}`,
											systemUpdates > 0 &&
												t("myApps.systemUpdates", { count: systemUpdates }),
										]
											.filter(Boolean)
											.join(" · ")}
									</Typography>
								</Stack>
							)}

							{source === "deb" && (
								<>
									<Tooltip title={t("debUpdates.refreshHelp")}>
										<span>
											<Button
												variant="outlined"
												color="neutral"
												startIcon={<Refresh />}
												onClick={handleRefreshSources}
												disabled={
													isUpdatingAll || isRefreshingSources || isCheckingDebs
												}
											>
												{t("debUpdates.refresh")}
											</Button>
										</span>
									</Tooltip>
									{listsUpdatedAt !== null && (
										<Typography variant="caption" color="text.secondary">
											{t("debUpdates.listsUpdatedAt", {
												date: new Date(listsUpdatedAt * 1000).toLocaleString(
													i18n.language,
												),
											})}
										</Typography>
									)}
								</>
							)}
						</Stack>
					)}
				</Box>

				{/* Apps grid - simple CSS grid for better performance */}
				{source === "appimage" ? (
					<AppImageSection />
				) : source === "wine" ? (
					<WineSection />
				) : source === "deb" ? (
					isLoadingDebs ? (
						<Box sx={{ textAlign: "center", py: 8 }}>
							<CircularProgress />
						</Box>
					) : (debApps?.length ?? 0) > 0 ? (
						<Box
							sx={{
								display: "grid",
								gridTemplateColumns: {
									xs: "1fr",
									sm: "repeat(2, 1fr)",
									md: "repeat(3, 1fr)",
									lg: "repeat(4, 1fr)",
									xl: "repeat(5, 1fr)",
								},
								gap: 2,
								width: "100%",
								boxSizing: "border-box",
							}}
						>
							{sortedDebApps.map((app) => (
								<InstalledAppCard
									key={app.instanceId}
									app={app}
									hasUpdate={debStatuses[app.appId]?.state === "update"}
									isUpdating={isUpdatingAll}
									debStatus={debStatuses[app.appId]}
									isUninstalling={
										isUninstalling && uninstallingApp === app.appId
									}
									cardHeight={CARD_HEIGHT}
									onUpdate={() => handleUpdateDeb(app.appId)}
									onUninstall={() => handleUninstallDeb(app.appId)}
									onShowReleaseNotes={() => {}}
									mode="deb"
								/>
							))}
						</Box>
					) : (
						<Box sx={{ textAlign: "center", py: 8 }}>
							<Typography variant="h6" color="text.secondary">
								{t("myApps.noAppsInstalledMessage")}
							</Typography>
						</Box>
					)
				) : installedApps.length > 0 ? (
					<Box
						sx={{
							display: "grid",
							gridTemplateColumns: {
								xs: "1fr",
								sm: "repeat(2, 1fr)",
								md: "repeat(3, 1fr)",
								lg: "repeat(4, 1fr)",
								xl: "repeat(5, 1fr)",
							},
							gap: 2,
							width: "100%",
							boxSizing: "border-box",
						}}
					>
						{sortedApps.map((app) => (
							<AppCardWrapper
								key={app.instanceId}
								app={app}
								hasUpdate={hasUpdate(app.appId)}
								isUpdating={
									(isUpdating && updatingApp === app.appId) ||
									verificationState !== "idle"
								}
								isUninstalling={isUninstalling && uninstallingApp === app.appId}
								cardHeight={CARD_HEIGHT}
								onUpdate={handleUpdate}
								onUninstall={handleUninstall}
								onShowReleaseNotes={handleShowReleaseNotes}
								onDeveloperClick={onDeveloperSelect}
							/>
						))}
					</Box>
				) : (
					<Box
						sx={{
							textAlign: "center",
							py: 8,
						}}
					>
						<Typography variant="h6" color="text.secondary">
							{t("myApps.noAppsInstalledMessage")}
						</Typography>
						<Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
							{t("myApps.installAppsMessage")}
						</Typography>
					</Box>
				)}

				<UninstallDialog
					open={appPendingUninstall !== null}
					appId={appPendingUninstall ?? ""}
					appName={
						installedApps.find((a) => a.appId === appPendingUninstall)?.name ??
						appPendingUninstall ??
						""
					}
					onCancel={() => setAppPendingUninstall(null)}
					onConfirm={handleConfirmUninstall}
				/>

				{/* Release Notes Modal */}
				{selectedApp && updateInfo && (
					<ReleaseNotesModal
						appId={selectedApp.appId}
						appName={selectedApp.name}
						currentVersion={selectedApp.version}
						newVersion={updateInfo.newVersion}
						changelog={updateInfo.changelog}
						open={selectedAppForNotes !== null}
						onClose={handleCloseModal}
					/>
				)}

				{/* Update Dialog - Verification + Terminal */}
				<Dialog
					open={updateDialogAppId !== null || updatingApp !== null}
					onClose={
						!isUpdating && verificationState === "idle"
							? handleCloseUpdateDialog
							: undefined
					}
					maxWidth={updatingApp !== null ? "md" : "sm"}
					fullWidth
					PaperProps={{
						sx: {
							minWidth: updatingApp !== null ? 600 : 450,
						},
					}}
				>
					<DialogContent>
						{/* Verification View (only shown when not yet updating) */}
						{verificationState !== "idle" && updatingApp === null && (
							<>
								{/* Verifying */}
								{verificationState === "verifying" && (
									<Box
										sx={{
											display: "flex",
											flexDirection: "column",
											alignItems: "center",
											justifyContent: "center",
											gap: 3,
											p: 4,
											minHeight: 300,
											bgcolor: lines.subtle,
											borderRadius: 2,
											border: "1px solid rgba(88, 166, 255, 0.3)",
										}}
									>
										<CircularProgress size={48} sx={{ color: status.info }} />
										<Typography
											variant="h6"
											textAlign="center"
											sx={{ color: neutral[800], fontWeight: 500 }}
										>
											{t("appDetails.verifyingSecurity")}
										</Typography>
										<Typography
											variant="body2"
											textAlign="center"
											sx={{ color: neutral[600] }}
										>
											{t("appDetails.securityCheckingSignatures")}
										</Typography>
									</Box>
								)}

								{/* Success */}
								{verificationState === "success" && (
									<Box
										sx={{
											display: "flex",
											flexDirection: "column",
											alignItems: "center",
											justifyContent: "center",
											gap: 3,
											p: 4,
											minHeight: 300,
											bgcolor: lines.subtle,
											borderRadius: 2,
											border: "1px solid rgba(39, 201, 63, 0.3)",
										}}
									>
										<Box
											sx={{
												width: 80,
												height: 80,
												borderRadius: "50%",
												bgcolor: "rgba(39, 201, 63, 0.1)",
												display: "flex",
												alignItems: "center",
												justifyContent: "center",
												border: `2px solid ${hues.green}`,
											}}
										>
											<Typography sx={{ color: hues.green, fontSize: "2rem" }}>
												✓
											</Typography>
										</Box>
										<Typography
											variant="h6"
											textAlign="center"
											sx={{ color: hues.green, fontWeight: 500 }}
										>
											{t("appDetails.securityVerificationSuccess")}
										</Typography>
										<Typography
											variant="body2"
											textAlign="center"
											sx={{ color: neutral[600], maxWidth: 500, px: 2 }}
										>
											{t("appDetails.securityHashVerifiedExplanation")}
										</Typography>
										<Typography
											variant="body1"
											textAlign="center"
											sx={{ color: neutral[800] }}
										>
											{t("myApps.updateStartingShortly")}
										</Typography>
									</Box>
								)}

								{/* Failed / Unsupported */}
								{(verificationState === "failed" ||
									verificationState === "unsupported") &&
									!showVerificationDetails && (
										<Box
											sx={{
												display: "flex",
												flexDirection: "column",
												alignItems: "center",
												justifyContent: "center",
												gap: 3,
												p: 4,
												minHeight: 300,
												bgcolor: lines.subtle,
												borderRadius: 2,
												border: `1px solid ${
													verificationResult?.isHashMismatch
														? "rgba(255, 107, 107, 0.5)"
														: "rgba(246, 211, 45, 0.5)"
												}`,
											}}
										>
											<Box
												sx={{
													width: 80,
													height: 80,
													borderRadius: "50%",
													bgcolor: verificationResult?.isHashMismatch
														? "rgba(255, 107, 107, 0.1)"
														: "rgba(246, 211, 45, 0.1)",
													display: "flex",
													alignItems: "center",
													justifyContent: "center",
													border: `2px solid ${
														verificationResult?.isHashMismatch
															? brand.danger
															: brand.secondary
													}`,
												}}
											>
												<Typography
													sx={{
														color: verificationResult?.isHashMismatch
															? brand.danger
															: brand.secondary,
														fontSize: "2rem",
													}}
												>
													{verificationResult?.isHashMismatch ? "✗" : "⚠"}
												</Typography>
											</Box>

											<Typography
												variant="h6"
												textAlign="center"
												sx={{
													color: verificationResult?.isHashMismatch
														? brand.danger
														: brand.secondary,
													fontWeight: 500,
												}}
											>
												{verificationState === "unsupported"
													? t("appDetails.securityUnsupportedPlatform")
													: verificationResult?.isHashMismatch
														? t("appDetails.securityVerificationFailed")
														: t("appDetails.securityVerificationFailed")}
											</Typography>

											<Typography
												variant="body2"
												textAlign="center"
												sx={{
													color: neutral[600],
													maxWidth: 500,
													px: 2,
												}}
											>
												{t("appDetails.securityHashVerificationExplanation")}
											</Typography>

											<Typography
												variant="body1"
												textAlign="center"
												sx={{
													color: neutral[800],
													maxWidth: 600,
												}}
											>
												{verificationState === "unsupported"
													? t("appDetails.securityUnsupportedPlatformMessage")
													: verificationResult?.isHashMismatch
														? t("appDetails.securityHashMismatch")
														: t("appDetails.securitySourceUnavailable")}
											</Typography>

											{/* Action Buttons */}
											<Box sx={{ display: "flex", gap: 2, mt: 2 }}>
												<Button
													variant="outlined"
													color="neutral"
													onClick={handleShowVerificationDetails}
												>
													{t("myApps.verificationMoreDetails")}
												</Button>
												<Button
													variant="contained"
													color={
														verificationResult?.isHashMismatch
															? "error"
															: "secondary"
													}
													onClick={() => {
														verificationForceContinue();
														if (updateDialogAppId) {
															executeUpdate(updateDialogAppId);
														}
													}}
													disabled={
														verificationResult?.isHashMismatch &&
														verificationState === "failed"
													}
												>
													{verificationResult?.isHashMismatch
														? t("appDetails.securityContinueAnywayRisk")
														: t("appDetails.securityContinueAnyway")}
												</Button>
											</Box>

											<Button color="neutral" onClick={handleCloseUpdateDialog}>
												{t("appDetails.securityCancelInstallation")}
											</Button>
										</Box>
									)}

								{/* Verification Details (terminal-like view) */}
								{(verificationState === "failed" ||
									verificationState === "unsupported") &&
									showVerificationDetails && (
										<Box
											sx={{
												display: "flex",
												flexDirection: "column",
												alignItems: "center",
												justifyContent: "center",
												gap: 3,
												p: 4,
												minHeight: 300,
												bgcolor: "rgba(0, 0, 0, 0.2)",
												borderRadius: 2,
												border: `1px solid ${
													verificationResult?.isHashMismatch
														? "rgba(255, 107, 107, 0.5)"
														: "rgba(246, 211, 45, 0.5)"
												}`,
											}}
										>
											<Typography
												variant="h6"
												textAlign="center"
												sx={{ color: neutral[800], fontWeight: 500 }}
											>
												{t("appDetails.securityVerificationDetails")}
											</Typography>

											<Box
												sx={{
													width: "100%",
													maxWidth: 600,
													maxHeight: 250,
													overflow: "auto",
													bgcolor: "rgba(0,0,0,0.3)",
													borderRadius: 1,
													p: 2,
													fontFamily:
														"'Fira Code', 'JetBrains Mono', monospace",
													fontSize: "0.85rem",
													color: neutral[600],
													whiteSpace: "pre-wrap",
													wordBreak: "break-word",
												}}
											>
												{verificationResult && (
													<>
														<div
															style={{
																marginBottom: 8,
																color: verificationResult.isHashMismatch
																	? brand.danger
																	: brand.secondary,
																fontWeight: 600,
															}}
														>
															{t(
																"appDetails.securityVerificationOverallStatus",
															)}
															:{" "}
															{verificationResult.verified
																? "✓"
																: verificationResult.isHashMismatch
																	? "✗"
																	: "⚠"}{" "}
															{verificationResult.verified
																? t("appDetails.securityVerificationVerified")
																: verificationResult.isHashMismatch
																	? t("appDetails.securityVerificationFailed")
																	: t("appDetails.securitySourceUnavailable")}
														</div>
														<div style={{ marginBottom: 8 }}>
															{t(
																"appDetails.securityVerificationSourcesChecked",
															)}
															:
														</div>
														{verificationResult.sources.map((s) => {
															const isHashMismatch =
																s.error
																	?.toLowerCase()
																	.includes("hash mismatch") ||
																s.error?.toLowerCase().includes("mismatch");
															return (
																<div
																	key={s.url}
																	style={{
																		marginBottom: 4,
																		paddingLeft: 8,
																	}}
																>
																	[
																	{s.verified
																		? "✓"
																		: isHashMismatch
																			? "✗"
																			: "⚠"}
																	] {s.url}
																	<br />
																	<span style={{ color: neutral[500] }}>
																		{t(
																			"appDetails.securityVerificationCommitInManifest",
																		)}
																		: {s.commit || "N/A"}
																	</span>
																	{s.remote_commit && (
																		<>
																			<br />
																			<span style={{ color: neutral[500] }}>
																				{t(
																					"appDetails.securityVerificationRemoteCommit",
																				)}
																				: {s.remote_commit}
																			</span>
																		</>
																	)}
																	{s.error && (
																		<>
																			<br />
																			<span
																				style={{
																					color: isHashMismatch
																						? brand.danger
																						: brand.secondary,
																				}}
																			>
																				{t(
																					"appDetails.securityVerificationError",
																				)}
																				: {s.error}
																			</span>
																		</>
																	)}
																</div>
															);
														})}
														{verificationResult.error && (
															<div
																style={{
																	marginTop: 8,
																	color: verificationResult.isHashMismatch
																		? brand.danger
																		: brand.secondary,
																}}
															>
																{t("appDetails.securityVerificationError")}:{" "}
																{verificationResult.error}
															</div>
														)}
													</>
												)}
											</Box>

											<Box sx={{ display: "flex", gap: 2 }}>
												<Button
													variant="soft"
													color="neutral"
													onClick={() => {
														setShowVerificationDetails(false);
													}}
												>
													{t("myApps.hideDetails")}
												</Button>
											</Box>
										</Box>
									)}
							</>
						)}

						{/* Terminal View (shown after verification or when update is running) */}
						{updatingApp !== null && (
							<>
								<Typography variant="h6" gutterBottom>
									{t("myApps.updating", { appId: updatingApp })}
								</Typography>
								<Terminal output={updateOutput} isRunning={isUpdating} />
								{!isUpdating && (
									<Box
										sx={{
											display: "flex",
											justifyContent: "flex-end",
											mt: 2,
										}}
									>
										<Button
											variant="contained"
											onClick={handleCloseUpdateDialog}
										>
											{t("myApps.closeButton")}
										</Button>
									</Box>
								)}
							</>
						)}
					</DialogContent>
				</Dialog>

				{/* Uninstall Dialog */}
				<Dialog
					open={uninstallingApp !== null}
					onClose={!isUninstalling ? handleCloseUninstallDialog : undefined}
					maxWidth="md"
					fullWidth
				>
					<DialogContent>
						<Typography variant="h6" gutterBottom>
							{t("myApps.uninstalling", { appId: uninstallingApp })}
						</Typography>
						<Terminal output={uninstallOutput} isRunning={isUninstalling} />
						{!isUninstalling && (
							<Box sx={{ display: "flex", justifyContent: "flex-end", mt: 2 }}>
								<Button
									variant="contained"
									onClick={handleCloseUninstallDialog}
								>
									{t("myApps.closeButton")}
								</Button>
							</Box>
						)}
					</DialogContent>
				</Dialog>

				{selectionScope !== null && (
					<UpdateSelectionDialog
						flatpakApps={
							selectionScope === "all"
								? installedApps
										.filter((app) => hasUpdate(app.appId))
										.map((app) => ({
											id: app.appId,
											name: app.name,
											from: app.version,
											to: getUpdateInfo(app.appId)?.newVersion || undefined,
										}))
								: []
						}
						systemCount={
							selectionScope === "all" ? Math.max(0, systemUpdates) : 0
						}
						debUpdates={pendingDebs
							.filter(
								(d) =>
									selectionScope === "all" || d.package === selectionScope.deb,
							)
							.map(toSelectableDeb)}
						onCancel={() => setSelectionScope(null)}
						onConfirm={handleConfirmSelection}
					/>
				)}

				{/* Salida de apt-get update */}
				<Dialog
					open={refreshOutput !== null}
					onClose={
						!isRefreshingSources ? () => setRefreshOutput(null) : undefined
					}
					maxWidth="md"
					fullWidth
				>
					<DialogContent>
						<Typography variant="h6" gutterBottom>
							{t("debUpdates.refresh")}
						</Typography>
						<Terminal
							output={refreshOutput ?? []}
							title={t("terminal.title")}
							isRunning={isRefreshingSources}
						/>
						{!isRefreshingSources && (
							<Box sx={{ display: "flex", justifyContent: "flex-end", mt: 2 }}>
								<Button
									variant="contained"
									onClick={() => setRefreshOutput(null)}
								>
									{t("myApps.closeButton")}
								</Button>
							</Box>
						)}
					</DialogContent>
				</Dialog>

				{/* Update All Modal */}
				<UpdateAllModal
					open={updateAllModalOpen}
					appsToVerify={installedApps
						.filter(
							(app) =>
								isSelected(app.appId) &&
								hasUpdate(app.appId) &&
								!isGithubUpdate(app.appId),
						)
						.map((app) => ({ appId: app.appId, appName: app.name }))}
					onClose={handleCloseUpdateAllModal}
					onProceedWithUpdate={executeUpdateAll}
					systemUpdatesCount={includeSystem ? Math.max(0, systemUpdates) : 0}
					hasOtherWork={
						!!selection?.deb ||
						(includeSystem && systemUpdates > 0) ||
						installedApps.some(
							(app) =>
								isSelected(app.appId) &&
								hasUpdate(app.appId) &&
								isGithubUpdate(app.appId),
						)
					}
					// Update phase props
					isUpdating={isUpdatingAll}
					hasDebStep={!!selection?.deb}
					isUpdatingDeb={isUpdatingDeb}
					updateOutput={updateAllOutput}
					showTerminal={showUpdateAllTerminal}
					onToggleTerminal={handleToggleUpdateAllTerminal}
					totalApps={updateAllProgress.totalApps}
					currentAppIndex={updateAllProgress.currentAppIndex}
					currentAppName={updateAllProgress.currentAppName}
					currentAppProgress={updateAllProgress.currentAppProgress}
					isUpdatingSystem={isUpdatingSystem}
					systemUpdateProgress={systemUpdateProgress}
					updateSuccessCount={updateSummary?.successCount ?? 0}
					updateErrorCount={updateSummary?.errorCount ?? 0}
				/>
			</Container>
		</Box>
	);
};
