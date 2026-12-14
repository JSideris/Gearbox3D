import type {
  ScenarioCategory,
  ScenarioDefinition,
} from "../scenarios/types.js";

const CATEGORY_ORDER: Array<{ id: "all" | ScenarioCategory; label: string }> = [
  { id: "all", label: "All" },
  { id: "flagship", label: "Flagship" },
  { id: "intro", label: "Intro" },
  { id: "collision", label: "Collision" },
  { id: "contact", label: "Contact" },
  { id: "energy", label: "Energy" },
  { id: "machinery", label: "Machinery" },
  { id: "terrain", label: "Terrain" },
  { id: "buoyancy", label: "Buoyancy" },
  { id: "aerodynamics", label: "Aerodynamics" },
  { id: "queries", label: "Queries" },
  { id: "architecture", label: "Architecture" },
  { id: "stress", label: "Stress" },
];

export interface SidebarOptions {
  scenarios: ScenarioDefinition[];
  searchInput: HTMLInputElement;
  categoryContainer: HTMLElement;
  listContainer: HTMLElement;
  sceneSelect: HTMLSelectElement | null;
  onSelectScenario: (scenarioId: string) => void;
}

export class ScenarioSidebar {
  private readonly scenarios: ScenarioDefinition[];
  private readonly searchInput: HTMLInputElement;
  private readonly categoryContainer: HTMLElement;
  private readonly listContainer: HTMLElement;
  private readonly sceneSelect: HTMLSelectElement | null;
  private readonly onSelectScenario: (scenarioId: string) => void;

  private activeCategory: "all" | ScenarioCategory = "all";
  private searchQuery = "";
  private activeScenarioId = "";

  constructor(options: SidebarOptions) {
    this.scenarios = options.scenarios;
    this.searchInput = options.searchInput;
    this.categoryContainer = options.categoryContainer;
    this.listContainer = options.listContainer;
    this.sceneSelect = options.sceneSelect;
    this.onSelectScenario = options.onSelectScenario;

    this.populateSelect();
    this.bindEvents();
    this.render();
  }

  private populateSelect(): void {
    if (!this.sceneSelect) return;
    this.sceneSelect.innerHTML = "";
    for (const s of this.scenarios) {
      const opt = document.createElement("option");
      opt.value = s.id;
      opt.textContent = `${s.title} (rev ${s.revision})`;
      this.sceneSelect.append(opt);
    }
  }

  private bindEvents(): void {
    this.searchInput.addEventListener("input", () => {
      this.searchQuery = this.searchInput.value.trim().toLowerCase();
      this.render();
    });

    if (this.sceneSelect) {
      this.sceneSelect.addEventListener("change", () => {
        if (this.sceneSelect?.value) {
          this.onSelectScenario(this.sceneSelect.value);
        }
      });
    }
  }

  setActiveScenario(scenarioId: string): void {
    this.activeScenarioId = scenarioId;
    if (this.sceneSelect) {
      this.sceneSelect.value = scenarioId;
    }
    this.renderListOnly();
  }

  private matchesSearch(s: ScenarioDefinition): boolean {
    if (!this.searchQuery) return true;
    const hay = [
      s.id,
      s.title,
      s.summary,
      s.category,
      s.learningObjective,
      s.failureSignature ?? "",
      ...s.relatedTests,
      ...s.tags,
    ]
      .join(" ")
      .toLowerCase();
    return hay.includes(this.searchQuery);
  }

  private render(): void {
    this.renderCategories();
    this.renderListOnly();
  }

  private renderCategories(): void {
    const searchMatched = this.scenarios.filter((s) => this.matchesSearch(s));
    this.categoryContainer.innerHTML = "";

    for (const cat of CATEGORY_ORDER) {
      const count =
        cat.id === "all"
          ? searchMatched.length
          : searchMatched.filter((s) => s.category === cat.id).length;

      if (cat.id !== "all" && !this.scenarios.some((s) => s.category === cat.id)) {
        continue;
      }

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cat-pill";
      btn.dataset.category = cat.id;
      btn.setAttribute("aria-pressed", String(this.activeCategory === cat.id));
      btn.textContent = `${cat.label} (${count})`;
      btn.addEventListener("click", () => {
        this.activeCategory = cat.id;
        this.render();
      });
      this.categoryContainer.append(btn);
    }
  }

  private renderListOnly(): void {
    const filtered = this.scenarios.filter((s) => {
      if (!this.matchesSearch(s)) return false;
      if (this.activeCategory !== "all" && s.category !== this.activeCategory) {
        return false;
      }
      return true;
    });

    this.listContainer.innerHTML = "";

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "sidebar-empty";
      empty.textContent = "No matching scenarios.";
      this.listContainer.append(empty);
      return;
    }

    for (const s of filtered) {
      const hasRef = s.presets.some((p) => p.isReference);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "scenario-item";
      btn.dataset.scenarioId = s.id;
      btn.setAttribute("aria-current", s.id === this.activeScenarioId ? "true" : "false");

      const top = document.createElement("div");
      top.className = "scenario-item-head";

      const title = document.createElement("span");
      title.className = "scenario-item-title";
      title.textContent = s.title;

      const meta = document.createElement("span");
      meta.className = "scenario-item-meta";
      meta.textContent = `rev ${s.revision}${hasRef ? " ★" : ""}`;

      top.append(title, meta);

      const desc = document.createElement("span");
      desc.className = "scenario-item-desc";
      desc.textContent = s.summary;

      const catTag = document.createElement("span");
      catTag.className = "scenario-item-cat";
      catTag.textContent = s.category;

      btn.append(top, desc, catTag);
      btn.addEventListener("click", () => {
        this.onSelectScenario(s.id);
      });
      this.listContainer.append(btn);
    }
  }
}
