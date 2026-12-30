import { ToggleButton, ToggleButtonGroup } from "@mui/material";
import { lines, neutral } from "../../../theme/tokens";

export type AppSource = "flatpak" | "deb" | "appimage" | "wine";

interface SourceToggleProps {
	value: AppSource;
	onChange: (source: AppSource) => void;
	/** Actualizaciones pendientes por fuente. */
	updates?: Partial<Record<AppSource, number>>;
	/** Fuentes disponibles; Deb solo existe en sistemas con soporte. */
	sources: AppSource[];
}

const SOURCES: Array<{ value: AppSource; label: string }> = [
	{ value: "flatpak", label: "Flatpak" },
	{ value: "deb", label: "Deb" },
	{ value: "appimage", label: "AppImage" },
	{ value: "wine", label: "Windows" },
];

export const SourceToggle = ({
	value,
	onChange,
	updates,
	sources,
}: SourceToggleProps) => (
	<ToggleButtonGroup
		value={value}
		exclusive
		onChange={(_event, next) => {
			if (!SOURCES.some((source) => source.value === next)) return;
			onChange(next as AppSource);
		}}
		size="small"
		aria-label="app source"
		sx={{
			mt: 1.5,
			bgcolor: lines.subtle,
			border: "1px solid rgba(255, 255, 255, 0.12)",
			borderRadius: 2,
			p: 0.5,
		}}
	>
		{SOURCES.filter((source) => sources.includes(source.value)).map(
			(source) => (
				<ToggleButton
					key={source.value}
					value={source.value}
					sx={{
						textTransform: "none",
						fontWeight: 600,
						px: 2,
						py: 0.5,
						border: "none",
						borderRadius: 1.5,
						"&.Mui-selected": {
							bgcolor: "primary.main",
							color: neutral[1000],
							"&:hover": { bgcolor: "primary.main" },
						},
					}}
				>
					{source.label}
					{!!updates?.[source.value] && ` (${updates[source.value]})`}
				</ToggleButton>
			),
		)}
	</ToggleButtonGroup>
);
