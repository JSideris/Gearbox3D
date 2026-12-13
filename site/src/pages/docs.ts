import {
  initCopyButtons,
  initSiteNavigation,
  resolveSiteUrl,
} from "../shell/navigation.js";

function initDocsQuickstart(): void {
  const example = document.querySelector<HTMLElement>("pre code");
  const npmBtn = document.querySelector<HTMLButtonElement>("#npm");
  const standaloneBtn =
    document.querySelector<HTMLButtonElement>("#standalone");
  const link = document.querySelector<HTMLAnchorElement>("#package");

  if (!example || !npmBtn || !standaloneBtn || !link) return;

  const htmlCode = example.textContent ?? "";
  const moduleCode =
    'import engine from "gearbox3d";\n\n' +
    htmlCode
      .split("\n")
      .slice(3, -1)
      .map((line) => line.slice(2))
      .join("\n");
  const npmUrl = link.href;

  function showExample(useNpm: boolean): void {
    example!.textContent = useNpm ? moduleCode : htmlCode;
    npmBtn!.setAttribute("aria-pressed", String(useNpm));
    standaloneBtn!.setAttribute("aria-pressed", String(!useNpm));
    link!.href = useNpm ? npmUrl : resolveSiteUrl("gearbox3d.js");
    link!.toggleAttribute("download", !useNpm);
    link!.textContent = useNpm ? "View on npm ↗" : "Download gearbox3d.js ↓";
  }

  npmBtn.onclick = () => showExample(true);
  standaloneBtn.onclick = () => showExample(false);
  showExample(true);
}

initSiteNavigation("docs");
initCopyButtons();
initDocsQuickstart();
