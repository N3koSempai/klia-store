import {
	Alert,
	Button,
	Checkbox,
	CircularProgress,
	Dialog,
	DialogActions,
	DialogContent,
	DialogTitle,
	FormControlLabel,
	Typography,
} from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useWineStore, type WineApp } from "../../../../store/wineStore";
import { wineError } from "./errors";

interface Props {
	app: WineApp;
	onClose: () => void;
}

export const WineRemoveDialog = ({ app, onClose }: Props) => {
	const { t } = useTranslation();
	// Solo se puede borrar un entorno propio que ninguna otra app esté usando.
	const canDelete = useWineStore(
		(s) =>
			app.ownsPrefix &&
			!s.apps.some((a) => a.id !== app.id && a.prefix === app.prefix),
	);
	const [deletePrefix, setDeletePrefix] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const remove = async () => {
		setBusy(true);
		const failure = await useWineStore.getState().removeApp(app, deletePrefix);
		if (failure) {
			setError(wineError(t, failure));
			setBusy(false);
		} else onClose();
	};

	return (
		<Dialog open fullWidth maxWidth="xs" onClose={busy ? undefined : onClose}>
			<DialogTitle sx={{ fontWeight: 700 }}>
				{t("wine.remove.title", { name: app.name })}
			</DialogTitle>
			<DialogContent>
				<Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
					{t(canDelete ? "wine.remove.text" : "wine.remove.sharedText")}
				</Typography>
				{canDelete && (
					<FormControlLabel
						control={
							<Checkbox
								checked={deletePrefix}
								onChange={(e) => setDeletePrefix(e.target.checked)}
								disabled={busy}
								color="error"
							/>
						}
						label={t("wine.remove.deletePrefix")}
					/>
				)}
				{error && <Alert severity="error">{error}</Alert>}
			</DialogContent>
			<DialogActions sx={{ px: 3, pb: 2 }}>
				<Button color="neutral" onClick={onClose} disabled={busy}>
					{t("wine.cancel")}
				</Button>
				<Button
					variant="contained"
					color="error"
					onClick={remove}
					disabled={busy}
					startIcon={busy && <CircularProgress size={16} color="inherit" />}
				>
					{t("wine.remove.confirm")}
				</Button>
			</DialogActions>
		</Dialog>
	);
};
