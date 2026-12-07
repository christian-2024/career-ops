// Prefetch do texto de vagas em SPAs (Gupy etc.) com o extrator Playwright local.
//
// O worker headless nao tem Playwright e o WebFetch devolve so o shell da SPA,
// o que fazia a avaliacao parar pedindo a vaga colada. Aqui o servidor roda
// `browser-extract.mjs --mode jd` ANTES de iniciar o worker e entrega o texto
// literal no prompt (como dado nao confiavel).
import { execFile } from "node:child_process";
import path from "node:path";

const SPA_HOST_RE = /(^|\.)gupy\.io$/i;
const TIMEOUT_MS = 60_000;

/** @param {string} input */
export function isSpaPostingUrl(input) {
  try {
    const u = new URL(input);
    return (u.protocol === "https:" || u.protocol === "http:") && SPA_HOST_RE.test(u.hostname);
  } catch {
    return false;
  }
}

/**
 * @param {string} url
 * @param {string} codeRoot checkout que contem browser-extract.mjs
 * @returns {Promise<string | null>} texto da vaga, ou null se o extrator falhar
 */
export function prefetchSpaJd(url, codeRoot) {
  if (!isSpaPostingUrl(url)) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [path.join(codeRoot, "browser-extract.mjs"), url, "--mode", "jd", "--max-chars", "20000"],
      { cwd: codeRoot, timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err && !stdout) return resolve(null);
        try {
          const out = JSON.parse(stdout);
          if (out.error || typeof out.text !== "string" || out.text.trim().length < 200) return resolve(null);
          resolve(`${out.title ? `${out.title}\n\n` : ""}${out.text}`);
        } catch {
          resolve(null);
        }
      },
    );
  });
}
