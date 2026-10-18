import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const files = execFileSync("git", ["ls-files"], { encoding: "utf8" })
  .split("\n")
  .filter(Boolean)
  .filter((file) => !file.endsWith(".lock") && !file.endsWith(".png") && !file.endsWith(".jpg") && !file.endsWith(".jpeg"));

const patterns = [
  { name: "private key", pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: "Nebius-like token", pattern: /\bv1\.[A-Za-z0-9_-]{30,}\b/ },
  { name: "OpenAI-like key", pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
  { name: "Google API key", pattern: /\bAIza[A-Za-z0-9_-]{30,}\b/ },
  { name: "GitHub token", pattern: /\b(?:ghp|github_pat)_[A-Za-z0-9_]{20,}\b/ },
  { name: "Slack token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/ },
  { name: "secret assignment", pattern: /\b(?:NEBIUS_API_KEY|TAVILY_API_KEY|LANGCHAIN_API_KEY|RESEND_API_KEY)\s*[=:][ \t]*(?!(?:process\.env\.)|(?:\$\{))[^$<{\s\r\n][^\r\n\s]{12,}/ },
];

const findings = [];
for (const file of files) {
  let text;
  try { text = readFileSync(file, "utf8"); } catch { continue; }
  for (const { name, pattern } of patterns) {
    if (pattern.test(text)) findings.push(`${file}: ${name}`);
  }
}

if (findings.length) {
  console.error("Potential secrets found in tracked files:");
  for (const finding of findings) console.error(`- ${finding}`);
  process.exit(1);
}
console.log(`Secret scan passed (${files.length} tracked text files checked).`);
