import AddCircleOutline from "@mui/icons-material/AddCircleOutline";
import DeleteOutline from "@mui/icons-material/DeleteOutline";
import FolderOpen from "@mui/icons-material/FolderOpen";
import FolderOutlined from "@mui/icons-material/FolderOutlined";
import GppBad from "@mui/icons-material/GppBad";
import GppMaybe from "@mui/icons-material/GppMaybe";
import PlayArrow from "@mui/icons-material/PlayArrow";
import Refresh from "@mui/icons-material/Refresh";
import SearchOff from "@mui/icons-material/SearchOff";
import VerifiedUser from "@mui/icons-material/VerifiedUser";
import VerifiedUserOutlined from "@mui/icons-material/VerifiedUserOutlined";
import VisibilityOff from "@mui/icons-material/VisibilityOff";
import {
	Alert,
	Avatar,
	Box,
	Button,
	Card,
	CardContent,
	Chip,
	CircularProgress,
	IconButton,
	LinearProgress,
	Skeleton,
	Stack,
	Tooltip,
	Typography,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { memo, useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	type AppImageEntry,
	type AppImageMeta,
	useAppImageStore,
} from "../../../store/appImageStore";
import { lines, neutral, status } from "../../../theme/tokens";
import {
	type AppImageVerifyReason,
	isManual,
	isTransientFailure,
	type StoredVerification,
	shouldStopBatch,
	validVerification,
} from "../../../utils/appImageVerification";
import { formatBytes } from "../../../utils/formatBytes";
import { AppImageTrustPopover, type Trust } from "./AppImageTrustPopover";
import {
	AppImageUninstallDialog,
	type UninstallOutcome,
} from "./AppImageUninstallDialog";
import { AppImageVerifyDialog } from "./AppImageVerifyDialog";

// Misma altura que las tarjetas de Flatpak y Deb, para que las tres pestañas
// compartan retícula.
const CARD_HEIGHT = 340;

const GRID_COLUMNS = {
	xs: "1fr",
	sm: "repeat(2, 1fr)",
	md: "repeat(3, 1fr)",
	lg: "repeat(4, 1fr)",
	xl: "repeat(5, 1fr)",
};

// Categorías de freedesktop que sirven de etiqueta; el resto (GTK, Qt…) son
// detalles técnicos que no le dicen nada al usuario.
const MAIN_CATEGORIES = [
	"AudioVideo",
	"Audio",
	"Video",
	"Development",
	"Education",
	"Game",
	"Graphics",
	"Network",
	"Office",
	"Science",
	"System",
	"Utility",
];

const mainCategory = (categories: string[]): string | undefined =>
	MAIN_CATEGORIES.find((c) => categories.includes(c));

// Dentro del Flatpak el portal devuelve rutas como /run/user/1000/doc/ab12/Nombre:
// no dicen nada al usuario, así que solo se enseña el nombre de la carpeta.
const PORTAL_PATH = /^\/run\/user\/\d+\/doc\//;

const folderName = (path: string): string => {
	const parts = path.split("/").filter(Boolean);
	return parts[parts.length - 1] ?? path;
};

// Deshace el doble encoding que a veces traen las URLs de assets (mismo ajuste
// que la caché de imágenes de Flatpak).
const assetUrl = (path: string): string => {
	const url = convertFileSrc(path);
	if (!url.includes("%2F")) return url;
	const parsed = new URL(url);
	return `${parsed.protocol}//${parsed.host}${decodeURIComponent(parsed.pathname)}`;
};

const pickFolder = async (): Promise<string | null> => {
	const selected = await open({ directory: true, multiple: false });
	return typeof selected === "string" ? selected : null;
};

interface CardProps {
	app: AppImageEntry;
	// Ausente mientras se leen los datos de dentro del archivo.
	meta?: AppImageMeta;
	// "verifying" mientras se comprueba; "unchecked" si aún no se ha verificado.
	trust: Trust;
	// Resultado vigente para el desplegable del badge; null si aún no hay.
	verification: StoredVerification | null;
	onVerify: (app: AppImageEntry) => void;
	onLaunch: (path: string) => void;
	launching: boolean;
	// Ya está en el menú del escritorio.
	installed: boolean;
	installing: boolean;
	onInstall: (path: string) => void;
	onUninstall: (app: AppImageEntry) => void;
}

const TRUST_CHIP = {
	verified: { color: status.success, Icon: VerifiedUser },
	unverifiable: { color: status.warning, Icon: GppMaybe },
	mismatch: { color: status.danger, Icon: GppBad },
	unchecked: { color: undefined, Icon: GppMaybe },
	verifying: { color: status.info, Icon: GppMaybe },
} as const;

const TrustChip = ({
	trust,
	manual,
	onClick,
}: {
	trust: Trust;
	// El resultado se basa en una fuente que puso el usuario.
	manual: boolean;
	onClick: (event: React.MouseEvent<HTMLElement>) => void;
}) => {
	const { t } = useTranslation();
	const { color, Icon } = TRUST_CHIP[trust];
	if (trust === "verifying") {
		return (
			<Chip
				size="small"
				icon={<CircularProgress size={12} sx={{ color: status.info }} />}
				label={t("appImages.verification.status.verifying")}
				variant="outlined"
				onClick={onClick}
				sx={{ color: status.info, borderColor: alpha(status.info, 0.4) }}
			/>
		);
	}
	return (
		<Chip
			size="small"
			icon={<Icon sx={{ fontSize: 16 }} />}
			label={t(
				`appImages.verification.status.${trust === "verified" && manual ? "verifiedManual" : trust}`,
			)}
			variant="outlined"
			onClick={onClick}
			sx={
				color
					? {
							color,
							borderColor: alpha(color, 0.4),
							backgroundColor: alpha(color, 0.08),
							"& .MuiChip-icon": { color },
						}
					: { color: "text.secondary", borderColor: lines.default }
			}
		/>
	);
};

const AppImageCardComponent = ({
	app,
	meta,
	trust,
	verification,
	onVerify,
	onLaunch,
	launching,
	installed,
	installing,
	onInstall,
	onUninstall,
}: CardProps) => {
	const { t } = useTranslation();
	const [trustAnchor, setTrustAnchor] = useState<HTMLElement | null>(null);
	const [iconFailed, setIconFailed] = useState(false);
	const name = meta?.name || app.name;
	const version = meta?.version || app.version;
	const category = mainCategory(meta?.categories ?? []);
	const iconSrc =
		meta?.icon_path && !iconFailed ? assetUrl(meta.icon_path) : null;

	return (
		<Card
			elevation={0}
			sx={{
				position: "relative",
				height: CARD_HEIGHT,
				display: "flex",
				flexDirection: "column",
				borderRadius: 4,
				backgroundColor: "background.paper",
				border: "1px solid",
				borderColor: lines.default,
				transition: "all 0.3s ease-in-out",
				willChange: "transform, box-shadow, border-color",
				"&:hover": {
					transform: "translateY(-5px)",
					borderColor: "primary.main",
					boxShadow: "0 8px 24px -4px rgba(0,0,0,0.6)",
					zIndex: 1,
				},
			}}
		>
			{/* Esquina derecha: desinstalar, solo cuando ya está en el menú (mismo
			    aspecto que el de las tarjetas de Flatpak y Deb). */}
			{installed && (
				<Box sx={{ position: "absolute", top: 12, right: 12, zIndex: 10 }}>
					<Tooltip title={t("appImages.install.uninstall")}>
						<IconButton
							onClick={() => onUninstall(app)}
							size="small"
							aria-label={t("appImages.install.uninstall")}
							sx={{
								// Acción destructiva: tinte rojo en reposo para advertir el riesgo.
								color: "error.main",
								backgroundColor: (theme) =>
									alpha(theme.palette.error.main, 0.12),
								border: (theme) =>
									`1px solid ${alpha(theme.palette.error.main, 0.4)}`,
								"&:hover": {
									backgroundColor: (theme) =>
										alpha(theme.palette.error.main, 0.24),
									borderColor: "error.main",
								},
							}}
						>
							<DeleteOutline fontSize="small" />
						</IconButton>
					</Tooltip>
				</Box>
			)}

			<CardContent
				sx={{
					flexGrow: 1,
					p: 3,
					display: "flex",
					flexDirection: "column",
					alignItems: "center",
					minHeight: 0,
				}}
			>
				<Avatar
					variant="rounded"
					sx={{
						width: 72,
						height: 72,
						mb: 2,
						mt: 1,
						bgcolor: "transparent",
						filter: "drop-shadow(0 4px 6px rgba(0,0,0,0.3))",
					}}
				>
					{iconSrc ? (
						<img
							src={iconSrc}
							alt={name}
							onError={() => setIconFailed(true)}
							style={{ width: "100%", height: "100%", objectFit: "contain" }}
						/>
					) : meta === undefined ? (
						// Todavía se está leyendo el archivo: evita el parpadeo de la letra.
						<Skeleton
							variant="rounded"
							animation="wave"
							sx={{ width: "100%", height: "100%" }}
						/>
					) : (
						<Box
							sx={{
								width: "100%",
								height: "100%",
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
								bgcolor: lines.subtle,
								border: "1px solid rgba(255, 255, 255, 0.12)",
								color: "text.secondary",
							}}
						>
							<Typography sx={{ fontSize: "1.75rem", fontWeight: 700 }}>
								{name.charAt(0).toUpperCase()}
							</Typography>
						</Box>
					)}
				</Avatar>

				<Typography
					variant="h6"
					component="h2"
					fontWeight="bold"
					color="text.primary"
					align="center"
					gutterBottom
					sx={{
						overflow: "hidden",
						textOverflow: "ellipsis",
						display: "-webkit-box",
						WebkitLineClamp: 2,
						WebkitBoxOrient: "vertical",
						fontSize: "1rem",
						wordBreak: "break-word",
					}}
				>
					{name}
				</Typography>

				<Stack
					direction="row"
					spacing={1}
					justifyContent="center"
					flexWrap="wrap"
					useFlexGap
					sx={{ mb: 1 }}
				>
					{version && (
						<Chip
							label={`v${version}`}
							size="small"
							sx={{
								backgroundColor: "rgba(88, 166, 255, 0.1)",
								color: "info.main",
								fontWeight: 600,
							}}
						/>
					)}
					<TrustChip
						trust={trust}
						manual={isManual(verification)}
						onClick={(event) => setTrustAnchor(event.currentTarget)}
					/>
					<AppImageTrustPopover
						anchorEl={trustAnchor}
						onClose={() => setTrustAnchor(null)}
						trust={trust}
						verification={verification}
						name={name}
						app={app}
						suggestedRepo={meta?.suggested_repo}
						onVerify={() => onVerify(app)}
					/>
					{category && (
						<Chip
							label={t(`appImages.category.${category}`, {
								defaultValue: category,
							})}
							size="small"
							variant="outlined"
							sx={{ color: "text.secondary", borderColor: lines.default }}
						/>
					)}
				</Stack>

				{meta?.comment && (
					<Typography
						variant="body2"
						color="text.secondary"
						align="center"
						sx={{
							mb: 1,
							display: "-webkit-box",
							overflow: "hidden",
							WebkitBoxOrient: "vertical",
							WebkitLineClamp: 2,
						}}
					>
						{meta.comment}
					</Typography>
				)}

				{/* --- ZONA INFERIOR: dato técnico y acción principal --- */}
				<Box
					sx={{
						width: "100%",
						mt: "auto",
						pt: 1,
						borderTop: `1px solid ${lines.subtle}`,
						display: "flex",
						flexDirection: "column",
						gap: 1,
					}}
				>
					<Tooltip title={app.file_name}>
						<Typography
							variant="caption"
							noWrap
							sx={{
								fontFamily: "monospace",
								color: "text.secondary",
								opacity: 0.6,
								textAlign: "center",
							}}
						>
							{app.file_name} · {formatBytes(app.size)}
						</Typography>
					</Tooltip>
					<Stack direction="row" spacing={1}>
						<Button
							onClick={() => onLaunch(app.path)}
							variant="contained"
							size="small"
							fullWidth
							disabled={launching}
							startIcon={
								launching ? (
									<CircularProgress size={16} color="inherit" />
								) : (
									<PlayArrow />
								)
							}
							sx={{
								backgroundColor: "primary.main",
								color: neutral[1000],
								fontWeight: 600,
								textTransform: "none",
								boxShadow: (theme) =>
									`0 4px 12px ${alpha(theme.palette.primary.main, 0.3)}`,
							}}
						>
							{t("appImages.launch")}
						</Button>
						{!installed && (
							<Button
								onClick={() => onInstall(app.path)}
								variant="outlined"
								color="neutral"
								size="small"
								fullWidth
								disabled={installing}
								startIcon={
									installing ? (
										<CircularProgress size={16} color="inherit" />
									) : (
										<AddCircleOutline />
									)
								}
								sx={{ fontWeight: 600, textTransform: "none" }}
							>
								{installing
									? t("appImages.install.installing")
									: t("appImages.install.install")}
							</Button>
						)}
					</Stack>
				</Box>
			</CardContent>
		</Card>
	);
};

const AppImageCard = memo(AppImageCardComponent);

// Icono de acción secundaria: sutil en reposo, se ilumina en hover (STYLE.md).
const BarAction = ({
	title,
	onClick,
	disabled,
	children,
}: {
	title: string;
	onClick: () => void;
	disabled?: boolean;
	children: React.ReactNode;
}) => (
	<Tooltip title={title}>
		<span>
			<IconButton
				onClick={onClick}
				disabled={disabled}
				aria-label={title}
				sx={{
					color: "text.secondary",
					border: `1px solid ${lines.default}`,
					borderRadius: 2,
					width: 40,
					height: 40,
					"&:hover": {
						color: "primary.main",
						borderColor: "primary.main",
						backgroundColor: (theme) => alpha(theme.palette.primary.main, 0.1),
					},
				}}
			>
				{children}
			</IconButton>
		</span>
	</Tooltip>
);

// Sección "AppImage" de Mis apps: pide una carpeta (como un emulador con sus
// ROMs), la escanea y lista lo que encuentra.
export const AppImageSection = () => {
	const { t } = useTranslation();
	const folder = useAppImageStore((s) => s.folder);
	const apps = useAppImageStore((s) => s.apps);
	const isScanning = useAppImageStore((s) => s.isScanning);
	const meta = useAppImageStore((s) => s.meta);
	const error = useAppImageStore((s) => s.error);
	const setFolder = useAppImageStore((s) => s.setFolder);
	const scan = useAppImageStore((s) => s.scan);
	const verification = useAppImageStore((s) => s.verification);
	const verifying = useAppImageStore((s) => s.verifying);
	const verify = useAppImageStore((s) => s.verify);
	const installed = useAppImageStore((s) => s.installed);
	const hidden = useAppImageStore((s) => s.hidden);
	const installToMenu = useAppImageStore((s) => s.installToMenu);
	const unhideAll = useAppImageStore((s) => s.unhideAll);
	const promptDismissedFor = useAppImageStore(
		(s) => s.verifyPromptDismissedFor,
	);
	const dismissVerifyPrompt = useAppImageStore((s) => s.dismissVerifyPrompt);
	// Verificación de todas a la vez: progreso (hechas / total) o null.
	const [batch, setBatch] = useState<{ done: number; total: number } | null>(
		null,
	);
	// Por qué no se pudo completar el último lote (null = sin problemas).
	const [batchIssue, setBatchIssue] = useState<{
		reason: AppImageVerifyReason;
		count: number;
	} | null>(null);
	// Qué pasará si el usuario sigue tras la verificación.
	const [pendingIntent, setPendingIntent] = useState<"launch" | "install">(
		"launch",
	);
	const [installingPath, setInstallingPath] = useState<string | null>(null);
	// App cuya desinstalación se está eligiendo.
	const [uninstallApp, setUninstallApp] = useState<AppImageEntry | null>(null);
	const [notice, setNotice] = useState<{
		severity: "success" | "error" | "warning";
		text: string;
	} | null>(null);
	// App que espera la decisión del usuario antes de abrirse.
	const [pendingApp, setPendingApp] = useState<AppImageEntry | null>(null);
	const [launchingPath, setLaunchingPath] = useState<string | null>(null);
	const [launchError, setLaunchError] = useState(false);

	// Primer escaneo de la sesión; después se queda en memoria.
	useEffect(() => {
		if (folder && apps === null && !useAppImageStore.getState().isScanning) {
			void scan();
		}
	}, [folder, apps, scan]);

	const handleChooseFolder = useCallback(async () => {
		try {
			const selected = await pickFolder();
			if (selected) setFolder(selected);
		} catch (err) {
			console.error("Error choosing AppImage folder:", err);
		}
	}, [setFolder]);

	const handleLaunch = useCallback(async (path: string) => {
		setLaunchError(false);
		setLaunchingPath(path);
		try {
			await invoke("launch_appimage", { path });
		} catch (err) {
			console.error("Error launching AppImage:", err);
			setLaunchError(true);
		} finally {
			// El proceso ya salió a segundo plano; se libera el botón enseguida.
			setTimeout(() => setLaunchingPath(null), 1500);
		}
	}, []);

	const nameOf = useCallback(
		(app: AppImageEntry) =>
			useAppImageStore.getState().meta[app.path]?.name || app.name,
		[],
	);

	const showError = useCallback(
		(code: string) => {
			const known = ["write_failed", "path_unresolved", "not_an_appimage"];
			setNotice({
				severity: "error",
				text: t(
					`appImages.install.error.${known.includes(code) ? code : "unknown"}`,
				),
			});
		},
		[t],
	);

	// Añade la app al menú del escritorio.
	const handleInstall = useCallback(
		async (app: AppImageEntry) => {
			setNotice(null);
			setInstallingPath(app.path);
			const error = await installToMenu(
				app,
				useAppImageStore.getState().meta[app.path],
			);
			setInstallingPath(null);
			if (error) showError(error);
			else
				setNotice({
					severity: "success",
					text: t("appImages.install.added", { name: nameOf(app) }),
				});
		},
		[installToMenu, nameOf, showError, t],
	);

	// Solo se actúa directo sobre lo ya verificado; lo demás pasa antes por el
	// diálogo. Esto vale también para instalar: una app del menú se abre sin
	// pasar por Klia Store.
	const requestAction = useCallback(
		(path: string, intent: "launch" | "install") => {
			const app = useAppImageStore
				.getState()
				.apps?.find((a) => a.path === path);
			if (!app) return;
			const known = validVerification(
				useAppImageStore.getState().verification[path],
				app,
			);
			if (known?.status === "verified") {
				if (intent === "install") void handleInstall(app);
				else void handleLaunch(path);
			} else {
				setPendingIntent(intent);
				setPendingApp(app);
			}
		},
		[handleLaunch, handleInstall],
	);

	const handleLaunchRequest = useCallback(
		(path: string) => requestAction(path, "launch"),
		[requestAction],
	);
	const handleInstallRequest = useCallback(
		(path: string) => requestAction(path, "install"),
		[requestAction],
	);

	const handleDialogLaunch = useCallback(
		(path: string) => {
			const app = useAppImageStore
				.getState()
				.apps?.find((a) => a.path === path);
			setPendingApp(null);
			if (pendingIntent === "install" && app) void handleInstall(app);
			else void handleLaunch(path);
		},
		[handleLaunch, handleInstall, pendingIntent],
	);

	const handleUninstallDone = useCallback(
		(outcome: UninstallOutcome) => {
			const app = uninstallApp;
			setUninstallApp(null);
			if (!app) return;
			const name = nameOf(app);
			if (outcome.kind === "error") {
				showError(outcome.code);
			} else if (outcome.kind === "deletedPartial") {
				setNotice({
					severity: "warning",
					text: t("appImages.install.deletedPartial", {
						name,
						count: outcome.failed,
					}),
				});
			} else {
				const key = {
					menu: "removedMenu",
					list: "removedList",
					deleted: "deleted",
				}[outcome.kind];
				setNotice({
					severity: "success",
					text: t(`appImages.install.${key}`, { name }),
				});
			}
		},
		[uninstallApp, nameOf, showError, t],
	);

	const handleVerifyOne = useCallback(
		(app: AppImageEntry) => {
			void verify(app);
		},
		[verify],
	);

	const handleVerifyAll = useCallback(
		async (list: AppImageEntry[]) => {
			setBatchIssue(null);
			setBatch({ done: 0, total: list.length });
			let issue = null as {
				reason: AppImageVerifyReason;
				count: number;
			} | null;
			for (const [index, app] of list.entries()) {
				const result = await verify(app);
				if (isTransientFailure(result) && result.reason) {
					issue = {
						reason: issue?.reason ?? result.reason,
						count: (issue?.count ?? 0) + 1,
					};
				}
				setBatch({ done: index + 1, total: list.length });
				// Sin cuota de GitHub el resto fallaría igual: se corta y se avisa.
				if (shouldStopBatch(result)) {
					issue = { reason: "rate_limited", count: list.length - index };
					break;
				}
			}
			setBatch(null);
			setBatchIssue(issue);
		},
		[verify],
	);

	// Estado vacío: todavía no se eligió carpeta.
	if (!folder) {
		return (
			<Stack
				alignItems="center"
				spacing={2}
				sx={{
					textAlign: "center",
					py: 8,
					px: 3,
					borderRadius: 4,
					border: `1px dashed ${lines.default}`,
				}}
			>
				<Box
					sx={{
						width: 80,
						height: 80,
						borderRadius: "50%",
						display: "flex",
						alignItems: "center",
						justifyContent: "center",
						color: "primary.main",
						backgroundColor: (theme) => alpha(theme.palette.primary.main, 0.1),
					}}
				>
					<FolderOpen sx={{ fontSize: 40 }} />
				</Box>
				<Typography variant="h6" fontWeight="bold">
					{t("appImages.emptyTitle")}
				</Typography>
				<Typography
					variant="body2"
					color="text.secondary"
					sx={{ maxWidth: 420, lineHeight: 1.6 }}
				>
					{t("appImages.emptyMessage")}
				</Typography>
				<Button
					variant="contained"
					size="large"
					startIcon={<FolderOpen />}
					onClick={handleChooseFolder}
					sx={{
						mt: 1,
						px: 3,
						textTransform: "none",
						fontWeight: 600,
						boxShadow: (theme) =>
							`0 4px 12px ${alpha(theme.palette.primary.main, 0.3)}`,
					}}
				>
					{t("appImages.chooseFolder")}
				</Button>
				<Typography
					variant="caption"
					color="text.secondary"
					sx={{ opacity: 0.7 }}
				>
					{t("appImages.subfolders")}
				</Typography>
			</Stack>
		);
	}

	const trustOf = (app: AppImageEntry): Trust => {
		if (app.path in verifying) return "verifying";
		return (
			validVerification(verification[app.path], app)?.status ?? "unchecked"
		);
	};
	const visibleApps = (apps ?? []).filter((a) => !hidden.includes(a.path));
	const hiddenCount = (apps ?? []).length - visibleApps.length;
	const unchecked = visibleApps.filter(
		(app) => !validVerification(verification[app.path], app),
	);
	const showVerifyBanner =
		(batch !== null || (unchecked.length > 0 && batchIssue === null)) &&
		promptDismissedFor !== folder;

	const sorted = [...visibleApps].sort((a, b) =>
		(meta[a.path]?.name || a.name).localeCompare(meta[b.path]?.name || b.name),
	);

	return (
		<Box>
			{/* Barra de la carpeta: dónde se busca y cómo cambiarlo. */}
			<Box
				sx={{
					position: "relative",
					overflow: "hidden",
					display: "flex",
					alignItems: "center",
					gap: 2,
					p: 2,
					mb: 3,
					borderRadius: 3,
					backgroundColor: "background.paper",
					border: `1px solid ${lines.default}`,
				}}
			>
				<Box
					sx={{
						width: 40,
						height: 40,
						flexShrink: 0,
						borderRadius: 2,
						display: "flex",
						alignItems: "center",
						justifyContent: "center",
						color: "primary.main",
						backgroundColor: (theme) => alpha(theme.palette.primary.main, 0.1),
					}}
				>
					<FolderOutlined />
				</Box>
				<Box sx={{ flexGrow: 1, minWidth: 0 }}>
					<Typography
						variant="caption"
						color="text.secondary"
						sx={{ display: "block", lineHeight: 1.6 }}
					>
						{t("appImages.folderCaption")}
					</Typography>
					<Tooltip title={folder} placement="bottom-start">
						<Typography noWrap fontWeight={600} sx={{ lineHeight: 1.4 }}>
							{folderName(folder)}
						</Typography>
					</Tooltip>
					{!PORTAL_PATH.test(folder) && (
						<Typography
							variant="caption"
							noWrap
							sx={{
								display: "block",
								fontFamily: "monospace",
								color: "text.secondary",
								opacity: 0.6,
							}}
						>
							{folder}
						</Typography>
					)}
				</Box>
				<Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
					{hiddenCount > 0 && (
						<BarAction
							title={t("appImages.install.showHidden", { count: hiddenCount })}
							onClick={unhideAll}
						>
							<VisibilityOff fontSize="small" />
						</BarAction>
					)}
					<BarAction
						title={t("appImages.verification.verifyAll")}
						onClick={() => void handleVerifyAll(visibleApps)}
						disabled={batch !== null || visibleApps.length === 0}
					>
						<VerifiedUserOutlined fontSize="small" />
					</BarAction>
					<BarAction
						title={t("appImages.rescan")}
						onClick={() => void scan()}
						disabled={isScanning}
					>
						{isScanning ? (
							<CircularProgress size={18} color="inherit" />
						) : (
							<Refresh fontSize="small" />
						)}
					</BarAction>
					<BarAction
						title={t("appImages.changeFolder")}
						onClick={handleChooseFolder}
					>
						<FolderOpen fontSize="small" />
					</BarAction>
				</Stack>
				{isScanning && apps !== null && (
					<LinearProgress
						sx={{
							position: "absolute",
							left: 0,
							right: 0,
							bottom: 0,
							height: 2,
						}}
					/>
				)}
			</Box>

			{showVerifyBanner && (
				<Box
					sx={{
						display: "flex",
						alignItems: "center",
						gap: 2,
						flexWrap: "wrap",
						p: 2,
						mb: 3,
						borderRadius: 3,
						border: `1px solid ${alpha(status.info, 0.4)}`,
						backgroundColor: alpha(status.info, 0.06),
					}}
				>
					<Box
						sx={{
							width: 40,
							height: 40,
							flexShrink: 0,
							borderRadius: 2,
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
							color: status.info,
							backgroundColor: alpha(status.info, 0.12),
						}}
					>
						<VerifiedUserOutlined />
					</Box>
					<Box sx={{ flexGrow: 1, minWidth: 220 }}>
						<Typography fontWeight={600}>
							{t("appImages.verification.bannerTitle")}
						</Typography>
						<Typography
							variant="body2"
							color="text.secondary"
							sx={{ lineHeight: 1.6 }}
						>
							{batch
								? t("appImages.verification.progress", batch)
								: t("appImages.verification.bannerText")}
						</Typography>
						{batch && (
							<LinearProgress
								variant="determinate"
								value={(batch.done / batch.total) * 100}
								sx={{ mt: 1, height: 4, borderRadius: 2 }}
							/>
						)}
					</Box>
					{!batch && (
						<Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
							<Button
								color="neutral"
								onClick={dismissVerifyPrompt}
								sx={{ textTransform: "none", fontWeight: 600 }}
							>
								{t("appImages.verification.notNow")}
							</Button>
							<Button
								variant="contained"
								onClick={() => void handleVerifyAll(unchecked)}
								sx={{ textTransform: "none", fontWeight: 600 }}
							>
								{t("appImages.verification.verifyNow")}
							</Button>
						</Stack>
					)}
				</Box>
			)}

			{notice && (
				<Alert
					severity={notice.severity}
					onClose={() => setNotice(null)}
					sx={{ mb: 2 }}
				>
					{notice.text}
				</Alert>
			)}

			{batchIssue && (
				<Alert
					severity="warning"
					sx={{ mb: 2 }}
					onClose={() => setBatchIssue(null)}
					action={
						<Button
							color="inherit"
							size="small"
							onClick={() => void handleVerifyAll(unchecked)}
							sx={{ textTransform: "none" }}
						>
							{t("appImages.verification.verifyAgain")}
						</Button>
					}
				>
					<Typography variant="body2" fontWeight={600}>
						{t("appImages.verification.batchFailed", {
							count: batchIssue.count,
						})}
					</Typography>
					{t(`appImages.verification.reason.${batchIssue.reason}`)}
				</Alert>
			)}

			{error === "folder_missing" && (
				<Alert
					severity="warning"
					sx={{ mb: 2 }}
					action={
						<Button
							color="inherit"
							size="small"
							onClick={handleChooseFolder}
							sx={{ textTransform: "none" }}
						>
							{t("appImages.changeFolder")}
						</Button>
					}
				>
					{t("appImages.folderMissing")}
				</Alert>
			)}
			{launchError && (
				<Alert
					severity="error"
					onClose={() => setLaunchError(false)}
					sx={{ mb: 2 }}
				>
					{t("appImages.launchFailed")}
				</Alert>
			)}

			{isScanning && apps === null ? (
				<Box sx={{ textAlign: "center", py: 8 }}>
					<CircularProgress />
				</Box>
			) : sorted.length > 0 ? (
				<Box
					sx={{
						display: "grid",
						gridTemplateColumns: GRID_COLUMNS,
						gap: 2,
						width: "100%",
						boxSizing: "border-box",
					}}
				>
					{sorted.map((app) => (
						<AppImageCard
							key={app.path}
							app={app}
							meta={meta[app.path]}
							trust={trustOf(app)}
							verification={
								validVerification(verification[app.path], app) ?? null
							}
							onVerify={handleVerifyOne}
							onLaunch={handleLaunchRequest}
							installed={app.path in installed}
							installing={installingPath === app.path}
							onInstall={handleInstallRequest}
							onUninstall={setUninstallApp}
							launching={launchingPath === app.path}
						/>
					))}
				</Box>
			) : (
				!error && (
					<Stack
						alignItems="center"
						spacing={1.5}
						sx={{
							textAlign: "center",
							py: 8,
							px: 3,
							borderRadius: 4,
							border: `1px dashed ${lines.default}`,
						}}
					>
						<SearchOff sx={{ fontSize: 48, color: "text.secondary" }} />
						<Typography variant="h6" color="text.secondary">
							{t("appImages.noneFound")}
						</Typography>
						<Typography
							variant="body2"
							color="text.secondary"
							sx={{ maxWidth: 420, lineHeight: 1.6 }}
						>
							{t("appImages.noneFoundHint")}
						</Typography>
					</Stack>
				)
			)}

			<AppImageUninstallDialog
				app={uninstallApp}
				name={uninstallApp ? nameOf(uninstallApp) : ""}
				onClose={() => setUninstallApp(null)}
				onDone={handleUninstallDone}
			/>

			<AppImageVerifyDialog
				intent={pendingIntent}
				app={pendingApp}
				name={pendingApp ? meta[pendingApp.path]?.name || pendingApp.name : ""}
				suggestedRepo={
					pendingApp ? meta[pendingApp.path]?.suggested_repo : null
				}
				onClose={() => setPendingApp(null)}
				onLaunch={handleDialogLaunch}
			/>
		</Box>
	);
};
