import { mountConnectTab } from "./connect";
import { mountActivitiesTab } from "./record";

type TabId = "connect" | "activities" | "live";

interface Tab {
  id: TabId;
  label: string;
}

const TABS: Tab[] = [
  { id: "connect", label: "Connect" },
  { id: "activities", label: "Activities" },
  { id: "live", label: "Live" },
];

export function mountShell(root: HTMLElement): void {
  root.innerHTML = `
    <header class="topbar">
      <div class="brand">ring-motion</div>
      <nav class="tabs" id="tabs">
        ${TABS.map((tab) => `<button class="tab" data-tab="${tab.id}" type="button">${tab.label}</button>`).join("")}
      </nav>
      <div class="status" id="status">
        <span class="dot dot-idle" id="status-dot"></span>
        <span class="status-text" id="status-text">not connected</span>
      </div>
    </header>
    <main class="content">
      <div id="tab-content"></div>
    </main>
  `;

  const statusDot = document.getElementById("status-dot") as HTMLSpanElement;
  const statusText = document.getElementById("status-text") as HTMLSpanElement;
  const content = document.getElementById("tab-content") as HTMLDivElement;
  const tabs = document.getElementById("tabs") as HTMLDivElement;

  const status = {
    set(kind: "idle" | "good" | "warn" | "bad", text: string) {
      statusDot.className = `dot dot-${kind}`;
      statusText.textContent = text;
    },
  };
  status.set("idle", "not connected");

  let cleanup: (() => void) | null = null;
  let activeTab: TabId = "connect";

  function activate(tab: TabId): void {
    if (cleanup) {
      cleanup();
      cleanup = null;
    }
    activeTab = tab;
    tabs.querySelectorAll<HTMLButtonElement>(".tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tab);
    });
    if (tab === "connect") cleanup = mountConnectTab(content, status);
    else if (tab === "activities") cleanup = mountActivitiesTab(content);
    else content.innerHTML = `<section class="panel"><p class="muted">Live detection lands in the next commit.</p></section>`;
  }

  tabs.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const id = target.dataset.tab as TabId | undefined;
    if (id && id !== activeTab) activate(id);
  });

  activate("connect");
}
