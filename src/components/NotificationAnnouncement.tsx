import GitHubIcon from "@mui/icons-material/GitHub";
import RateReviewOutlined from "@mui/icons-material/RateReviewOutlined";
import StarBorderRounded from "@mui/icons-material/StarBorderRounded";
import Telegram from "@mui/icons-material/Telegram";
import { Box, Button, Divider, Stack, Typography } from "@mui/material";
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
const FEATURES: Record<string, string[]> = {
	appimage: ["browse", "verify", "install", "uninstall"],
};

const openLink = async (event: React.MouseEvent, url: string) => {
	// Dentro de la campanita el clic no debe plegar ni desplegar la notificación.
	event.stopPropagation();
	try {
		await openUrl(url);
	} catch (error) {
		console.error("Error opening link:", error);
	}
};

const SupportButton = ({
	icon,
	label,
	url,
}: {
	icon: ReactNode;
	label: string;
	url: string;
}) => (
	<Button
		size="small"
		variant="outlined"
		color="neutral"
		startIcon={icon}
		onClick={(event) => void openLink(event, url)}
		sx={{
			textTransform: "none",
			fontWeight: 500,
			borderColor: lines.default,
			color: "text.secondary",
			"&:hover": { color: "text.primary" },
		}}
	>
		{label}
	</Button>
);

export const announcementTitleKey = (kind: string) =>
	`notifications.announcements.${kind}.title`;

// Anuncio de una función nueva: qué es, qué se puede hacer, un agradecimiento
// y, mucho más discretas, tres formas de apoyar el proyecto.
export const NotificationAnnouncement = ({ kind }: { kind: string }) => {
	const { t } = useTranslation();
	const base = `notifications.announcements.${kind}`;

	return (
		<Stack spacing={2}>
			<Typography
				variant="body2"
				color="text.secondary"
				sx={{ lineHeight: 1.6 }}
			>
				{t(`${base}.intro`)}
			</Typography>

			<Box component="ul" sx={{ m: 0, pl: 2.5 }}>
				{(FEATURES[kind] ?? []).map((feature) => (
					<Typography
						key={feature}
						component="li"
						variant="body2"
						sx={{ lineHeight: 1.7, "&::marker": { color: "primary.main" } }}
					>
						{t(`${base}.features.${feature}`)}
					</Typography>
				))}
			</Box>

			<Divider sx={{ borderColor: lines.subtle }} />

			<Stack spacing={1.5}>
				<Typography
					variant="body2"
					color="text.secondary"
					sx={{ lineHeight: 1.6 }}
				>
					{t(`${base}.thanks`)}{" "}
					<Box component="span" sx={{ color: "text.primary", fontWeight: 600 }}>
						{t(`${base}.noTracking`)}
					</Box>
				</Typography>

				<Typography
					variant="caption"
					color="text.secondary"
					sx={{ opacity: 0.8 }}
				>
					{t(`${base}.supportIntro`)}
				</Typography>
				<Stack direction="row" flexWrap="wrap" gap={1}>
					<SupportButton
						icon={<Telegram fontSize="small" />}
						label={t(`${base}.telegram`)}
						url={TELEGRAM_CHANNEL_URL}
					/>
					<SupportButton
						icon={<RateReviewOutlined fontSize="small" />}
						label={t(`${base}.review`)}
						url={ALTERNATIVETO_URL}
					/>
					<SupportButton
						icon={<StarBorderRounded fontSize="small" />}
						label={t(`${base}.star`)}
						url={GITHUB_REPO_URL}
					/>
				</Stack>
				<Typography
					variant="caption"
					color="text.secondary"
					sx={{ display: "flex", alignItems: "center", gap: 0.5, opacity: 0.6 }}
				>
					<GitHubIcon sx={{ fontSize: 12 }} />
					{t(`${base}.reviewHelp`)}
				</Typography>
			</Stack>
		</Stack>
	);
};
