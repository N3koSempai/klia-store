import {
	Alert,
	Button,
	Chip,
	CircularProgress,
	Stack,
	TextField,
	ToggleButton,
	ToggleButtonGroup,
	Tooltip,
	Typography,
} from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AppDialog } from "../../../components/ui/AppDialog";
import {
	type AppImageEntry,
	useAppImageStore,
} from "../../../store/appImageStore";
import {
	type AppImageVerification,
	extractSha256,
	parseRepoInput,
} from "../../../utils/appImageVerification";

type Mode = "repo" | "hash";

interface Props {
	app: AppImageEntry;
	// Repo que sugieren los metadatos del propio archivo (solo una ayuda).
	suggestedRepo?: string | null;
	onResult?: (result: AppImageVerification) => void;
}

// Verificación a mano cuando el archivo no declara su origen (o se quiere
// comprobar contra otra fuente): el usuario indica un repositorio de GitHub o
// pega el SHA-256 que publica el autor. Va en un modal para que el formulario
// y el aviso de riesgo tengan espacio; el aviso siempre está a la vista porque
// el resultado vale lo que valga la fuente elegida.
export const AppImageManualVerify = ({
	app,
	suggestedRepo,
	onResult,
}: Props) => {
	const { t } = useTranslation();
	const verify = useAppImageStore((s) => s.verify);
	const verifyHash = useAppImageStore((s) => s.verifyHash);
	const busy = useAppImageStore((s) => app.path in s.verifying);
	const [open, setOpen] = useState(false);
	const [mode, setMode] = useState<Mode>("repo");
	const [value, setValue] = useState("");
	const [touched, setTouched] = useState(false);
	// Resultado que no concluyó: el modal sigue abierto para probar otra fuente.
	const [failure, setFailure] = useState<AppImageVerification | null>(null);

	const parsedRepo = mode === "repo" ? parseRepoInput(value) : null;
	const parsedHash = mode === "hash" ? extractSha256(value) : null;
	const valid = mode === "repo" ? parsedRepo !== null : parsedHash !== null;
	const showError = touched && value.trim() !== "" && !valid;

	const close = () => {
		if (busy) return;
		setOpen(false);
		setFailure(null);
	};

	const submit = async () => {
		setTouched(true);
		if (!valid || busy) return;
		setFailure(null);
		const result =
			mode === "repo" && parsedRepo
				? await verify(app, { repo: parsedRepo })
				: await verifyHash(app, parsedHash ?? "");
		onResult?.(result);
		// Verificada o alterada son conclusiones: se cierra y el resultado se ve
		// en la tarjeta. Lo demás (repo inexistente, sin red…) se explica aquí.
		if (result.status === "unverifiable") setFailure(result);
		else setOpen(false);
	};

	return (
		<>
			<Button
				size="small"
				color="neutral"
				onClick={() => setOpen(true)}
				sx={{ textTransform: "none", fontWeight: 600 }}
				aria-haspopup="dialog"
			>
				{t("appImages.verification.manual.toggle")}
			</Button>

			<AppDialog
				open={open}
				onClose={close}
				maxWidth="xs"
				title={t("appImages.verification.manual.toggle")}
				subtitle={app.file_name}
				actions={
					<>
						<Button
							color="neutral"
							onClick={close}
							disabled={busy}
							sx={{ textTransform: "none", fontWeight: 600 }}
						>
							{t("appImages.verification.cancel")}
						</Button>
						<Button
							variant="contained"
							disabled={!valid || busy}
							onClick={() => void submit()}
							startIcon={
								busy ? (
									<CircularProgress size={16} color="inherit" />
								) : undefined
							}
							sx={{ textTransform: "none", fontWeight: 600 }}
						>
							{t("appImages.verification.manual.submit")}
						</Button>
					</>
				}
			>
				<Stack spacing={2}>
					<Alert severity="warning" variant="outlined">
						<Typography variant="body2" sx={{ lineHeight: 1.6 }}>
							{t("appImages.verification.manual.risk")}
						</Typography>
					</Alert>

					<ToggleButtonGroup
						exclusive
						size="small"
						fullWidth
						value={mode}
						disabled={busy}
						onChange={(_e, next: Mode | null) => {
							if (next) {
								setMode(next);
								setValue("");
								setTouched(false);
								setFailure(null);
							}
						}}
					>
						<ToggleButton value="repo" sx={{ textTransform: "none" }}>
							{t("appImages.verification.manual.modeRepo")}
						</ToggleButton>
						<ToggleButton value="hash" sx={{ textTransform: "none" }}>
							{t("appImages.verification.manual.modeHash")}
						</ToggleButton>
					</ToggleButtonGroup>

					{mode === "repo" && suggestedRepo && (
						<Tooltip title={t("appImages.verification.manual.suggestedNote")}>
							<Chip
								size="small"
								variant="outlined"
								label={t("appImages.verification.manual.suggested", {
									repo: suggestedRepo,
								})}
								onClick={() => {
									setValue(suggestedRepo);
									setTouched(true);
									setFailure(null);
								}}
								sx={{ alignSelf: "flex-start", maxWidth: "100%" }}
							/>
						</Tooltip>
					)}

					<TextField
						fullWidth
						autoFocus
						value={value}
						disabled={busy}
						onChange={(e) => {
							setValue(e.target.value);
							setFailure(null);
						}}
						onBlur={() => setTouched(true)}
						onKeyDown={(e) => {
							if (e.key === "Enter") void submit();
						}}
						label={t(
							mode === "repo"
								? "appImages.verification.manual.repoLabel"
								: "appImages.verification.manual.hashLabel",
						)}
						placeholder={t(
							mode === "repo"
								? "appImages.verification.manual.repoPlaceholder"
								: "appImages.verification.manual.hashPlaceholder",
						)}
						error={showError}
						helperText={
							showError
								? t(
										mode === "repo"
											? "appImages.verification.manual.repoInvalid"
											: "appImages.verification.manual.hashInvalid",
									)
								: t(
										mode === "repo"
											? "appImages.verification.manual.repoHelp"
											: "appImages.verification.manual.hashHelp",
									)
						}
						slotProps={{
							htmlInput: {
								spellCheck: false,
								style: { fontFamily: "monospace", fontSize: "0.875rem" },
							},
						}}
					/>

					{failure && (
						<Alert severity="warning">
							{t(
								`appImages.verification.reason.${failure.reason ?? "unknown"}`,
								{
									repo: failure.repo,
								},
							)}
						</Alert>
					)}
				</Stack>
			</AppDialog>
		</>
	);
};
