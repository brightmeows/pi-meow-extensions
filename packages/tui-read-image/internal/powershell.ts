/**
 * PowerShell spawn 封装：-NoProfile -EncodedCommand，UTF-8 输出，超时与缓冲上限。
 * 模式借自 pi-imgcat 0.3.6（MIT，GelArria），按本包需求裁剪。
 */

import { spawn } from "node:child_process";

const PS_TIMEOUT_MS = 60_000;
const PS_MAX_BUFFER = 128 * 1024 * 1024;

export function escapePowerShellSingleQuoted(value: string): string {
  return value.replaceAll("'", "''");
}

export function runPowerShell(script: string): Promise<string> {
  return new Promise((resolve) => {
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    const child = spawn("powershell", ["-NoProfile", "-EncodedCommand", encoded], {
      windowsHide: true,
    });
    let stdout = "";
    let settled = false;
    const finish = (out: string) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(out);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish("");
    }, PS_TIMEOUT_MS);
    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdout.length < PS_MAX_BUFFER) {
        stdout += chunk.toString("utf8");
      }
    });
    child.on("error", () => finish(""));
    child.on("close", () => finish(stdout));
  });
}
