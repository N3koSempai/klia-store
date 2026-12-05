import { alpha, Chip } from "@mui/material";
import { useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";
import { hues } from "../theme/tokens";

interface ReleaseInfo {
	version: string;
	prerelease: boolean;
}

// Versión y aviso de prerelease de una app distribuida por GitHub, tal como
// los publica el repositorio: nada de esto se escribe a mano en la tienda.
// Mientras no se sepan (o si GitHub no responde) no se muestra nada.
export const ReleaseChips = ({ repo }: { repo: string }) => {
	const { t } = useTranslation();
	const { data } = useQuery({
		queryKey: ["githubRelease", repo],
		queryFn: () =>
			invoke<ReleaseInfo>("get_latest_github_release", { githubRepo: repo }),
		// La API anónima de GitHub admite pocas peticiones por hora.
		staleTime: 60 * 60 * 1000,
		retry: false,
	});

	if (!data) return null;

	const chip = {
		fontWeight: 800,
		fontSize: "0.65rem",
		height: 20,
		borderRadius: 1,
	};

	return (
		<>
			<Chip
				label={`v${data.version}`}
				size="small"
				sx={(theme) => ({
					...chip,
					bgcolor: alpha(theme.palette.info.main, 0.1),
					color: "info.main",
				})}
			/>
			{data.prerelease && (
				<Chip
					label={t("home.preRelease").toUpperCase()}
					size="small"
					sx={{ ...chip, bgcolor: alpha(hues.brown, 0.15), color: hues.brown }}
				/>
			)}
		</>
	);
};
