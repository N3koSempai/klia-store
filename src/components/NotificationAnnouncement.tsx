import AddCircleOutline from "@mui/icons-material/AddCircleOutline";
import DeleteOutline from "@mui/icons-material/DeleteOutline";
import Inventory2Outlined from "@mui/icons-material/Inventory2Outlined";
import LockOutlined from "@mui/icons-material/LockOutlined";
import RateReviewOutlined from "@mui/icons-material/RateReviewOutlined";
import StarBorderRounded from "@mui/icons-material/StarBorderRounded";
import Telegram from "@mui/icons-material/Telegram";
import VerifiedUser from "@mui/icons-material/VerifiedUser";
import ViewModuleOutlined from "@mui/icons-material/ViewModuleOutlined";
import { Box, Button, Divider, Stack, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
	ALTERNATIVETO_URL,
	GITHUB_REPO_URL,
	TELEGRAM_CHANNEL_URL,
} from "../constants/links";
import { lines } from "../theme/tokens";

// Anuncios con diseño propio. Los textos viven en los archivos de idioma, bajo
// `notifications.announcements.<tipo>`.
const FEATURES: Record<string, Array<{ key: string; icon: ReactNode }>> = {
	appimage: [
		{ key: "browse", icon: <ViewModuleOutlined fontSize="small" /> },
		{ key: "verify", icon: <VerifiedUser fontSize="small" /> },
		{ key: "install", icon: <AddCircleOutline fontSize="small" /> },
		{ key: "uninstall", icon: <DeleteOutline fontSize="small" /> },
	],
};

// "dialog": ventana con cabecera centrada y dos columnas. "compact": dentro de
// la campanita (400 px), donde el título ya está arriba y todo va en una columna.
export type AnnouncementVariant = "dialog" | "compact";

const openLink = async (event: React.MouseEvent, url: string) => {
	// Dentro de la campanita el clic no debe plegar ni desplegar la notificación.
	event.stopPropagation();
	try {
		await openUrl(url);
	} catch (error) {
		console.error("Error opening link:", error);
	}
};

const IconBadge = ({
	children,
	size,
}: {
	children: ReactNode;
	size: number;
}) => (
	<Box
		sx={{
			width: size,
			height: size,
			flexShrink: 0,
			borderRadius: size > 48 ? "50%" : 2,
			display: "flex",
			alignItems: "center",
			justifyContent: "center",
			color: "primary.main",
			backgroundColor: (theme) => alpha(theme.palette.primary.main, 0.12),
			border: (theme) => `1px solid ${alpha(theme.palette.primary.main, 0.3)}`,
		}}
	>
		{children}
	</Box>
);

const SupportButton = ({
	icon,
	label,
	url,
	stacked,
}: {
	icon: ReactNode;
	label: string;
	url: string;
	stacked: boolean;
}) => (
	<Button
		variant="outlined"
		color="neutral"
		onClick={(event) => void openLink(event, url)}
		sx={{
			display: "flex",
			flexDirection: stacked ? "column" : "row",
			alignItems: "center",
			justifyContent: "center",
			gap: stacked ? 0.5 : 1,
			py: 1.25,
			px: 1.5,
			textTransform: "none",
			fontWeight: 500,
			fontSize: "0.8125rem",
			lineHeight: 1.3,
			textAlign: "center",
			borderColor: lines.default,
			color: "text.secondary",
			"&:hover": { color: "text.primary" },
		}}
	>
		{icon}
		{label}
	</Button>
);

export const announcementTitleKey = (kind: string) =>
	`notifications.announcements.${kind}.title`;

