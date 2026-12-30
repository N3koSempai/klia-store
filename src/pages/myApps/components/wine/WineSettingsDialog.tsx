import {
	Alert,
	Button,
	Dialog,
	DialogActions,
	DialogContent,
	DialogTitle,
	LinearProgress,
	Stack,
	TextField,
	Typography,
} from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
	useWineStore,
	type WineApp,
	type WineComponent,
	type WineHost,
} from "../../../../store/wineStore";
import { parseEnv } from "../../../../utils/wine";
import { ExtrasPicker } from "./ExtrasPicker";
import { wineError } from "./errors";

interface Props {
	app: WineApp;
	host: WineHost;
	onClose: () => void;
}

export const WineSettingsDialog = ({ app, host, onClose }: Props) => {
	const { t } = useTranslation();
	const extras = useWineStore((s) => s.extras[app.prefix]);
	const shared = useWineStore(
		(s) => s.apps.filter((a) => a.prefix === app.prefix).length > 1,
	);
	const [name, setName] = useState(app.name);
	const [args, setArgs] = useState(app.args);
	const [env, setEnv] = useState(app.env);
	const [components, setComponents] = useState<WineComponent[]>([]);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const { invalidLine } = parseEnv(env);

	const run = async (task: () => Promise<void>) => {
		setBusy(true);
		setError(null);
		try {
			await task();
		} catch (err) {
			console.error("Error changing the Wine environment:", err);
			setError(wineError(t, err));
		} finally {
			setBusy(false);
		}
	};

	const toggleDxvk = (value: boolean) =>
		run(() => {
			const store = useWineStore.getState();
			return value
				? store.installDxvk(app.prefix)
				: store.removeDxvk(app.prefix);
		});

	const installComponents = () =>
		run(async () => {
			for (const component of components) {
				await useWineStore.getState().installComponent(app.prefix, component);
				setComponents((list) => list.filter((c) => c !== component));
			}
		});

	const save = () => {
		useWineStore
			.getState()
			.updateApp({ ...app, name: name.trim() || app.name, args, env });
		onClose();
	};

	return (
		<Dialog open fullWidth maxWidth="sm" onClose={busy ? undefined : onClose}>
			<DialogTitle sx={{ fontWeight: 700 }}>
				{t("wine.settings.title", { name: app.name })}
			</DialogTitle>
			<DialogContent>
				<Stack spacing={2} sx={{ pt: 1 }}>
					<TextField
						label={t("wine.name")}
						value={name}
						onChange={(e) => setName(e.target.value)}
					/>
					<TextField
						label={t("wine.settings.args")}
						placeholder={'-windowed "-lang=es"'}
						value={args}
						onChange={(e) => setArgs(e.target.value)}
					/>
					<TextField
						label={t("wine.settings.env")}
						placeholder={"DXVK_HUD=fps\nWINEDEBUG=-all"}
						value={env}
						onChange={(e) => setEnv(e.target.value)}
						multiline
						minRows={2}
						error={invalidLine !== null}
						helperText={
							invalidLine !== null
								? t("wine.settings.envInvalid", { line: invalidLine })
								: t("wine.settings.envHint")
						}
					/>
					<Typography
						variant="caption"
						color="text.secondary"
						sx={{ fontFamily: "monospace", wordBreak: "break-all" }}
					>
						{t("wine.prefix")}: {app.prefix}
					</Typography>
					{shared && <Alert severity="info">{t("wine.settings.shared")}</Alert>}
					{error && (
						<Alert severity="error" sx={{ whiteSpace: "pre-wrap" }}>
							{error}
						</Alert>
					)}
					<ExtrasPicker
						host={host}
						dxvk={!!extras?.dxvk}
						onDxvk={toggleDxvk}
						components={components}
						onComponents={setComponents}
						installed={extras?.components}
						disabled={busy}
					/>
					{busy && <LinearProgress />}
					{components.length > 0 && (
						<Button
							variant="outlined"
							color="neutral"
							onClick={installComponents}
							disabled={busy}
						>
							{t("wine.settings.installComponents")}
						</Button>
					)}
				</Stack>
			</DialogContent>
			<DialogActions sx={{ px: 3, pb: 2 }}>
				<Button color="neutral" onClick={onClose} disabled={busy}>
					{t("wine.cancel")}
				</Button>
				<Button
					variant="contained"
					onClick={save}
					disabled={busy || invalidLine !== null}
				>
					{t("wine.settings.save")}
				</Button>
			</DialogActions>
		</Dialog>
	);
};
