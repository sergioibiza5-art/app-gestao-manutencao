import { loadEnvConfig } from "@next/env";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, existsSync, writeFileSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { getPrisma } from "@/lib/prisma";
import { efentoKeyHash } from "@/lib/efento-service";

loadEnvConfig(process.cwd());
async function main() {
  if (process.platform !== "win32") throw new Error("This installer is for the Windows collector.");
  const root = join(process.env.LOCALAPPDATA!, "Oasipor", "Efento"), configPath = join(root, "config.protected"), db = getPrisma();
  try {
    mkdirSync(root, { recursive: true });
    const ps = join(process.env.WINDIR!, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const nativeEnv = { ...process.env, PSModulePath: join(process.env.WINDIR!, "System32", "WindowsPowerShell", "v1.0", "Modules") };
    if (!existsSync(configPath)) {
      if (!process.env.EFENTO_PASSWORD) throw new Error("Set EFENTO_PASSWORD for initial configuration.");
      const actor = await db.user.findUniqueOrThrow({ where: { id: "cmq0q7etd0000usv3c8qps25y" } });
      if (!actor.active || actor.role !== "ADMIN") throw new Error("Expected authorizing administrator.");
      if (await db.environmentalGateway.findFirst({ where: { name: "Efento salas limpas" } })) throw new Error("Gateway exists but local configuration is missing; refusing credential rotation.");
      const key = randomBytes(32).toString("base64url");
      const encrypted = execFileSync(ps, ["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'; $s=ConvertTo-SecureString $env:EFENTO_CONFIG_JSON -AsPlainText -Force; ConvertFrom-SecureString $s"], { windowsHide: true, encoding: "utf8", env: { ...nativeEnv, EFENTO_CONFIG_JSON: JSON.stringify({ gateway: "http://192.168.105.142", password: process.env.EFENTO_PASSWORD, destination: "https://app-gestao-manutencao.vercel.app/api/ambiental/efento", key }) } });
      if (encrypted.trim().length < 80) throw new Error("Credential protection failed.");
      writeFileSync(configPath, encrypted.trim());
      const sid = execFileSync(ps, ["-NoProfile", "-NonInteractive", "-Command", "[Security.Principal.WindowsIdentity]::GetCurrent().User.Value"], { windowsHide: true, encoding: "utf8", env: nativeEnv }).trim();
      execFileSync("icacls.exe", [root, "/inheritance:r", "/grant:r", `*${sid}:(OI)(CI)F`, "*S-1-5-18:(OI)(CI)F"], { windowsHide: true, stdio: "pipe" });
      const gateway = await db.environmentalGateway.create({ data: { name: "Efento salas limpas", keyHash: efentoKeyHash(key) } });
      console.log(`Gateway registered: ${gateway.id}. Credentials protected with Windows DPAPI for this user.`);
    }
    copyFileSync("scripts/efento-collector.ps1", join(root, "efento-collector.ps1"));
    copyFileSync("scripts/efento-launcher.vbs", join(root, "efento-launcher.vbs"));
    execFileSync(ps, ["-NoProfile", "-NonInteractive", "-File", "scripts/install-efento-task.ps1", "-ConfigPath", configPath], { windowsHide: true, stdio: "inherit", env: nativeEnv });
    console.log(`Protected configuration: ${configPath}`);
  } finally { await db.$disconnect(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : "Setup failed"); process.exitCode = 1; });