// Anuncio de una función nueva. De arriba abajo: qué es (centrado), qué se
// puede hacer (tarjetas alineadas en cuadrícula), un agradecimiento (centrado) y,
// mucho más discretas, tres formas de apoyar el proyecto.
export const NotificationAnnouncement = ({
	kind,
	variant = "dialog",
}: {
	kind: string;
	variant?: AnnouncementVariant;
}) => {
	const { t } = useTranslation();
	const base = `notifications.announcements.${kind}`;
	const wide = variant === "dialog";

	return (
		<Stack spacing={3} sx={{ width: "100%" }}>
			{wide ? (
				<Stack alignItems="center" spacing={1.5} sx={{ textAlign: "center" }}>
					<IconBadge size={64}>
						<Inventory2Outlined sx={{ fontSize: 32 }} />
					</IconBadge>
					<Typography
						component="h2"
						sx={{ fontSize: "1.25rem", fontWeight: 700, lineHeight: 1.3 }}
					>
						{t(`${base}.title`)}
					</Typography>
					<Typography
						variant="body2"
						color="text.secondary"
						sx={{ maxWidth: 440, lineHeight: 1.6 }}
					>
						{t(`${base}.intro`)}
					</Typography>
				</Stack>
			) : (
				<Typography
					variant="body2"
					color="text.secondary"
					sx={{ lineHeight: 1.6 }}
				>
					{t(`${base}.intro`)}
				</Typography>
			)}

			<Box
				sx={{
					display: "grid",
					gridTemplateColumns: wide ? "repeat(2, 1fr)" : "1fr",
					gap: wide ? 2 : 1.5,
				}}
			>
				{(FEATURES[kind] ?? []).map(({ key, icon }) => (
					<Box
						key={key}
						sx={{
							display: "flex",
							flexDirection: wide ? "column" : "row",
							alignItems: "flex-start",
							gap: 1.5,
							// En la campanita van como filas simples, sin tarjeta, para que
							// el anuncio no sea larguísimo.
							...(wide
								? {
										p: 2,
										borderRadius: 3,
										border: `1px solid ${lines.default}`,
										backgroundColor: lines.subtle,
									}
								: {}),
						}}
					>
						<IconBadge size={36}>{icon}</IconBadge>
						<Box>
							<Typography
								sx={{ fontSize: "0.875rem", fontWeight: 600, lineHeight: 1.4 }}
							>
								{t(`${base}.features.${key}.title`)}
							</Typography>
							<Typography
								color="text.secondary"
								sx={{ fontSize: "0.8125rem", lineHeight: 1.6, mt: 0.5 }}
							>
								{t(`${base}.features.${key}.text`)}
							</Typography>
						</Box>
					</Box>
				))}
			</Box>

			<Divider sx={{ borderColor: lines.subtle }} />

			<Stack alignItems="center" spacing={0.5} sx={{ textAlign: "center" }}>
				<Typography sx={{ fontSize: "0.875rem", fontWeight: 600 }}>
					{t(`${base}.thanks`)}
				</Typography>
				<Typography
					color="text.secondary"
					sx={{
						display: "flex",
						alignItems: "center",
						gap: 0.5,
						fontSize: "0.8125rem",
					}}
				>
					<LockOutlined sx={{ fontSize: 14 }} />
					{t(`${base}.noTracking`)}
				</Typography>
			</Stack>

			<Stack alignItems="center" spacing={1.5} sx={{ textAlign: "center" }}>
				<Box>
					<Typography
						color="text.secondary"
						sx={{ fontSize: "0.8125rem", fontWeight: 600 }}
					>
						{t(`${base}.supportTitle`)}
					</Typography>
					<Typography
						color="text.secondary"
						sx={{ fontSize: "0.75rem", lineHeight: 1.6, opacity: 0.8 }}
					>
						{t(`${base}.supportText`)}
					</Typography>
				</Box>
				<Box
					sx={{
						display: "grid",
						width: "100%",
						gridTemplateColumns: "repeat(3, 1fr)",
						gap: 1,
					}}
				>
					<SupportButton
						stacked
						icon={<Telegram fontSize="small" />}
						label={t(`${base}.telegram`)}
						url={TELEGRAM_CHANNEL_URL}
					/>
					<SupportButton
						stacked
						icon={<RateReviewOutlined fontSize="small" />}
						label={t(`${base}.review`)}
						url={ALTERNATIVETO_URL}
					/>
					<SupportButton
						stacked
						icon={<StarBorderRounded fontSize="small" />}
						label={t(`${base}.star`)}
						url={GITHUB_REPO_URL}
					/>
				</Box>
			</Stack>
		</Stack>
	);
};
