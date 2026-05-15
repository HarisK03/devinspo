import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { TanStackRouterVite } from "@tanstack/router-plugin/vite";
import tsconfigPaths from "vite-tsconfig-paths";
import tailwindcss from "@tailwindcss/vite";

const base = process.env.VITE_BASE_PATH || "/";

export default defineConfig({
	base,
	plugins: [TanStackRouterVite(), react(), tailwindcss(), tsconfigPaths()],
});
