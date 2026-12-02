import { Button } from "@mui/material";
import { useTranslation } from "react-i18next";
import { AppDialog } from "./ui/AppDialog";

interface DebDisabledDialogProps {
	open: boolean;
	onClose: () => void;
}

// Se muestra al abrir un archivo .deb con las funciones .deb desactivadas.
export const DebDisabledDialog = ({
	open,
	onClose,
}: DebDisabledDialogProps) => {
	const { t } = useTranslation();

	return (
		<AppDialog
			open={open}
			onClose={onClose}
			title={t("debSupport.disabledTitle")}
			actions={
				<Button variant="contained" onClick={onClose}>
					{t("common.close")}
				</Button>
			}
		>
			{t("debSupport.disabledMessage")}
		</AppDialog>
	);
};
