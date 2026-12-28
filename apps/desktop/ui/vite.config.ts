import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { demoServer } from "./demoServer.ts";

export default defineConfig({
  plugins: [react(), demoServer(process.env.AERO_DEMO_DIR)],
  clearScreen: false,
});
