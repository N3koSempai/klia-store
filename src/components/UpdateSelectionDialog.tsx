import ExpandMore from "@mui/icons-material/ExpandMore";
import {
	Alert,
	Box,
	Button,
	Checkbox,
	CircularProgress,
	Collapse,
	FormControlLabel,
	Typography,
} from "@mui/material";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
	type DebPlanChange,
	type DebTarget,
	type DebUpdatePlan,
	groupState,
	planDependencies,
	targetsKey,
	toggleGroup,
	toggleId,
} from "../utils/debUpdates";
import { AppDialog } from "./ui/AppDialog";

export interface SelectableUpdate {
	id: string;
	name: string;
	from?: string;
	to?: string;
	/** Texto secundario: origen del paquete. */
	detail?: string;
}

export interface UpdateSelection {
	flatpakIds: Set<string>;
	includeSystem: boolean;
	deb: { targets: DebTarget[]; changes: DebPlanChange[] } | null;
}

interface UpdateSelectionDialogProps {
	flatpakApps: SelectableUpdate[];
	systemCount: number;
	debUpdates: SelectableUpdate[];
	onCancel: () => void;
	onConfirm: (selection: UpdateSelection) => void;
}

// Fila de la casilla del sistema: ni app ids ni paquetes llevan ":".
const SYSTEM_ID = ":system";

interface PlanResult {
	key: string;
	plan: DebUpdatePlan | null;
	error?: string;
}

const versionText = (item: SelectableUpdate) =>
	item.from && item.to && item.from !== item.to
		? `${item.from} → ${item.to}`
		: (item.to ?? "");

interface GroupProps {
	title: string;
	items: SelectableUpdate[];
	selected: ReadonlySet<string>;
	onToggle: (id: string) => void;
	onToggleGroup: (ids: string[]) => void;
}

const rowSx = {
	m: 0,
	// Área de interacción cómoda: toda la fila marca la casilla.
	minHeight: 48,
	px: 1,
	width: "100%",
	borderRadius: 1,
	"&:hover": { bgcolor: "action.hover" },
	"& .MuiFormControlLabel-label": { flex: 1, minWidth: 0 },
} as const;

const SelectionGroup = ({
	title,
	items,
	selected,
	onToggle,
	onToggleGroup,
}: GroupProps) => {
	const ids = items.map((i) => i.id);
	const state = groupState(ids, selected);
	return (
		<Box component="fieldset" sx={{ border: 0, m: 0, p: 0, minWidth: 0 }}>
			<FormControlLabel
				sx={{ ...rowSx, borderBottom: 1, borderColor: "divider" }}
				control={
					<Checkbox
						checked={state === "all"}
						indeterminate={state === "some"}
						onChange={() => onToggleGroup(ids)}
					/>
				}
				label={
					<Typography variant="subtitle2" component="span">
						{title} · {ids.filter((id) => selected.has(id)).length}/{ids.length}
					</Typography>
				}
			/>
			<Box sx={{ pl: 3 }}>
				{items.map((item) => (
					<FormControlLabel
						key={item.id}
						sx={rowSx}
						control={
							<Checkbox
								checked={selected.has(item.id)}
								onChange={() => onToggle(item.id)}
							/>
						}
						label={
							<Box sx={{ py: 0.5 }}>
								<Typography variant="body2" noWrap>
									{item.name}
								</Typography>
								{(item.detail || versionText(item)) && (
									<Typography
										variant="caption"
										color="text.secondary"
										component="div"
										sx={{ overflowWrap: "anywhere" }}
									>
										{[versionText(item), item.detail]
											.filter(Boolean)
											.join(" · ")}
									</Typography>
								)}
							</Box>
						}
					/>
				))}
			</Box>
		</Box>
	);
};

