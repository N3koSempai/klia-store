import DeleteOutline from "@mui/icons-material/DeleteOutline";
import Description from "@mui/icons-material/Description";
import Extension from "@mui/icons-material/Extension";
import GitHubIcon from "@mui/icons-material/GitHub";
import Person from "@mui/icons-material/Person";
import Update from "@mui/icons-material/Update";
import {
	Avatar,
	Box,
	Button,
	Card,
	CardContent,
	IconButton,
	Stack,
	Tooltip,
	Typography,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import { memo, useState } from "react";
import { useTranslation } from "react-i18next";
import { CachedImage } from "../../../components/CachedImage";
import { ExtensionsPopover } from "../../../components/ExtensionsPopover";
import { OFF_FLATHUB_APPS } from "../../../data/offFlathubApps";
import type { InstalledAppInfo } from "../../../store/installedAppsStore";
import { hues, lines, neutral } from "../../../theme/tokens";
import { type DebUpdateStatus, originHost } from "../../../utils/debUpdates";
import { DebAppIcon } from "./DebAppIcon";

interface InstalledAppCardProps {
	app: InstalledAppInfo;
	hasUpdate: boolean;
	isUpdating: boolean;
	isUninstalling: boolean;
	cardHeight: number;
	onUpdate: () => void;
	onUninstall: () => void;
	onShowReleaseNotes: () => void;
	onDeveloperClick?: (
		developerId: string,
		developerName: string,
		appId: string,
	) => void;
	// "deb" renders a placeholder icon and hides the flatpak-only actions
	// (extensions, release notes).
	mode?: "flatpak" | "deb";
	// Solo modo deb; ausente mientras se comprueba.
	debStatus?: DebUpdateStatus;
}

const InstalledAppCardComponent = ({
	app,
	hasUpdate,
	isUpdating,
	isUninstalling,
	cardHeight,
	onUpdate,
	onUninstall,
	onShowReleaseNotes,
	onDeveloperClick,
	mode = "flatpak",
	debStatus,
}: InstalledAppCardProps) => {
	const { t } = useTranslation();
	const [extensionsAnchorEl, setExtensionsAnchorEl] =
		useState<HTMLElement | null>(null);

	const handleExtensionsClick = (event: React.MouseEvent<HTMLElement>) => {
		setExtensionsAnchorEl(event.currentTarget);
	};

	const handleExtensionsClose = () => {
		setExtensionsAnchorEl(null);
	};

	return (
		<Card
			elevation={0}
			sx={{
				height: cardHeight,
				display: "flex",
				flexDirection: "column",
				position: "relative",
				borderRadius: 4,
				backgroundColor: "background.paper",
				border: "1px solid",
				borderColor: lines.default,
				transition: "all 0.3s ease-in-out",
				willChange: "transform, box-shadow, border-color",
				"&:hover": {
					transform: "translateY(-5px)",
					borderColor: "primary.main",
					boxShadow: "0 8px 24px -4px rgba(0,0,0,0.6)",
					zIndex: 1,
				},
			}}
		>
			{/* Esquina izquierda: acción informativa (notas de versión). */}
			{hasUpdate && mode === "flatpak" && (
				<Box sx={{ position: "absolute", top: 12, left: 12, zIndex: 10 }}>
					<Tooltip title={t("appDetails.releaseNotes")}>
						<IconButton
							onClick={onShowReleaseNotes}
							size="small"
							sx={{
								color: "text.secondary",
								border: `1px solid ${lines.default}`,
								"&:hover": {
									color: "info.main",
									backgroundColor: "rgba(88, 166, 255, 0.1)",
									borderColor: "info.main",
								},
							}}
						>
							<Description fontSize="small" />
						</IconButton>
					</Tooltip>
				</Box>
			)}

			{/* Esquina derecha: acciones que modifican la app (extensiones y
			    eliminar). Repartir los botones en ambas esquinas evita que choquen
			    con el radio del card. */}
			<Stack
				direction="row"
				spacing={1}
				sx={{ position: "absolute", top: 12, right: 12, zIndex: 10 }}
			>
				{/* Botón para instalar/desinstalar extensiones */}
				{mode === "flatpak" && (
					<Tooltip title={t("extensions.title")}>
						<IconButton
							onClick={handleExtensionsClick}
							size="small"
							sx={{
								color: "text.secondary",
								border: `1px solid ${lines.default}`,
								"&:hover": {
									color: hues.gold,
									backgroundColor: "rgba(255, 215, 0, 0.1)",
									borderColor: hues.gold,
								},
							}}
						>
							<Extension fontSize="small" />
						</IconButton>
					</Tooltip>
				)}

				{/* Botón de Eliminar (flatpak y deb) */}
				<Tooltip title={t("appDetails.uninstall")}>
					<IconButton
						onClick={onUninstall}
						disabled={isUninstalling}
						size="small"
						sx={{
							// Acción destructiva: tinte rojo en reposo para advertir el riesgo.
							color: "error.main",
							backgroundColor: (theme) => alpha(theme.palette.error.main, 0.12),
							border: (theme) =>
								`1px solid ${alpha(theme.palette.error.main, 0.4)}`,
							"&:hover": {
								backgroundColor: (theme) =>
									alpha(theme.palette.error.main, 0.24),
								borderColor: "error.main",
							},
							"&.Mui-disabled": {
								color: "grey.500",
								backgroundColor: "transparent",
								borderColor: lines.default,
							},
						}}
					>
						<DeleteOutline fontSize="small" />
					</IconButton>
				</Tooltip>
			</Stack>

			{/* Extensions Popover */}
			<ExtensionsPopover
				appId={app.appId}
				anchorEl={extensionsAnchorEl}
				open={Boolean(extensionsAnchorEl)}
				onClose={handleExtensionsClose}
			/>

			<CardContent
				sx={{
					flexGrow: 1,
					p: 3,
					display: "flex",
					flexDirection: "column",
					alignItems: "center",
				}}
			>
				{/* Icono de la App - Más grande y con sombra */}
				<Avatar
					variant="rounded"
					sx={{
						width: 72,
						height: 72,
						mb: 2,
						mt: 1,
						bgcolor: "transparent",
						filter: "drop-shadow(0 4px 6px rgba(0,0,0,0.3))",
					}}
				>
					{mode === "deb" ? (
						<DebAppIcon
							appId={app.appId}
							iconPath={app.iconPath}
							name={app.name}
						/>
					) : OFF_FLATHUB_APPS[app.appId] ? (
						// Apps que no están en Flathub: no hay icono remoto que pedir,
						// se usa el empaquetado (no es una URL, así que va sin CachedImage).
						<img
							src={OFF_FLATHUB_APPS[app.appId].icon}
							alt={app.name}
							style={{
								width: "100%",
								height: "100%",
								objectFit: "contain",
							}}
						/>
					) : (
						<CachedImage
							appId={app.appId}
							imageUrl={`https://dl.flathub.org/repo/appstream/x86_64/icons/128x128/${app.appId}.png`}
							alt={app.name}
							variant="rounded"
							style={{
								width: "100%",
								height: "100%",
								objectFit: "cover",
							}}
						/>
					)}
				</Avatar>

				{/* Título */}
				<Typography
					variant="h6"
					component="h2"
					fontWeight="bold"
					color="text.primary"
					align="center"
					gutterBottom
					sx={{
						overflow: "hidden",
						textOverflow: "ellipsis",
						display: "-webkit-box",
						WebkitLineClamp: 2,
						WebkitBoxOrient: "vertical",
						fontSize: "1rem",
					}}
				>
					{app.name}
				</Typography>

				{/* Developer como botón clickeable */}
				{app.developer && (
					<Button
						startIcon={<Person sx={{ fontSize: "18px !important" }} />}
						onClick={
							onDeveloperClick
								? () =>
										onDeveloperClick(
											app.developer || "",
											app.developer || "",
											app.appId,
										)
								: undefined
						}
						disabled={!onDeveloperClick}
						sx={{
							mb: 2,
							px: 2,
							py: 0.75,
							textTransform: "none",
							fontFamily: '"IBM Plex Sans", sans-serif',
							fontWeight: 600,
							fontSize: "0.875rem",
							color: "primary.main",
							backgroundColor: "rgba(74, 134, 207, 0.08)",
							borderRadius: 2,
							maxWidth: "100%",
							justifyContent: "flex-start",
							transition: "all 0.2s ease",
							"&:hover": {
								backgroundColor: "rgba(74, 134, 207, 0.15)",
								transform: "translateY(-1px)",
							},
							"&.Mui-disabled": {
								color: "text.secondary",
								backgroundColor: "transparent",
							},
						}}
					>
						@{app.developer}
					</Button>
				)}

				{/* Descripción */}
				{app.summary && (
					<Typography
						variant="body2"
						color="text.secondary"
						align="center"
						sx={{
							mb: 1,
							display: "-webkit-box",
							overflow: "hidden",
							WebkitBoxOrient: "vertical",
							WebkitLineClamp: 2,
							flexGrow: 1,
						}}
					>
						{app.summary}
					</Typography>
				)}

				{/* --- ZONA INFERIOR: ACCIÓN PRINCIPAL Y METADATA --- */}
				<Box
					sx={{
						width: "100%",
						mt: "auto",
						pt: 1,
						borderTop: `1px solid ${lines.subtle}`,
						display: "flex",
						flexDirection: "column",
						gap: 1,
					}}
				>
					{/* Botón Principal de Actualizar */}
					{hasUpdate && (
						<Button
							onClick={onUpdate}
							variant="contained"
							size="small"
							startIcon={<Update />}
							disabled={isUpdating}
							fullWidth
							sx={{
								backgroundColor: "primary.main",
								color: neutral[1000],
								fontWeight: 600,
								textTransform: "none",
								borderRadius: 2,
								py: 1,
								boxShadow: "0 4px 12px rgba(74, 134, 207, 0.3)",
								"&:hover": {
									backgroundColor: "primary.dark",
									boxShadow: "0 6px 16px rgba(74, 134, 207, 0.5)",
								},
								"&.Mui-disabled": {
									backgroundColor: "grey.600",
									color: "grey.400",
								},
							}}
						>
							{isUpdating ? t("appDetails.updating") : t("appDetails.update")}
						</Button>
					)}

					{/* Origen deb, o por qué no se ofrece actualizar. "Sin fuente"
					    no significa "al día": apt no tiene con qué comparar. */}
					{debStatus && (
						<Tooltip title={debStatus.origin ?? t("debUpdates.noSourceHelp")}>
							<Typography
								variant="caption"
								color="text.secondary"
								noWrap
								sx={{ px: 0.5 }}
							>
								{debStatus.state === "no_source"
									? t("debUpdates.noSource")
									: debStatus.state === "held"
										? t("debUpdates.held")
										: debStatus.state === "deferred"
											? t("debUpdates.deferred")
											: originHost(debStatus.origin ?? "")}
							</Typography>
						</Tooltip>
					)}

					{/* Metadata: ID y Versión */}
					<Box
						sx={{
							display: "flex",
							justifyContent: "space-between",
							alignItems: "center",
							px: 0.5,
						}}
					>
						{/* ID Técnico */}
						<Typography
							variant="caption"
							sx={{
								fontFamily: '"JetBrains Mono", monospace',
								color: "text.secondary",
								opacity: 0.5,
								fontSize: "0.65rem",
								overflow: "hidden",
								textOverflow: "ellipsis",
								whiteSpace: "nowrap",
								flex: 1,
							}}
						>
							{app.appId}
						</Typography>

						{/* Origen: solo se marca GitHub, flathub es el caso por defecto */}
						{app.source === "github" && (
							<Tooltip title={t("myApps.installedFromGithub")}>
								<GitHubIcon
									sx={{
										fontSize: "0.85rem",
										color: "text.secondary",
										opacity: 0.6,
										ml: 1,
										flexShrink: 0,
									}}
								/>
							</Tooltip>
						)}

						{/* Versión */}
						<Typography
							variant="caption"
							sx={{
								fontFamily: '"JetBrains Mono", monospace',
								color: "text.secondary",
								fontSize: "0.75rem",
								ml: 1,
								flexShrink: 0,
							}}
						>
							v{app.version}
						</Typography>
					</Box>
				</Box>
			</CardContent>
		</Card>
	);
};

// Memoize component to prevent unnecessary re-renders
export const InstalledAppCard = memo(
	InstalledAppCardComponent,
	(prevProps, nextProps) => {
		// Return true if props are equal (skip re-render)
		return (
			prevProps.app.appId === nextProps.app.appId &&
			prevProps.app.name === nextProps.app.name &&
			prevProps.app.version === nextProps.app.version &&
			prevProps.app.summary === nextProps.app.summary &&
			prevProps.app.developer === nextProps.app.developer &&
			prevProps.app.source === nextProps.app.source &&
			prevProps.app.iconPath === nextProps.app.iconPath &&
			prevProps.hasUpdate === nextProps.hasUpdate &&
			prevProps.isUpdating === nextProps.isUpdating &&
			prevProps.isUninstalling === nextProps.isUninstalling &&
			prevProps.mode === nextProps.mode &&
			prevProps.debStatus === nextProps.debStatus &&
			prevProps.cardHeight === nextProps.cardHeight
		);
	},
);
