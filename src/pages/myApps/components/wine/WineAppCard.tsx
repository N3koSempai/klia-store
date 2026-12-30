import DeleteOutline from "@mui/icons-material/DeleteOutline";
import PlayArrow from "@mui/icons-material/PlayArrow";
import Settings from "@mui/icons-material/Settings";
import {
	Avatar,
	alpha,
	Box,
	Button,
	Card,
	CardContent,
	Chip,
	CircularProgress,
	IconButton,
	Stack,
	Tooltip,
	Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import { useWineStore, type WineApp } from "../../../../store/wineStore";
import { lines, neutral } from "../../../../theme/tokens";
import { baseName } from "../../../../utils/wine";

interface Props {
	app: WineApp;
	launching: boolean;
	onLaunch: (app: WineApp) => void;
	onSettings: (app: WineApp) => void;
	onRemove: (app: WineApp) => void;
}

export const WineAppCard = ({
	app,
	launching,
	onLaunch,
	onSettings,
	onRemove,
}: Props) => {
	const { t } = useTranslation();
	const dxvk = useWineStore((s) => s.extras[app.prefix]?.dxvk);

	return (
		<Card
			elevation={0}
			sx={{
				position: "relative",
				borderRadius: 4,
				backgroundColor: "background.paper",
				border: "1px solid",
				borderColor: lines.default,
				transition: "all 0.3s ease-in-out",
				"&:hover": {
					transform: "translateY(-5px)",
					borderColor: "primary.main",
					boxShadow: "0 8px 24px -4px rgba(0,0,0,0.6)",
				},
			}}
		>
			<Box sx={{ position: "absolute", top: 12, right: 12 }}>
				<Tooltip title={t("wine.remove.confirm")}>
					<IconButton
						onClick={() => onRemove(app)}
						size="small"
						aria-label={t("wine.remove.confirm")}
						sx={{
							color: "error.main",
							backgroundColor: (theme) => alpha(theme.palette.error.main, 0.12),
							border: (theme) =>
								`1px solid ${alpha(theme.palette.error.main, 0.4)}`,
						}}
					>
						<DeleteOutline fontSize="small" />
					</IconButton>
				</Tooltip>
			</Box>
			<CardContent
				sx={{
					p: 3,
					display: "flex",
					flexDirection: "column",
					alignItems: "center",
					gap: 1.5,
				}}
			>
				<Avatar
					variant="rounded"
					sx={{
						width: 72,
						height: 72,
						mt: 1,
						bgcolor: lines.subtle,
						color: "text.secondary",
						fontSize: "1.75rem",
						fontWeight: 700,
					}}
				>
					{app.name.charAt(0).toUpperCase()}
				</Avatar>
				<Typography
					variant="h6"
					component="h2"
					fontWeight="bold"
					align="center"
					noWrap
					sx={{ fontSize: "1rem", width: "100%" }}
				>
					{app.name}
				</Typography>
				<Stack direction="row" spacing={1}>
					<Chip
						label="Wine"
						size="small"
						variant="outlined"
						sx={{ color: "text.secondary", borderColor: lines.default }}
					/>
					{dxvk && (
						<Chip
							label={`DXVK ${dxvk}`}
							size="small"
							sx={{ color: "info.main", fontWeight: 600 }}
						/>
					)}
				</Stack>
				<Tooltip title={app.target}>
					<Typography
						variant="caption"
						noWrap
						sx={{
							width: "100%",
							textAlign: "center",
							fontFamily: "monospace",
							color: "text.secondary",
							opacity: 0.6,
						}}
					>
						{baseName(app.target)}
					</Typography>
				</Tooltip>
				<Stack
					direction="row"
					spacing={1}
					sx={{ width: "100%", pt: 1, borderTop: `1px solid ${lines.subtle}` }}
				>
					<Button
						onClick={() => onLaunch(app)}
						variant="contained"
						size="small"
						fullWidth
						disabled={launching}
						startIcon={
							launching ? (
								<CircularProgress size={16} color="inherit" />
							) : (
								<PlayArrow />
							)
						}
						sx={{ color: neutral[1000], fontWeight: 600 }}
					>
						{t("wine.launch")}
					</Button>
					<Button
						onClick={() => onSettings(app)}
						variant="outlined"
						color="neutral"
						size="small"
						fullWidth
						startIcon={<Settings />}
						sx={{ fontWeight: 600 }}
					>
						{t("wine.settings.button")}
					</Button>
				</Stack>
			</CardContent>
		</Card>
	);
};
