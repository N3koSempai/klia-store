import ExpandMore from "@mui/icons-material/ExpandMore";
import {
	Alert,
	Box,
	Button,
	Chip,
	CircularProgress,
	Collapse,
	Stack,
	TextField,
	ToggleButton,
	ToggleButtonGroup,
	Tooltip,
	Typography,
} from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
	type AppImageEntry,
	useAppImageStore,
} from "../../../store/appImageStore";
import { lines } from "../../../theme/tokens";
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
// pega el SHA-256 que publica el autor. El aviso de riesgo va siempre visible
// al desplegarla, porque el resultado vale lo que valga la fuente elegida.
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

	const parsedRepo = mode === "repo" ? parseRepoInput(value) : null;
	const parsedHash = mode === "hash" ? extractSha256(value) : null;
	const valid = mode === "repo" ? parsedRepo !== null : parsedHash !== null;
	const showError = touched && value.trim() !== "" && !valid;

	const submit = async () => {
		setTouched(true);
		if (!valid || busy) return;
		const result =
			mode === "repo" && parsedRepo
				? await verify(app, { repo: parsedRepo })
				: await verifyHash(app, parsedHash ?? "");
		onResult?.(result);
	};

	return (
		<Box>
			<Button
				size="small"
				color="neutral"
				onClick={() => setOpen((v) => !v)}
				endIcon={
					<ExpandMore
						sx={{
							transform: open ? "rotate(180deg)" : "none",
							transition: "transform 0.2s",
						}}
					/>
				}
				sx={{ textTransform: "none", fontWeight: 600 }}
				aria-expanded={open}
			>
				{t("appImages.verification.manual.toggle")}
			</Button>
			<Collapse in={open} unmountOnExit>
				<Stack
					spacing={1.5}
					sx={{
						mt: 1,
						p: 1.5,
						borderRadius: 2,
						border: `1px solid ${lines.default}`,
						textAlign: "left",
					}}
				>
					<Alert severity="warning" variant="outlined" sx={{ py: 0.5 }}>
						<Typography variant="caption" sx={{ lineHeight: 1.6 }}>
							{t("appImages.verification.manual.risk")}
						</Typography>
					</Alert>

					<ToggleButtonGroup
						exclusive
						size="small"
						fullWidth
						value={mode}
						onChange={(_e, next: Mode | null) => {
							if (next) {
								setMode(next);
								setValue("");
								setTouched(false);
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
								}}
								sx={{ alignSelf: "flex-start", maxWidth: "100%" }}
							/>
						</Tooltip>
					)}

					<TextField
						size="small"
						fullWidth
						value={value}
						onChange={(e) => setValue(e.target.value)}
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
								style: { fontFamily: "monospace", fontSize: "0.8125rem" },
							},
						}}
					/>

					<Button
						variant="contained"
						size="small"
						disabled={!valid || busy}
						onClick={() => void submit()}
						startIcon={
							busy ? <CircularProgress size={14} color="inherit" /> : undefined
						}
						sx={{
							textTransform: "none",
							fontWeight: 600,
							alignSelf: "flex-end",
						}}
					>
						{t("appImages.verification.manual.submit")}
					</Button>
				</Stack>
			</Collapse>
		</Box>
	);
};