// Selección previa a actualizar. Todo llega marcado (el caso común es un solo
// clic). Si hay .deb, se simula la transacción y no se puede confirmar hasta
// tener un plan seguro de exactamente lo seleccionado.
export const UpdateSelectionDialog = ({
	flatpakApps,
	systemCount,
	debUpdates,
	onCancel,
	onConfirm,
}: UpdateSelectionDialogProps) => {
	const { t } = useTranslation();

	// La lista se congela al abrir: lo que se revisa no cambia bajo el cursor.
	const [items] = useState(() => ({
		flatpak:
			systemCount > 0
				? [
						...flatpakApps,
						{
							id: SYSTEM_ID,
							name: t("debUpdates.systemRow", { count: systemCount }),
						} as SelectableUpdate,
					]
				: flatpakApps,
		deb: debUpdates,
		systemCount,
	}));
	const [selected, setSelected] = useState(
		() => new Set([...items.flatpak, ...items.deb].map((i) => i.id)),
	);
	const [showDependencies, setShowDependencies] = useState(false);
	const [planResult, setPlanResult] = useState<PlanResult | null>(null);
	const [retry, setRetry] = useState(0);

	const targets = useMemo<DebTarget[]>(
		() =>
			items.deb
				.filter((i) => selected.has(i.id))
				.map((i) => ({ package: i.id, version: i.to ?? "" })),
		[items, selected],
	);
	const key = targetsKey(targets);
	const planKey = `${retry} ${key}`;

	// biome-ignore lint/correctness/useExhaustiveDependencies: planKey resume targets; marcar apps flatpak no debe volver a simular.
	useEffect(() => {
		if (targets.length === 0) return;
		let cancelled = false;
		// Espera breve: varios clics seguidos lanzan una sola simulación.
		const timer = setTimeout(() => {
			invoke<DebUpdatePlan>("plan_deb_updates", { targets })
				.then((plan) => {
					if (!cancelled) setPlanResult({ key: planKey, plan });
				})
				.catch((error) => {
					if (!cancelled) {
						setPlanResult({ key: planKey, plan: null, error: String(error) });
					}
				});
		}, 300);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [planKey]);

	const current = planResult?.key === planKey ? planResult : null;
	const plan = targets.length > 0 ? (current?.plan ?? null) : null;
	const isPlanning = targets.length > 0 && current === null;
	const dependencies = plan ? planDependencies(plan.changes, targets) : [];

	const countOf = (ids: Iterable<string>) => {
		let n = 0;
		for (const id of ids) n += id === SYSTEM_ID ? items.systemCount : 1;
		return n;
	};
	const total = countOf([...items.flatpak, ...items.deb].map((i) => i.id));
	const count = countOf(selected);

	const canConfirm =
		count > 0 && (targets.length === 0 || (!!plan && !plan.blocked));

	const toggle = (id: string) => setSelected((s) => toggleId(s, id));
	const toggleAll = (ids: string[]) => setSelected((s) => toggleGroup(s, ids));

	const handleConfirm = () => {
		const flatpakIds = new Set(
			flatpakApps.map((a) => a.id).filter((id) => selected.has(id)),
		);
		onConfirm({
			flatpakIds,
			includeSystem: selected.has(SYSTEM_ID),
			deb:
				plan && targets.length > 0 ? { targets, changes: plan.changes } : null,
		});
	};

	return (
		<AppDialog
			open
			onClose={onCancel}
			title={t("debUpdates.selectTitle")}
			subtitle={t("debUpdates.selectSubtitle")}
			dividers
			actions={
				<>
					<Button variant="outlined" color="neutral" onClick={onCancel}>
						{t("myApps.verificationCancelAll")}
					</Button>
					<Button
						variant="contained"
						onClick={handleConfirm}
						disabled={!canConfirm}
					>
						{count === total
							? t("debUpdates.updateAll", { count })
							: t("debUpdates.updateSelected", { count })}
					</Button>
				</>
			}
		>
			{items.flatpak.length > 0 && (
				<SelectionGroup
					title="Flatpak"
					items={items.flatpak}
					selected={selected}
					onToggle={toggle}
					onToggleGroup={toggleAll}
				/>
			)}
			{items.deb.length > 0 && (
				<SelectionGroup
					title="Deb"
					items={items.deb}
					selected={selected}
					onToggle={toggle}
					onToggleGroup={toggleAll}
				/>
			)}

			{targets.length > 0 && (
				<Box aria-live="polite">
					{isPlanning && (
						<Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
							<CircularProgress size={16} />
							<Typography variant="body2" color="text.secondary">
								{t("debUpdates.planning")}
							</Typography>
						</Box>
					)}

					{(current?.error || plan?.blocked) && (
						<Alert
							severity="error"
							action={
								<Button
									color="inherit"
									size="small"
									onClick={() => setRetry((n) => n + 1)}
								>
									{t("debUpdates.retry")}
								</Button>
							}
						>
							{plan?.blocked
								? t(`debUpdates.blocked.${plan.blocked.code}`)
								: t("debUpdates.planFailed")}
							<Typography
								variant="caption"
								component="div"
								sx={{ fontFamily: "monospace", overflowWrap: "anywhere" }}
							>
								{plan?.blocked?.detail || current?.error}
							</Typography>
							{t("debUpdates.blockedHint")}
						</Alert>
					)}

					{plan && !plan.blocked && (
						<>
							<Typography variant="body2" color="text.secondary">
								{t("debUpdates.passwordNote")}
							</Typography>
							{dependencies.length > 0 && (
								<>
									<Button
										color="neutral"
										size="small"
										aria-expanded={showDependencies}
										onClick={() => setShowDependencies((v) => !v)}
										endIcon={
											<ExpandMore
												sx={{
													transform: showDependencies
														? "rotate(180deg)"
														: "none",
												}}
											/>
										}
										sx={{ mt: 0.5, minHeight: 36 }}
									>
										{t("debUpdates.dependencies", {
											count: dependencies.length,
										})}
									</Button>
									<Collapse in={showDependencies}>
										<Box component="ul" sx={{ m: 0, pl: 3 }}>
											{dependencies.map((dep) => (
												<Typography
													key={dep.package}
													component="li"
													variant="caption"
													sx={{
														fontFamily: "monospace",
														overflowWrap: "anywhere",
													}}
												>
													{dep.package}{" "}
													{dep.from
														? `${dep.from} → ${dep.to}`
														: `${dep.to} (${t("debUpdates.newPackage")})`}
												</Typography>
											))}
										</Box>
									</Collapse>
								</>
							)}
						</>
					)}
				</Box>
			)}
		</AppDialog>
	);
};
