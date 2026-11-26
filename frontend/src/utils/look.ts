import { useSyncExternalStore } from "react";

/** Two looks over the same components: the frontier theme, or the OpenFour website style ("official"). */
export type Look = "frontier" | "official";

const listeners = new Set<() => void>();
const current = (): Look => (document.documentElement.dataset.look === "official" ? "official" : "frontier");

export function setLook(look: Look) {
  document.documentElement.dataset.look = look;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", look === "official" ? "#000000" : "#3b2517");
  try {
    localStorage.setItem("cc-look", look);
  } catch {
    /* private mode: the look still applies for this visit */
  }
  listeners.forEach((l) => l());
}

export function useLook(): Look {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    current,
  );
}
