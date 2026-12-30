import FileUpload from "@mui/icons-material/FileUpload";
import { Alert, alpha, Box, Button, Stack, Typography } from "@mui/material";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	useWineStore,
	type WineApp,
	type WineFile,
} from "../../../../store/wineStore";
import { lines } from "../../../../theme/tokens";
import { parseArgs, parseEnv } from "../../../../utils/wine";
import { wineError } from "./errors";
import { WineAppCard } from "./WineAppCard";
import { WineRemoveDialog } from "./WineRemoveDialog";
import { WineSettingsDialog } from "./WineSettingsDialog";
import { WineSetupDialog } from "./WineSetupDialog";

const GRID_COLUMNS = {
	xs: "1fr",
	sm: "repeat(2, 1fr)",
	md: "repeat(3, 1fr)",
	lg: "repeat(4, 1fr)",
	xl: "repeat(5, 1fr)",
};

// Sección "Windows" de Mis apps: se suelta un .exe o .msi, se configura y queda
// en la lista para abrirlo con el Wine del sistema.
export const WineSection = () => {
	const { t } = useTranslation();
	const apps = useWineStore((s) => s.apps);
	const host = useWineStore((s) => s.host);
	const loadHost = useWineStore((s) => s.loadHost);
	const [dragging, setDragging] = useState(false);
	const [file, setFile] = useState<WineFile | null>(null);
	const [settings, setSettings] = useState<WineApp | null>(null);
	const [removing, setRemoving] = useState<WineApp | null>(null);
	const [launchingId, setLaunchingId] = useState<string | null>(null);
	const [notice, setNotice] = useState<{
		severity: "success" | "error";
		text: string;
	} | null>(null);
	const ready = !!host?.version;

	useEffect(() => {
		void loadHost();
	}, [loadHost]);

	const addFile = useCallback(
		async (path: string) => {
			setNotice(null);
			try {
				const inspected = await invoke<WineFile>("wine_inspect_file", { path });
				// Los entornos pueden haber cambiado desde la última consulta.
				await loadHost();
				setFile(inspected);
			} catch (error) {
				setNotice({ severity: "error", text: wineError(t, error) });
			}
		},
		[loadHost, t],
	);

	// Con un diálogo abierto no se aceptan más archivos.
	const accepting = useRef(false);
	accepting.current = ready && !file && !settings && !removing;

	useEffect(() => {
		const unlisten = getCurrentWebview().onDragDropEvent(({ payload }) => {
			if (payload.type === "leave") setDragging(false);
			else if (payload.type === "enter") setDragging(accepting.current);
			else if (payload.type === "drop") {
				setDragging(false);
				const [path] = payload.paths;
				if (path && accepting.current) void addFile(path);
			}
		});
		return () => {
			void unlisten.then((stop) => stop());
		};
	}, [addFile]);

	const chooseFile = async () => {
		try {
			const selected = await open({
				multiple: false,
				filters: [{ name: "Windows", extensions: ["exe", "msi", "lnk"] }],
			});
			if (typeof selected === "string") await addFile(selected);
		} catch (error) {
			console.error("Error choosing a file:", error);
		}
	};

	const launch = async (app: WineApp) => {
		setNotice(null);
		setLaunchingId(app.id);
		try {
			await invoke("wine_launch", {
				path: app.target,
				prefix: app.prefix,
				args: parseArgs(app.args),
				env: parseEnv(app.env).vars,
			});
		} catch (error) {
			console.error(`Error launching ${app.target}:`, error);
			setNotice({ severity: "error", text: wineError(t, error) });
		} finally {
			// Wine tarda en enseñar la ventana: el botón sigue ocupado un momento.
			setTimeout(() => setLaunchingId(null), 2500);
		}
	};

	return (
		<Box>
			{host && !host.version && (
				<Alert
					severity="warning"
					sx={{ mb: 2 }}
					action={
						<Button
							color="inherit"
							size="small"
							onClick={() => void loadHost()}
						>
							{t("wine.retry")}
						</Button>
					}
				>
					{t("wine.noWine")}
				</Alert>
			)}
			{notice && (
				<Alert
					severity={notice.severity}
					onClose={() => setNotice(null)}
					sx={{ mb: 2, whiteSpace: "pre-wrap" }}
				>
					{notice.text}
				</Alert>
			)}

			{/* Zona para soltar archivos: grande si aún no hay apps. */}
			<Stack
				direction={apps.length ? "row" : "column"}
				alignItems="center"
				justifyContent="center"
				spacing={2}
				sx={{
					textAlign: "center",
					py: apps.length ? 2 : 8,
					px: 3,
					mb: 3,
					borderRadius: 4,
					border: "1px dashed",
					borderColor: dragging ? "primary.main" : lines.default,
					backgroundColor: (theme) =>
						dragging ? alpha(theme.palette.primary.main, 0.1) : "transparent",
					transition: "all 0.2s ease-in-out",
				}}
			>
				<FileUpload
					sx={{ fontSize: apps.length ? 28 : 56, color: "primary.main" }}
				/>
				<Box>
					<Typography fontWeight={700}>{t("wine.drop.title")}</Typography>
					<Typography variant="body2" color="text.secondary">
						{t("wine.drop.text")}
					</Typography>
				</Box>
				<Button
					variant={apps.length ? "outlined" : "contained"}
					onClick={chooseFile}
					disabled={!ready}
				>
					{t("wine.drop.choose")}
				</Button>
			</Stack>

			<Box sx={{ display: "grid", gridTemplateColumns: GRID_COLUMNS, gap: 2 }}>
				{[...apps]
					.sort((a, b) => a.name.localeCompare(b.name))
					.map((app) => (
						<WineAppCard
							key={app.id}
							app={app}
							launching={launchingId === app.id}
							onLaunch={launch}
							onSettings={setSettings}
							onRemove={setRemoving}
						/>
					))}
			</Box>

			{file && host && (
				<WineSetupDialog
					file={file}
					host={host}
					onClose={() => setFile(null)}
					onAdded={(name) => {
						setFile(null);
						setNotice({
							severity: "success",
							text: t("wine.added", { name }),
						});
					}}
				/>
			)}
			{settings && host && (
				<WineSettingsDialog
					app={settings}
					host={host}
					onClose={() => setSettings(null)}
				/>
			)}
			{removing && (
				<WineRemoveDialog app={removing} onClose={() => setRemoving(null)} />
			)}
		</Box>
	);
};
