import { Box, Button } from "@mui/material";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Notification } from "../hooks/useNotifications";
import { NotificationAnnouncement } from "./NotificationAnnouncement";
import { AppDialog } from "./ui/AppDialog";

// Espera un momento tras abrir Inicio para no competir con la carga.
const SHOW_DELAY_MS = 800;

interface Props {
	// La notificación que toca mostrar, o null si no hay ninguna.
	notification: Notification | null;
	onClosed: (id: string) => void;
}

// Muestra un anuncio en una ventana la primera vez. Al cerrarla queda vista
// (la campanita deja de contarla) pero sigue disponible allí.
export const NotificationPopup = ({ notification, onClosed }: Props) => {
	const { t } = useTranslation();
	const [open, setOpen] = useState(false);
	// Al marcarse como vista la notificación deja de llegar por props; se
	// conserva la última para que la ventana termine de cerrarse con su animación.
	const [current, setCurrent] = useState<Notification | null>(null);
	const id = notification?.id;

	useEffect(() => {
		if (notification) setCurrent(notification);
	}, [notification]);

	useEffect(() => {
		if (!id) return;
		const timer = setTimeout(() => setOpen(true), SHOW_DELAY_MS);
		return () => clearTimeout(timer);
	}, [id]);

	if (!current?.announcement) return null;

	const close = () => {
		setOpen(false);
		onClosed(current.id);
	};

	return (
		<AppDialog
			open={open}
			onClose={close}
			maxWidth="sm"
			contentPadding={4}
			closeLabel={t("notifications.close")}
			actions={
				<Box sx={{ width: "100%", display: "flex", justifyContent: "center" }}>
					<Button
						variant="contained"
						onClick={close}
						sx={{ px: 4, textTransform: "none", fontWeight: 600 }}
					>
						{t("notifications.gotIt")}
					</Button>
				</Box>
			}
		>
			<NotificationAnnouncement kind={current.announcement} variant="dialog" />
		</AppDialog>
	);
};
