import { config } from "dotenv";
import type { FullConfig } from "@playwright/test";
import { createTestSession, sessionStorageState } from "./test-user";

config({ path: [".env.local", ".env"], quiet: true });

export const STORAGE_STATE = "e2e/.auth/state.json";

export default async function globalSetup(cfg: FullConfig) {
  const baseURL = cfg.projects[0].use.baseURL ?? "http://localhost:3000";
  const token = await createTestSession();

  const fs = await import("node:fs/promises");
  await fs.mkdir("e2e/.auth", { recursive: true });
  await fs.writeFile(STORAGE_STATE, JSON.stringify(sessionStorageState(token, baseURL)));
}
