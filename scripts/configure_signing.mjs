// Release workflow: turn on update packages and code signing for which secrets exist.
// Writes src-tauri/signing.conf.json (merged over tauri.conf.json) and exports the
// variables the Tauri bundler reads. See "Signing" in docs/DEVELOPMENT.md.
import { execFileSync } from "node:child_process";
import { appendFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const env = process.env;
const config = { bundle: {} };
const pass = [];

if (env.TAURI_SIGNING_PRIVATE_KEY) {
  config.bundle.createUpdaterArtifacts = true;
  pass.push("TAURI_SIGNING_PRIVATE_KEY");
} else {
  console.log("::warning::TAURI_SIGNING_PRIVATE_KEY is missing: this release cannot be installed by automatic updates.");
}

if (env.APPLE_CERTIFICATE) {
  pass.push("APPLE_CERTIFICATE", "APPLE_CERTIFICATE_PASSWORD", "APPLE_SIGNING_IDENTITY");
  // Notarisation needs all three.
  if (env.APPLE_ID && env.APPLE_PASSWORD && env.APPLE_TEAM_ID) pass.push("APPLE_ID", "APPLE_PASSWORD", "APPLE_TEAM_ID");
}

if (env.WINDOWS_CERTIFICATE) {
  const pfx = join(env.RUNNER_TEMP, "certificate.pfx");
  writeFileSync(pfx, Buffer.from(env.WINDOWS_CERTIFICATE, "base64"));
  try {
    // The password stays in the environment, out of the command line.
    const script =
      "$p = ConvertTo-SecureString $env:WINDOWS_CERTIFICATE_PASSWORD -AsPlainText -Force; " +
      `(Import-PfxCertificate -FilePath '${pfx}' -CertStoreLocation Cert:\\CurrentUser\\My -Password $p).Thumbprint`;
    const thumbprint = execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();
    if (!/^[0-9A-F]{40}$/i.test(thumbprint)) throw new Error("Could not import the Windows certificate");
    config.bundle.windows = {
      certificateThumbprint: thumbprint,
      digestAlgorithm: "sha256",
      timestampUrl: "http://timestamp.digicert.com",
    };
  } finally {
    rmSync(pfx, { force: true });
  }
}

for (const name of pass) {
  if (!env[name]) continue;
  // The delimiter form keeps values with line breaks intact.
  appendFileSync(env.GITHUB_ENV, `${name}<<__RESONA_END__\n${env[name]}\n__RESONA_END__\n`);
}
writeFileSync("src-tauri/signing.conf.json", JSON.stringify(config, null, 2));
console.log("Signing:", pass.join(", ") || "none", config.bundle.windows ? "+ Windows certificate" : "");
