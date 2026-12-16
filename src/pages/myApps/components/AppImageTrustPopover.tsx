import ContentCopy from "@mui/icons-material/ContentCopy";
import GppBad from "@mui/icons-material/GppBad";
import GppMaybe from "@mui/icons-material/GppMaybe";
import VerifiedUser from "@mui/icons-material/VerifiedUser";
import {
	Box,
	Button,
	Divider,
	IconButton,
	Popover,
	Stack,
	Tooltip,
	Typography,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { AppImageEntry } from "../../../store/appImageStore";
import { lines, status } from "../../../theme/tokens";
import {
	isManual,
	type StoredVerification,
} from "../../../utils/appImageVerification";
import { AppImageManualVerify } from "./AppImageManualVerify";

export type Trust =
	| "verified"
	| "unverifiable"
	| "mismatch"
	| "unchecked"
	| "verifying";

const TONES = {
	verified: { color: status.success, Icon: VerifiedUser },
	unverifiable: { color: status.warning, Icon: GppMaybe },
	mismatch: { color: status.danger, Icon: GppBad },
	unchecked: { color: status.warning, Icon: GppMaybe },
	verifying: { color: status.info, Icon: GppMaybe },
} as const;

const RETRYABLE = [
	"network",
	"rate_limited",
	"github_error",
	"bad_response",
	"file_unreadable",
	"unknown",
];

interface Props {
	anchorEl: HTMLElement | null;
	onClose: () => void;
	trust: Trust;
	// Resultado vigente (null si aún no se verificó).
	verification: StoredVerification | null;
	name: string;
	app: AppImageEntry;
	suggestedRepo?: string | null;
	onVerify: () => void;
}

const Detail = ({
	label,
	value,
	copyable,
}: {
	label: string;
	value: string;
	copyable?: boolean;
}) => {
	const { t } = useTranslation();
	const [copied, setCopied] = useState(false);
	return (
		<Box>
			<Typography
				variant="caption"
				color="text.secondary"
				sx={{ display: "block", lineHeight: 1.6 }}
			>
				{label}
			</Typography>
			<Stack direction="row" alignItems="flex-start" spacing={0.5}>
				<Typography
					variant="caption"
					sx={{
						fontFamily: "monospace",
						wordBreak: "break-all",
						flexGrow: 1,
						lineHeight: 1.6,
					}}
				>
					{value}
				</Typography>
				{copyable && (
					<Tooltip
						title={
							copied
								? t("appImages.verification.details.copied")
								: t("appImages.verification.details.copy")
						}
					>
						<IconButton
							size="small"
							aria-label={t("appImages.verification.details.copy")}
							onClick={() => {
								void navigator.clipboard.writeText(value);
								setCopied(true);
								setTimeout(() => setCopied(false), 1500);
							}}
							sx={{ color: "text.secondary", p: 0.25 }}
						>
							<ContentCopy sx={{ fontSize: 14 }} />
						</IconButton>
					</Tooltip>
				)}
			</Stack>
		</Box>
	);
};

// Desplegable del badge de confianza: explica por qué la app tiene ese estado
// y qué datos se usaron, y permite (re)verificar.
export const AppImageTrustPopover = ({
	anchorEl,
	onClose,
	trust,
	verification,
	name,
	app,
	suggestedRepo,
	onVerify,
}: Props) => {
	const { t } = useTranslation();
	const { color, Icon } = TONES[trust];
	const values = { name, repo: verification?.repo, tag: verification?.tag };

	const title =
		trust === "verified"
			? t("appImages.verification.titleVerified")
			: trust === "mismatch"
				? t("appImages.verification.titleMismatch")
				: trust === "unverifiable"
					? t("appImages.verification.titleUnverifiable")
					: trust === "verifying"
						? t("appImages.verification.status.verifying")
						: t("appImages.verification.titleUnchecked");

	const source = verification?.source;
	const byHash = source === "hash";
	const text =
		trust === "verified"
			? t(
					byHash
						? "appImages.verification.textVerifiedHash"
						: "appImages.verification.textVerified",
					values,
				)
			: trust === "mismatch"
				? t(
						byHash
							? "appImages.verification.textMismatchHash"
							: "appImages.verification.textMismatch",
						values,
					)
				: trust === "unverifiable"
					? t(
							`appImages.verification.reason.${verification?.reason ?? "unknown"}`,
							values,
						)
					: trust === "verifying"
						? t("appImages.verification.textVerifying")
						: t("appImages.verification.textUnchecked", values);

	// Cuando la fuente la puso el usuario se recuerda de quién depende el
	// resultado (también si salió alterada o no concluyente).
	const manualNote =
		isManual(verification) && trust !== "verifying"
			? t(
					byHash
						? "appImages.verification.manualHashNote"
						: "appImages.verification.manualRepoNote",
					values,
				)
			: null;

	// Verificar tiene sentido salvo que ya esté verificada o en curso; para un
	// "no verificable" sin origen no cambiaría nada volver a intentarlo.
	const canVerify =
		trust === "unchecked" ||
		trust === "mismatch" ||
		(trust === "unverifiable" &&
			RETRYABLE.includes(verification?.reason ?? ""));

	return (
		<Popover
			open={anchorEl !== null}
			anchorEl={anchorEl}
			onClose={onClose}
			anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
			transformOrigin={{ vertical: "top", horizontal: "center" }}
			slotProps={{
				paper: {
					sx: {
						width: 340,
						maxWidth: "calc(100vw - 32px)",
						p: 2,
						borderRadius: 3,
						border: `1px solid ${lines.default}`,
					},
				},
			}}
		>
			<Stack spacing={1.5}>
				<Stack direction="row" alignItems="center" spacing={1.5}>
					<Box
						sx={{
							width: 32,
							height: 32,
							flexShrink: 0,
							borderRadius: "50%",
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
							color,
							backgroundColor: alpha(color, 0.12),
							border: `1px solid ${alpha(color, 0.4)}`,
						}}
					>
						<Icon sx={{ fontSize: 18 }} />
					</Box>
					<Typography fontWeight="bold" sx={{ color }}>
						{title}
					</Typography>
				</Stack>

				<Typography
					variant="body2"
					color="text.secondary"
					sx={{ lineHeight: 1.6 }}
				>
					{text}
				</Typography>

				{manualNote && (
					<Typography
						variant="caption"
						color="text.secondary"
						sx={{ lineHeight: 1.6 }}
					>
						{manualNote}
					</Typography>
				)}

				<Divider sx={{ borderColor: lines.subtle }} />

				<Stack spacing={1}>
					<Detail
						label={t("appImages.verification.details.file")}
						value={app.file_name}
					/>
					{verification?.repo && (
						<Detail
							label={t("appImages.verification.details.source")}
							value={`github.com/${verification.repo}`}
						/>
					)}
					{verification?.tag && (
						<Detail
							label={t("appImages.verification.details.release")}
							value={verification.tag}
						/>
					)}
					{verification?.sha256 && (
						<Detail label="SHA-256" value={verification.sha256} copyable />
					)}
				</Stack>

				{trust !== "verified" && trust !== "verifying" && (
					<AppImageManualVerify
						app={app}
						suggestedRepo={suggestedRepo}
						onResult={() => undefined}
					/>
				)}

				{canVerify && (
					<Button
						variant="contained"
						size="small"
						onClick={() => {
							onClose();
							onVerify();
						}}
						sx={{
							textTransform: "none",
							fontWeight: 600,
							alignSelf: "flex-end",
						}}
					>
						{verification
							? t("appImages.verification.verifyAgain")
							: t("appImages.verification.verify")}
					</Button>
				)}
			</Stack>
		</Popover>
	);
};
