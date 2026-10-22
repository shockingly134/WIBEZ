/** Complete the web preview's native-like theme without changing OS controls. */
export function applyBrowserTheme(colors: { focus: string; text: string; surfaceAlt: string; violetSoft: string }, scheme: string) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.style.colorScheme = scheme;
  for (const [key, color] of Object.entries(colors)) root.style.setProperty(`--wibez-${key}`, color);
  if (document.getElementById("wibez-browser-theme")) return;
  const style = document.createElement("style");
  style.id = "wibez-browser-theme";
  style.textContent = `
    ::selection { background: var(--wibez-violetSoft); color: var(--wibez-text); }
    input, textarea { caret-color: var(--wibez-focus); }
    :focus:not(:focus-visible) { outline: none !important; }
    :focus-visible { outline: 2px solid var(--wibez-focus); outline-offset: 3px; }
    * { scrollbar-color: var(--wibez-focus) var(--wibez-surfaceAlt); scrollbar-width: thin; }
    a { text-underline-offset: .2em; }
  `;
  document.head.appendChild(style);
}
