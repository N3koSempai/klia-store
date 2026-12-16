import DeleteForever from "@mui/icons-material/DeleteForever";
import PlaylistRemove from "@mui/icons-material/PlaylistRemove";
import VisibilityOff from "@mui/icons-material/VisibilityOff";
import {
	Alert,
	Box,
	Button,
	Checkbox,
	CircularProgress,
	FormControlLabel,
	Stack,
	Typography,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import { invoke } from "@tauri-apps/api/core";
import { type ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppDialog } from "../../../components/ui/AppDialog";
import type {
	AppImageData,
	AppImageEntry,
	DeleteReport,
} from "../../../store/appImageStore";
import { useAppImageStore } from "../../../store/appImageStore";
import { lines, status } from "../../../theme/tokens";
import { formatBytes } from "../../../utils/formatBytes";

export type UninstallChoice = "menu" | "list" | "delete";

// Resultado para que la sección muestre el aviso adecuado.
export type UninstallOutcome =
	| { kind: "menu" | "list" | "deleted" }
	| { kind: "deletedPartial"; failed: number }
	| { kind: "error"; code: string };

interface Props {
	app: AppImageEntry | null;
	name: string;
	onClose: () => void;
	onDone: (outcome: UninstallOutcome) => void;
}

const OPTIONS: Array<{
	value: UninstallChoice;
	Icon: typeof DeleteForever;
	color: string | undefined;
}> = [
	{ value: "menu", Icon: PlaylistRemove, color: undefined },
	{ value: "list", Icon: VisibilityOff, color: undefined },
	{ value: "delete", Icon: DeleteForever, color: status.danger },
];

const Option = ({
	selected,
	color,
	icon,
	title,
	text,
	onSelect,
}: {
	selected: boolean;
	color?: string;
	icon: ReactNode;
	title: string;
	text: string;
	onSelect: () => void;
}) => (
	<Box
		role="radio"
		aria-checked={selected}
		tabIndex={0}
		onClick={onSelect}
		onKeyDown={(e) => {
			if (e.key === "Enter" || e.key === " ") {
				e.preventDefault();
				onSelect();
			}
		}}
		sx={{
			display: "flex",
			gap: 1.5,
			p: 1.5,
			borderRadius: 2,
			cursor: "pointer",
			border: "1px solid",
			borderColor: selected ? (color ?? "primary.main") : lines.default,
			backgroundColor: (theme) =>
				selected
					? alpha(color ?? theme.palette.primary.main, 0.08)
					: "transparent",
			transition: "all 0.2s ease",
			"&:hover": { borderColor: color ?? "primary.main" },
			"&:focus-visible": {
				outline: "2px solid",
				outlineColor: color ?? "primary.main",
			},
		}}
	>
		<Box
			sx={{
				width: 36,
				height: 36,
				flexShrink: 0,
				borderRadius: 2,
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				color: color ?? "text.secondary",
				backgroundColor: (theme) =>
					alpha(color ?? theme.palette.text.secondary, 0.12),
			}}
		>
			{icon}
		</Box>
		<Box sx={{ minWidth: 0 }}>
			<Typography fontWeight={600} sx={{ color }}>
				{title}
			</Typography>
			<Typography
				variant="body2"
				color="text.secondary"
				sx={{ lineHeight: 1.6 }}
			>
				{text}
			</Typography>
		</Box>
	</Box>
);

export const AppImageUninstallDialog = ({
	app,
	name,
	onClose,
	onDone,
}: Props) => {
	const { t } = useTranslation();
	const uninstallFromMenu = useAppImageStore((s) => s.uninstallFromMenu);
	const hide = useAppImageStore((s) => s.hide);
	const deleteApp = useAppImageStore((s) => s.deleteApp);

	const [choice, setChoice] = useState<UninstallChoice>("menu");
	const [data, setData] = useState<AppImageData[] | null>(null);
	const [dataFailed, setDataFailed] = useState(false);
	const [picked, setPicked] = useState<Record<string, boolean>>({});
	const [busy, setBusy] = useState(false);

	// Cada vez que se abre con otra app se parte de cero.
	const path = app?.path;
	// biome-ignore lint/correctness/useExhaustiveDependencies: solo al cambiar de app
	useEffect(() => {
		setChoice("menu");
		setData(null);
		setDataFailed(false);
		setPicked({});
		setBusy(false);
	}, [path]);

	// Los datos solo se buscan cuando el usuario elige borrar.
	useEffect(() => {
		if (choice !== "delete" || !path || data !== null || dataFailed) return;
		let cancelled = false;
		invoke<AppImageData[]>("find_appimage_data", { path, name })
			.then((found) => {
				if (cancelled) return;
				setData(found);
				setPicked(Object.fromEntries(found.map((d) => [d.path, true])));
			})
			.catch((error) => {
				console.error("Error looking for app data:", error);
				if (!cancelled) setDataFailed(true);
			});
		return () => {
			cancelled = true;
		};
	}, [choice, path, name, data, dataFailed]);

	if (!app) return null;

	const loadingData = choice === "delete" && data === null && !dataFailed;
	const selectedData = (data ?? []).filter((d) => picked[d.path]);

	const confirm = async () => {
		setBusy(true);
		let outcome: UninstallOutcome;
		if (choice === "menu") {
			const error = await uninstallFromMenu(app);
			outcome = error ? { kind: "error", code: error } : { kind: "menu" };
		} else if (choice === "list") {
			const error = await uninstallFromMenu(app);
			if (error) {
				outcome = { kind: "error", code: error };
			} else {
				hide(app.path);
				outcome = { kind: "list" };
			}
		} else {
			const report: DeleteReport | string = await deleteApp(
				app,
				name,
				selectedData.map((d) => d.path),
			);
			if (typeof report === "string") {
				outcome = { kind: "error", code: report };
			} else if (!report.file_deleted) {
				outcome = { kind: "error", code: "unknown" };
			} else if (report.failed.length > 0) {
				outcome = { kind: "deletedPartial", failed: report.failed.length };
			} else {
				outcome = { kind: "deleted" };
			}
		}
		setBusy(false);
		onDone(outcome);
	};

	const confirmLabel = {
		menu: t("appImages.install.confirmMenu"),
		list: t("appImages.install.confirmList"),
		delete: t("appImages.install.confirmDelete"),
	}[choice];

	return (
		<AppDialog
			open
			onClose={busy ? undefined : onClose}
			maxWidth="sm"
			title={t("appImages.install.dialogTitle", { name })}
			subtitle={t("appImages.install.dialogSubtitle")}
			actions={
				<>
					<Button
						color="neutral"
						onClick={onClose}
						disabled={busy}
						sx={{ textTransform: "none", fontWeight: 600 }}
					>
						{t("appImages.install.cancel")}
					</Button>
					<Button
						variant="contained"
						color={choice === "delete" ? "error" : "primary"}
						onClick={() => void confirm()}
						disabled={busy || loadingData}
						startIcon={
							busy ? <CircularProgress size={16} color="inherit" /> : undefined
						}
						sx={{ textTransform: "none", fontWeight: 600 }}
					>
						{busy ? t("appImages.install.working") : confirmLabel}
					</Button>
				</>
			}
		>
			<Stack spacing={1.5} role="radiogroup">
				{OPTIONS.map(({ value, Icon, color }) => (
					<Option
						key={value}
						selected={choice === value}
						color={color}
						icon={<Icon fontSize="small" />}
						title={t(`appImages.install.${value}Title`)}
						text={t(`appImages.install.${value}Text`)}
						onSelect={() => !busy && setChoice(value)}
					/>
				))}

				{choice === "delete" && (
					<Box
						sx={{
							p: 1.5,
							borderRadius: 2,
							border: `1px solid ${lines.default}`,
						}}
					>
						<Typography variant="subtitle2" sx={{ mb: 0.5 }}>
							{t("appImages.install.dataTitle")}
						</Typography>
						<Stack spacing={0.5}>
							<Typography
								variant="caption"
								sx={{ fontFamily: "monospace", wordBreak: "break-all" }}
							>
								{t("appImages.install.fileLabel")}: {app.file_name} ·{" "}
								{formatBytes(app.size)}
							</Typography>
							{loadingData && (
								<Stack direction="row" spacing={1} alignItems="center">
									<CircularProgress size={14} />
									<Typography variant="caption" color="text.secondary">
										{t("appImages.install.dataLoading")}
									</Typography>
								</Stack>
							)}
							{(data ?? []).map((item) => (
								<FormControlLabel
									key={item.path}
									sx={{ alignItems: "flex-start", m: 0 }}
									control={
										<Checkbox
											size="small"
											sx={{ p: 0.5, mr: 0.5 }}
											checked={picked[item.path] ?? false}
											disabled={busy}
											onChange={(e) =>
												setPicked({ ...picked, [item.path]: e.target.checked })
											}
										/>
									}
									label={
										<Box>
											<Typography variant="body2">
												{t(`appImages.install.kind.${item.kind}`)} ·{" "}
												{formatBytes(item.size_kb * 1024)}
											</Typography>
											<Typography
												variant="caption"
												color="text.secondary"
												sx={{
													fontFamily: "monospace",
													wordBreak: "break-all",
												}}
											>
												{item.path}
											</Typography>
										</Box>
									}
								/>
							))}
							{data !== null && data.length === 0 && (
								<Typography variant="caption" color="text.secondary">
									{t("appImages.install.dataNone")}
								</Typography>
							)}
						</Stack>
						{data !== null && data.length > 0 && (
							<Alert
								severity="warning"
								variant="outlined"
								sx={{ mt: 1, py: 0 }}
							>
								<Typography variant="caption">
									{t("appImages.install.dataWarn")}
								</Typography>
							</Alert>
						)}
					</Box>
				)}
			</Stack>
		</AppDialog>
	);
};
