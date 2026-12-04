'use strict';

const inset = 9;
const sidebarSpace = 229;
const compactSpace = 41;

function createViewport(collapsed, refresh) {
  let sidebar = collapsed ? 1 : 0;
  let offset = 0;
  let sidebarFlight;
  let tabFlight;
  let timer;

  function advance(flight, now) {
    const progress = Math.min(1, (now - flight.started) / flight.duration);
    return progress === 1 ? flight.to : flight.to + (flight.from - flight.to) * (1 - progress) ** 3;
  }

  function tick() {
    const now = performance.now();
    if (sidebarFlight) {
      sidebar = advance(sidebarFlight, now);
      if (sidebar === sidebarFlight.to) sidebarFlight = undefined;
    }
    if (tabFlight) {
      offset = advance(tabFlight, now);
      if (offset === 0) tabFlight = undefined;
    }
    refresh();
    if (!sidebarFlight && !tabFlight) { clearInterval(timer); timer = undefined; }
  }

  function schedule() {
    if (!timer) timer = setInterval(tick, 16);
  }

  function position() {
    return { x: inset + Math.round(sidebarSpace * (1 - sidebar)), y: inset + Math.round(compactSpace * sidebar) };
  }

  return {
    position,
    bounds(width, height, fullscreen) {
      if (fullscreen) return { x: 0, y: 0, width, height };
      const { x, y } = position();
      return { x: x + 1, y: y + 1 + Math.round(offset),
        width: Math.max(0, width - x - inset - 2), height: Math.max(0, height - y - inset - 2) };
    },
    sidebar(collapsed, animate) {
      const to = collapsed ? 1 : 0;
      sidebarFlight = animate && to !== sidebar ? { from: sidebar, to, started: performance.now(), duration: 180 } : undefined;
      if (!sidebarFlight) sidebar = to;
      else schedule();
      refresh();
    },
    tab(animate) {
      offset = animate ? 7 : 0;
      tabFlight = animate ? { from: offset, to: 0, started: performance.now(), duration: 155 } : undefined;
      if (tabFlight) schedule();
      refresh();
    },
    close() { clearInterval(timer); }
  };
}

module.exports = { createViewport };
