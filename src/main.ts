import "./styles.css";

const app = document.getElementById("app");
if (!app) throw new Error("#app root missing");

app.innerHTML = `
  <header class="topbar">
    <div class="brand">ring-motion</div>
    <div class="status" id="status">
      <span class="dot dot-idle"></span>
      <span class="status-text">not connected</span>
    </div>
  </header>
  <main class="content">
    <p class="placeholder">Scaffold ready. Next commit wires up Web Bluetooth.</p>
  </main>
`;
