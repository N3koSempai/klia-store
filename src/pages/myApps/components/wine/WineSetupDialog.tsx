import {
	Alert,
	Box,
	Button,
	CircularProgress,
	Dialog,
	DialogActions,
	DialogContent,
	DialogTitle,
	FormControl,
	FormControlLabel,
	InputLabel,
	LinearProgress,
	Link,
	MenuItem,
	Radio,
	RadioGroup,
	Select,
	Stack,
	TextField,
	Typography,
} from "@mui/material";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	useWineStore,
	type WineArch,
	type WineComponent,
	type WineFile,
	type WineHost,
} from "../../../../store/wineStore";
import {
	baseName,
	launchCandidates,
	prefixId,
	stripExtension,
	suggestedName,
} from "../../../../utils/wine";
import { ExtrasPicker } from "./ExtrasPicker";
import { wineError } from "./errors";
import { prefixLabel } from "./prefixLabel";

type Step = "type" | "env" | "extras" | "working" | "installing" | "pick";

interface Props {
	file: WineFile;
	host: WineHost;
	onClose: () => void;
	onAdded: (name: string) => void;
}

// Asistente: qué es el archivo → entorno → extras → (instalador) → qué abrir.
export const WineSetupDialog = ({ file, host, onClose, onAdded }: Props) => {
	const { t } = useTranslation();
	const archId = useId();
	const prefixSelectId = useId();
	const apps = useWineStore((s) => s.apps);
	const [step, setStep] = useState<Step>("type");
	const [installer, setInstaller] = useState(file.installer);
	const [name, setName] = useState(() => suggestedName(file.file_name));
	const [newPrefix, setNewPrefix] = useState(true);
	const [existing, setExisting] = useState(host.prefixes[0]?.path ?? "");
	const [arch, setArch] = useState<WineArch>("win64");
	const [advanced, setAdvanced] = useState(false);
	const [dxvk, setDxvk] = useState(false);
	const [components, setComponents] = useState<WineComponent[]>([]);
	const [status, setStatus] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [warnings, setWarnings] = useState<string[]>([]);
	const [candidates, setCandidates] = useState<string[]>([]);
	const [target, setTarget] = useState("");
	const [scanning, setScanning] = useState(false);
	// Entorno en uso y lo que había en él antes del instalador.
	const [prefix, setPrefix] = useState("");
	const before = useRef<string[]>([]);
	// Tras cerrar, las tareas que sigan en marcha no deben tocar nada.
	const closed = useRef(false);

	const finish = (appTarget: string, appPrefix: string) => {
		const trimmed = name.trim() || suggestedName(file.file_name);
		useWineStore.getState().addApp({
			id: prefixId(trimmed, Date.now()),
			name: trimmed,
			target: appTarget,
			prefix: appPrefix,
			ownsPrefix: newPrefix,
			args: "",
			env: "",
		});
		closed.current = true;
		onAdded(trimmed);
	};

	// Salir sin guardar: el entorno recién creado no le sirve a nadie.
	const discard = () => {
		closed.current = true;
		if (newPrefix && prefix) {
			invoke("wine_delete_prefix", { prefix }).catch((err) =>
				console.error(`Error deleting ${prefix}:`, err),
			);
		}
		onClose();
	};

	const scanCandidates = async (inPrefix: string) => {
		const after = await invoke<string[]>("wine_scan_prefix", {
			prefix: inPrefix,
		});
		return launchCandidates(before.current, after);
	};

	const showCandidates = (list: string[]) => {
		setCandidates(list);
		setTarget(list[0] ?? "");
		setStep("pick");
	};

	const handleDone = async () => {
		setScanning(true);
		setError(null);
		try {
			showCandidates(await scanCandidates(prefix));
		} catch (err) {
			setError(wineError(t, err));
		} finally {
			setScanning(false);
		}
	};

	const runInstaller = async (inPrefix: string) => {
		setStep("installing");
		try {
			await invoke("wine_run_installer", { path: file.path, prefix: inPrefix });
			if (closed.current) return;
			// Algunos instaladores terminan antes que su ventana: si aún no hay
			// nada nuevo, se espera a que el usuario avise.
			const after = await invoke<string[]>("wine_scan_prefix", {
				prefix: inPrefix,
			});
			if (closed.current) return;
			if (after.some((path) => !before.current.includes(path))) {
				showCandidates(launchCandidates(before.current, after));
			}
		} catch (err) {
			if (!closed.current) setError(wineError(t, err));
		}
	};

	const handleStart = async () => {
		const store = useWineStore.getState();
		setStep("working");
		setError(null);
		setWarnings([]);
		let ready = prefix;
		try {
			if (!ready) {
				if (newPrefix) {
					setStatus(t("wine.setup.creating"));
					ready = await invoke<string>("wine_create_prefix", {
						id: prefixId(name, Date.now()),
						arch,
					});
				} else {
					ready = existing;
				}
				setPrefix(ready);
			}
		} catch (err) {
			setError(wineError(t, err));
			setStep("extras");
			return;
		}

		// Un extra que falla no impide seguir: se avisa y queda para los ajustes.
		const failed: string[] = [];
		const attempt = async (label: string, task: () => Promise<void>) => {
			if (closed.current) return;
			setStatus(t("wine.setup.addingExtra", { name: label }));
			try {
				await task();
			} catch (err) {
				console.error(`Error installing ${label}:`, err);
				failed.push(`${label}: ${wineError(t, err)}`);
			}
		};
		if (dxvk) await attempt("DXVK", () => store.installDxvk(ready));
		for (const component of components) {
			await attempt(t(`wine.extras.${component}.title`), () =>
				store.installComponent(ready, component),
			);
		}
		setWarnings(failed);

		if (!installer) {
			// Con avisos se para antes de guardar, para que se puedan leer.
			if (failed.length > 0) showCandidates([file.path]);
			else finish(file.path, ready);
			return;
		}
		try {
			before.current = await invoke<string[]>("wine_scan_prefix", {
				prefix: ready,
			});
		} catch (err) {
			setError(wineError(t, err));
			setStep("extras");
			return;
		}
		await runInstaller(ready);
	};

	const chooseManually = async () => {
		setError(null);
		try {
			const selected = await open({
				multiple: false,
				filters: [{ name: "Windows", extensions: ["exe", "lnk", "msi"] }],
			});
			if (typeof selected !== "string") return;
			const picked = await invoke<WineFile>("wine_inspect_file", {
				path: selected,
			});
			setCandidates((list) => [...new Set([picked.path, ...list])]);
			setTarget(picked.path);
		} catch (err) {
			setError(wineError(t, err));
		}
	};

	const busy = step === "working";
	const appsIn = (path: string) =>
		apps.filter((a) => a.prefix === path).map((a) => a.name);

	return (
		<Dialog open fullWidth maxWidth="sm">
			<DialogTitle sx={{ fontWeight: 700 }}>
				{t("wine.setup.title")}
				<Typography
					variant="caption"
					color="text.secondary"
					sx={{ display: "block", fontFamily: "monospace" }}
				>
					{file.file_name}
				</Typography>
			</DialogTitle>
			<DialogContent>
				{error && (
					<Alert severity="error" sx={{ mb: 2, whiteSpace: "pre-wrap" }}>
						{error}
					</Alert>
				)}
				{warnings.length > 0 && (step === "installing" || step === "pick") && (
					<Alert severity="warning" sx={{ mb: 2, whiteSpace: "pre-wrap" }}>
						{warnings.join("\n")}
					</Alert>
				)}

				{step === "type" && (
					<Stack spacing={2} sx={{ pt: 1 }}>
						<TextField
							label={t("wine.name")}
							value={name}
							onChange={(e) => setName(e.target.value)}
							fullWidth
							margin="dense"
						/>
						<RadioGroup
							value={installer ? "installer" : "portable"}
							onChange={(e) => setInstaller(e.target.value === "installer")}
						>
							<FormControlLabel
								value="installer"
								control={<Radio />}
								label={t("wine.setup.isInstaller")}
								disabled={file.kind === "lnk"}
							/>
							<FormControlLabel
								value="portable"
								control={<Radio />}
								label={t("wine.setup.isPortable")}
								disabled={file.kind === "msi"}
							/>
						</RadioGroup>
						<Alert severity="info">{t("wine.setup.trust")}</Alert>
					</Stack>
				)}

				{step === "env" && (
					<Stack spacing={2} sx={{ pt: 1 }}>
						<RadioGroup
							value={newPrefix ? "new" : "existing"}
							onChange={(e) => setNewPrefix(e.target.value === "new")}
						>
							<FormControlLabel
								value="new"
								control={<Radio />}
								label={t("wine.setup.newPrefix")}
							/>
							<FormControlLabel
								value="existing"
								control={<Radio />}
								label={t("wine.setup.existingPrefix")}
								disabled={host.prefixes.length === 0}
							/>
						</RadioGroup>
						{newPrefix ? (
							<Box>
								<Link
									component="button"
									variant="body2"
									onClick={() => setAdvanced((v) => !v)}
								>
									{t("wine.setup.advanced")}
								</Link>
								{advanced && (
									<FormControl fullWidth sx={{ mt: 2 }}>
										<InputLabel id={archId}>{t("wine.setup.arch")}</InputLabel>
										<Select
											labelId={archId}
											label={t("wine.setup.arch")}
											value={arch}
											onChange={(e) => setArch(e.target.value as WineArch)}
										>
											<MenuItem value="win64">{t("wine.setup.win64")}</MenuItem>
											<MenuItem value="win32" disabled={!host.win32}>
												{t("wine.setup.win32")}
											</MenuItem>
										</Select>
										<Typography
											variant="caption"
											color="text.secondary"
											sx={{ mt: 1 }}
										>
											{t("wine.setup.archHint")}
										</Typography>
									</FormControl>
								)}
							</Box>
						) : (
							<FormControl fullWidth>
								<InputLabel id={prefixSelectId}>{t("wine.prefix")}</InputLabel>
								<Select
									labelId={prefixSelectId}
									label={t("wine.prefix")}
									value={existing}
									onChange={(e) => setExisting(e.target.value)}
								>
									{host.prefixes.map((p) => (
										<MenuItem key={p.path} value={p.path}>
											{prefixLabel(p.path, appsIn(p.path))} (
											{p.arch === "win32" ? "32" : "64"} bits)
										</MenuItem>
									))}
								</Select>
							</FormControl>
						)}
					</Stack>
				)}

				{step === "extras" && (
					<ExtrasPicker
						host={host}
						dxvk={dxvk}
						onDxvk={setDxvk}
						components={components}
						onComponents={setComponents}
					/>
				)}

				{busy && (
					<Box sx={{ py: 3 }}>
						<Typography sx={{ mb: 2 }}>{status}</Typography>
						<LinearProgress />
						<Typography
							variant="caption"
							color="text.secondary"
							sx={{ display: "block", mt: 2 }}
						>
							{t("wine.setup.patience")}
						</Typography>
					</Box>
				)}

				{step === "installing" && (
					<Stack spacing={2} alignItems="center" sx={{ py: 3 }}>
						<CircularProgress />
						<Typography align="center">{t("wine.setup.installing")}</Typography>
					</Stack>
				)}

				{step === "pick" && (
					<Stack spacing={1}>
						<Typography>
							{t(candidates.length ? "wine.setup.pick" : "wine.setup.nothing")}
						</Typography>
						<RadioGroup
							value={target}
							onChange={(e) => setTarget(e.target.value)}
							sx={{ maxHeight: 260, flexWrap: "nowrap", overflowY: "auto" }}
						>
							{candidates.map((path) => (
								<FormControlLabel
									key={path}
									value={path}
									control={<Radio />}
									label={
										<Box sx={{ py: 0.5 }}>
											<Typography variant="body2" fontWeight={600}>
												{stripExtension(baseName(path))}
											</Typography>
											<Typography
												variant="caption"
												color="text.secondary"
												sx={{ wordBreak: "break-all" }}
											>
												{path.split("/drive_c/").pop()}
											</Typography>
										</Box>
									}
								/>
							))}
						</RadioGroup>
						<Stack direction="row" spacing={1}>
							<Button color="neutral" onClick={chooseManually}>
								{t("wine.setup.chooseManually")}
							</Button>
							{installer && (
								<Button
									color="neutral"
									onClick={handleDone}
									disabled={scanning}
								>
									{t("wine.setup.rescan")}
								</Button>
							)}
						</Stack>
					</Stack>
				)}
			</DialogContent>
			<DialogActions sx={{ px: 3, pb: 2, justifyContent: "space-between" }}>
				<Button color="neutral" onClick={discard} disabled={busy}>
					{t(prefix && newPrefix ? "wine.setup.discard" : "wine.cancel")}
				</Button>
				<Stack direction="row" spacing={1}>
					{(step === "env" || (step === "extras" && !prefix)) && (
						<Button
							color="neutral"
							onClick={() => setStep(step === "env" ? "type" : "env")}
						>
							{t("wine.setup.back")}
						</Button>
					)}
					{(step === "type" || step === "env") && (
						<Button
							variant="contained"
							onClick={() => setStep(step === "type" ? "env" : "extras")}
							disabled={step === "env" && !newPrefix && !existing}
						>
							{t("wine.setup.next")}
						</Button>
					)}
					{step === "extras" && (
						<Button variant="contained" onClick={handleStart}>
							{t(installer ? "wine.setup.install" : "wine.setup.add")}
						</Button>
					)}
					{step === "installing" && (
						<Button
							variant="contained"
							onClick={handleDone}
							disabled={scanning}
						>
							{t("wine.setup.done")}
						</Button>
					)}
					{step === "pick" && (
						<Button
							variant="contained"
							onClick={() => finish(target, prefix)}
							disabled={!target}
						>
							{t("wine.setup.add")}
						</Button>
					)}
				</Stack>
			</DialogActions>
		</Dialog>
	);
};
