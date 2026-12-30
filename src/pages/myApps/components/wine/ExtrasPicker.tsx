import {
	Box,
	Checkbox,
	FormControlLabel,
	Stack,
	Switch,
	Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import {
	WINE_COMPONENTS,
	type WineComponent,
	type WineHost,
} from "../../../../store/wineStore";

interface Props {
	host: WineHost;
	dxvk: boolean;
	onDxvk: (value: boolean) => void;
	components: WineComponent[];
	onComponents: (value: WineComponent[]) => void;
	// Ya instalados en el entorno: se muestran marcados y sin poder quitarlos.
	installed?: WineComponent[];
	disabled?: boolean;
}

const Option = ({ title, hint }: { title: string; hint: string }) => (
	<Box sx={{ py: 0.5 }}>
		<Typography variant="body2" fontWeight={600}>
			{title}
		</Typography>
		<Typography variant="caption" color="text.secondary">
			{hint}
		</Typography>
	</Box>
);

// DXVK y componentes: se usan al configurar la app y en sus ajustes.
export const ExtrasPicker = ({
	host,
	dxvk,
	onDxvk,
	components,
	onComponents,
	installed = [],
	disabled,
}: Props) => {
	const { t } = useTranslation();
	// winetricks descomprime estos paquetes con cabextract.
	const noCabextract = !host.cabextract;

	return (
		<Stack spacing={1}>
			<FormControlLabel
				control={
					<Switch
						checked={dxvk}
						onChange={(e) => onDxvk(e.target.checked)}
						disabled={disabled || !host.vulkan}
					/>
				}
				label={
					<Option
						title="DXVK"
						hint={t(
							host.vulkan ? "wine.extras.dxvkHint" : "wine.extras.noVulkan",
						)}
					/>
				}
			/>
			<Typography variant="overline" color="text.secondary">
				{t("wine.extras.components")}
			</Typography>
			{WINE_COMPONENTS.map((component) => (
				<FormControlLabel
					key={component}
					control={
						<Checkbox
							checked={
								installed.includes(component) || components.includes(component)
							}
							onChange={(e) =>
								onComponents(
									e.target.checked
										? [...components, component]
										: components.filter((c) => c !== component),
								)
							}
							disabled={
								disabled || noCabextract || installed.includes(component)
							}
						/>
					}
					label={
						<Option
							title={t(`wine.extras.${component}.title`)}
							hint={t(`wine.extras.${component}.hint`)}
						/>
					}
				/>
			))}
			{noCabextract && (
				<Typography variant="caption" color="warning.main">
					{t("wine.extras.noCabextract")}
				</Typography>
			)}
		</Stack>
	);
};
