import FolderOpen from "@mui/icons-material/FolderOpen";
import PlayArrow from "@mui/icons-material/PlayArrow";
import Refresh from "@mui/icons-material/Refresh";
import {
	Alert,
	Box,
	Button,
	Card,
	CardContent,
	CircularProgress,
	Stack,
	Typography,
} from "@mui/material";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { memo, useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	type AppImageEntry,
	type AppImageMeta,
	useAppImageStore,
} from "../../../store/appImageStore";
import { lines } from "../../../theme/tokens";
import { formatBytes } from "../../../utils/formatBytes";

const GRID_COLUMNS = {
	xs: "1fr",
	sm: "repeat(2, 1fr)",
	md: "repeat(3, 1fr)",
	lg: "repeat(4, 1fr)",
	xl: "repeat(5, 1fr)",
};

const pickFolder = async (): Promise<string | null> => {
	const selected = await open({ directory: true, multiple: false });
	return typeof selected === "string" ? selected : null;
};

// Deshace el doble encoding que a veces traen las URLs de assets (mismo ajuste
// que la caché de imágenes de Flatpak).
const assetUrl = (path: string): string => {
	const url = convertFileSrc(path);
	if (!url.includes("%2F")) return url;
	const parsed = new URL(url);
	return `${parsed.protocol}//${parsed.host}${decodeURIComponent(parsed.pathname)}`;
};

interface CardProps {
	app: AppImageEntry;
	meta?: AppImageMeta;
	onLaunch: (path: string) => void;
	launching: boolean;
}

const AppImageCardComponent = ({
	app,
	meta,
	onLaunch,
	launching,
}: CardProps) => {
	const { t } = useTranslation();
	const [iconFailed, setIconFailed] = useState(false);
	const name = meta?.name || app.name;
	const version = meta?.version || app.version;
	const iconSrc =
		meta?.icon_path && !iconFailed ? assetUrl(meta.icon_path) : null;
	return (
		<Card variant="outlined" sx={{ height: "100%", bgcolor: "transparent" }}>
			<CardContent
				sx={{
					height: "100%",
					display: "flex",
					flexDirection: "column",
					alignItems: "center",
					gap: 1,
				}}
			>
				<Box
					sx={{
						width: 72,
						height: 72,
						mt: 1,
						borderRadius: 2,
						display: "flex",
						alignItems: "center",
						justifyContent: "center",
						bgcolor: lines.subtle,
						border: "1px solid rgba(255, 255, 255, 0.12)",
						color: "text.secondary",
					}}
				>
					{iconSrc ? (
						<img
							src={iconSrc}
							alt={name}
							onError={() => setIconFailed(true)}
							style={{ width: "100%", height: "100%", objectFit: "contain" }}
						/>
					) : (
						<Typography sx={{ fontSize: "1.75rem", fontWeight: 700 }}>
							{name.charAt(0).toUpperCase()}
						</Typography>
					)}
				</Box>
				<Typography
					variant="h6"
					component="h2"
					fontWeight="bold"
					align="center"
					sx={{ fontSize: "1rem", wordBreak: "break-word" }}
				>
					{name}
				</Typography>
				<Typography variant="caption" color="text.secondary" align="center">
					{[version, formatBytes(app.size)].filter(Boolean).join(" · ")}
				</Typography>
				<Box sx={{ flexGrow: 1 }} />
				<Button
					variant="contained"
					startIcon={
						launching ? (
							<CircularProgress size={16} color="inherit" />
						) : (
							<PlayArrow />
						)
					}
					disabled={launching}
					onClick={() => onLaunch(app.path)}
					sx={{ textTransform: "none", fontWeight: 600 }}
				>
					{t("appImages.launch")}
				</Button>
			</CardContent>
		</Card>
	);
};

const AppImageCard = memo(AppImageCardComponent);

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

	// Estado vacío: todavía no se eligió carpeta.
	if (!folder) {
		return (
			<Stack
				alignItems="center"
				spacing={2}
				sx={{ textAlign: "center", py: 8 }}
			>
				<FolderOpen sx={{ fontSize: 64, color: "text.secondary" }} />
				<Typography variant="h6">{t("appImages.emptyTitle")}</Typography>
				<Typography
					variant="body2"
					color="text.secondary"
					sx={{ maxWidth: 420 }}
				>
					{t("appImages.emptyMessage")}
				</Typography>
				<Button
					variant="contained"
					startIcon={<FolderOpen />}
					onClick={handleChooseFolder}
					sx={{ textTransform: "none", fontWeight: 600 }}
				>
					{t("appImages.chooseFolder")}
				</Button>
			</Stack>
		);
	}

	return (
		<Box>
			<Stack
				direction="row"
				alignItems="center"
				spacing={1}
				flexWrap="wrap"
				useFlexGap
				sx={{ mb: 2 }}
			>
				<Typography
					variant="body2"
					color="text.secondary"
					sx={{ wordBreak: "break-all" }}
				>
					{t("appImages.folderLabel", { folder })}
				</Typography>
				<Button
					size="small"
					color="neutral"
					variant="outlined"
					startIcon={<FolderOpen />}
					onClick={handleChooseFolder}
					sx={{ textTransform: "none" }}
				>
					{t("appImages.changeFolder")}
				</Button>
				<Button
					size="small"
					color="neutral"
					variant="outlined"
					startIcon={<Refresh />}
					onClick={() => void scan()}
					disabled={isScanning}
					sx={{ textTransform: "none" }}
				>
					{t("appImages.rescan")}
				</Button>
			</Stack>

			{error === "folder_missing" && (
				<Alert severity="warning" sx={{ mb: 2 }}>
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
			) : (apps?.length ?? 0) > 0 ? (
				<Box
					sx={{
						display: "grid",
						gridTemplateColumns: GRID_COLUMNS,
						gap: 2,
						width: "100%",
						boxSizing: "border-box",
					}}
				>
					{[...(apps ?? [])]
						.sort((a, b) =>
							(meta[a.path]?.name || a.name).localeCompare(
								meta[b.path]?.name || b.name,
							),
						)
						.map((app) => (
							<AppImageCard
								key={app.path}
								app={app}
								meta={meta[app.path]}
								onLaunch={handleLaunch}
								launching={launchingPath === app.path}
							/>
						))}
				</Box>
			) : (
				!error && (
					<Box sx={{ textAlign: "center", py: 8 }}>
						<Typography variant="h6" color="text.secondary">
							{t("appImages.noneFound")}
						</Typography>
					</Box>
				)
			)}
		</Box>
	);
};
