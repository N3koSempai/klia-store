import GppBad from "@mui/icons-material/GppBad";
import GppMaybe from "@mui/icons-material/GppMaybe";
import VerifiedUser from "@mui/icons-material/VerifiedUser";
import { Box, Button, CircularProgress, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppDialog } from "../../../components/ui/AppDialog";
import {
	type AppImageEntry,
	useAppImageStore,
} from "../../../store/appImageStore";
import { status } from "../../../theme/tokens";
import {
	type AppImageVerification,
	isManual,
	validVerification,
} from "../../../utils/appImageVerification";
import { AppImageManualVerify } from "./AppImageManualVerify";

// Tras verificar con éxito se abre sola, como en la actualización de Flatpak:
// el usuario alcanza a ver el resultado antes.
const AUTO_OPEN_DELAY_MS = 1500;

type Phase = "prompt" | "verifying" | "result";

interface Props {
	app: AppImageEntry | null;
	name: string;
	suggestedRepo?: string | null;
	// Qué se hará si el usuario sigue: abrir la app o añadirla al menú. Una app
	// del menú se abre sin pasar por Klia Store, así que se verifica antes.
	intent?: "launch" | "install";
	onClose: () => void;
	onLaunch: (path: string) => void;
}

const TONES = {
	verified: { color: status.success, Icon: VerifiedUser },
	unverifiable: { color: status.warning, Icon: GppMaybe },
	mismatch: { color: status.danger, Icon: GppBad },
	unchecked: { color: status.warning, Icon: GppMaybe },
} as const;

const TRANSIENT = [
	"network",
	"rate_limited",
	"github_error",
	"bad_response",
	"file_unreadable",
	"unknown",
];

