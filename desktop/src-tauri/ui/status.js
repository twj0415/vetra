const labels = {
  starting: "\u6b63\u5728\u542f\u52a8",
  ready: "\u5df2\u5c31\u7eea",
  draining: "\u6b63\u5728\u9000\u51fa",
  stopped: "\u5df2\u505c\u6b62",
  failed: "\u8fd0\u884c\u5931\u8d25",
};
const status = document.querySelector("#status");
const detail = document.querySelector("#detail");

async function refresh() {
  try {
    const current = await window.__TAURI__.core.invoke("runtime_status");
    status.textContent = labels[current.state] ?? labels.failed;
    detail.textContent = current.reason ?? current.stage ?? "";
    if (current.state !== "stopped" && current.state !== "failed") setTimeout(refresh, 250);
  } catch {
    status.textContent = labels.failed;
    detail.textContent = "status_unavailable";
  }
}

void refresh();