export const AppImageVerifyDialog = ({
	app,
	name,
	suggestedRepo,
	intent = "launch",
	onClose,
	onLaunch,
}: Props) => {
	const { t } = useTranslation();
	const verify = useAppImageStore((s) => s.verify);
	const stored = useAppImageStore((s) =>
		app ? validVerification(s.verification[app.path], app) : undefined,
	);
	const [phase, setPhase] = useState<Phase>("prompt");
	const [result, setResult] = useState<AppImageVerification | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

	// Al abrirse con otra app se parte de lo que ya se sabía de ella: si antes no
	// se pudo verificar o salió alterada, se muestra eso directamente.
	const path = app?.path;
	// biome-ignore lint/correctness/useExhaustiveDependencies: solo al cambiar de app
	useEffect(() => {
		if (!path) return;
		setResult(stored ?? null);
		setPhase(stored ? "result" : "prompt");
	}, [path]);

	useEffect(
		() => () => {
			if (timer.current) clearTimeout(timer.current);
		},
		[],
	);

	if (!app) return null;

	const handleVerify = async () => {
		setPhase("verifying");
		const final = await verify(app);
		showResult(final);
	};

	// Resultado de la verificación automática o de la manual.
	const showResult = (final: AppImageVerification) => {
		setResult(final);
		setPhase("result");
		if (final.status === "verified") {
			if (timer.current) clearTimeout(timer.current);
			timer.current = setTimeout(() => onLaunch(app.path), AUTO_OPEN_DELAY_MS);
		}
	};

	const handleOpen = () => onLaunch(app.path);

	const view =
		phase === "result" && result
			? result.status
			: phase === "verifying"
				? "verifying"
				: "unchecked";
	const tone =
		view === "verifying" ? { color: status.info, Icon: GppMaybe } : TONES[view];
	const reasonKey = result?.reason ?? "unknown";
	const values = { name, repo: result?.repo, tag: result?.tag };

	const title =
		view === "verifying"
			? t("appImages.verification.titleVerifying", values)
			: view === "verified"
				? t("appImages.verification.titleVerified")
				: view === "mismatch"
					? t("appImages.verification.titleMismatch")
					: view === "unverifiable"
						? t("appImages.verification.titleUnverifiable")
						: t("appImages.verification.titleUnchecked");

	// Si la fuente la puso el usuario, el texto lo dice y recuerda de quién
	// depende el resultado.
	const byHash = stored?.source === "hash";
	const text =
		view === "verifying"
			? t("appImages.verification.textVerifying")
			: view === "verified"
				? t(
						byHash
							? "appImages.verification.textVerifiedHash"
							: "appImages.verification.textVerified",
						values,
					)
				: view === "mismatch"
					? t(
							byHash
								? "appImages.verification.textMismatchHash"
								: "appImages.verification.textMismatch",
							values,
						)
					: view === "unverifiable"
						? t(`appImages.verification.reason.${reasonKey}`, values)
						: t("appImages.verification.textUnchecked", values);
	const manualNote =
		phase === "result" && isManual(stored)
			? t(
					byHash
						? "appImages.verification.manualHashNote"
						: "appImages.verification.manualRepoNote",
					values,
				)
			: null;

	const verifyLabel =
		phase === "result"
			? t("appImages.verification.verifyAgain")
			: t("appImages.verification.verify");

	const riskButton = (
		variant: "outlined" | "contained",
		color: "warning" | "error",
	) => (
		<Button
			variant={variant}
			color={color}
			onClick={handleOpen}
			sx={{ textTransform: "none", fontWeight: 600 }}
		>
			{view === "unchecked" || view === "mismatch"
				? intent === "install"
					? t("appImages.install.addAtRisk")
					: t("appImages.verification.openAtRisk")
				: intent === "install"
					? t("appImages.install.addAnyway")
					: t("appImages.verification.openAnyway")}
		</Button>
	);

	const cancelButton = (primary: boolean) => (
		<Button
			variant={primary ? "contained" : "text"}
			color={primary ? "primary" : "neutral"}
			onClick={onClose}
			sx={{ textTransform: "none", fontWeight: 600 }}
		>
			{t("appImages.verification.cancel")}
		</Button>
	);

	const verifyButton = (
		<Button
			variant="contained"
			onClick={handleVerify}
			sx={{ textTransform: "none", fontWeight: 600 }}
		>
			{verifyLabel}
		</Button>
	);

	// Lo que avanza va al final; con una app alterada se invierte el peso para
	// desalentar abrirla (cancelar es el botón lleno).
	let actions: React.ReactNode = null;
	if (view === "unchecked") {
		actions = (
			<>
				{cancelButton(false)}
				{riskButton("outlined", "warning")}
				{verifyButton}
			</>
		);
	} else if (view === "unverifiable") {
		const retryable = TRANSIENT.includes(result?.reason ?? "");
		actions = (
			<>
				{cancelButton(false)}
				{retryable ? (
					<>
						{riskButton("outlined", "warning")}
						{verifyButton}
					</>
				) : (
					riskButton("contained", "warning")
				)}
			</>
		);
	} else if (view === "mismatch") {
		actions = (
			<>
				{riskButton("outlined", "error")}
				{cancelButton(true)}
			</>
		);
	} else if (view === "verified") {
		actions = (
			<Button
				variant="contained"
				onClick={handleOpen}
				sx={{ textTransform: "none", fontWeight: 600 }}
			>
				{intent === "install"
					? t("appImages.install.addToMenu")
					: t("appImages.launch")}
			</Button>
		);
	}

	return (
		<AppDialog
			open
			onClose={view === "verifying" ? undefined : onClose}
			maxWidth="xs"
			actions={actions}
		>
			<Box
				sx={{
					display: "flex",
					flexDirection: "column",
					alignItems: "center",
					textAlign: "center",
					gap: 2,
					py: 2,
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
						color: tone.color,
						backgroundColor: alpha(tone.color, 0.12),
						border: `1px solid ${alpha(tone.color, 0.4)}`,
					}}
				>
					{view === "verifying" ? (
						<CircularProgress size={40} sx={{ color: status.info }} />
					) : (
						<tone.Icon sx={{ fontSize: 44 }} />
					)}
				</Box>
				<Typography variant="h6" fontWeight="bold" sx={{ color: tone.color }}>
					{title}
				</Typography>
				<Typography
					variant="body2"
					color="text.secondary"
					sx={{ lineHeight: 1.6, maxWidth: 360 }}
				>
					{text}
				</Typography>
				{manualNote && (
					<Typography
						variant="caption"
						color="text.secondary"
						sx={{ lineHeight: 1.6, maxWidth: 360 }}
					>
						{manualNote}
					</Typography>
				)}
				{(view === "unchecked" ||
					view === "mismatch" ||
					(view === "unverifiable" &&
						!TRANSIENT.includes(result?.reason ?? ""))) && (
					<Box sx={{ width: "100%" }}>
						<AppImageManualVerify
							app={app}
							suggestedRepo={suggestedRepo}
							onResult={showResult}
						/>
					</Box>
				)}
			</Box>
		</AppDialog>
	);
};
