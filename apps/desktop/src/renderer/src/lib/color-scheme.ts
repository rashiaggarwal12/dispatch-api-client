import { useSyncExternalStore } from "react";

const query = "(prefers-color-scheme: light)";

function subscribe(onChange: () => void): () => void {
  const media = window.matchMedia(query);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/** The scheme in use. Main sets it from Settings through `nativeTheme`, so CSS and this agree. */
export function useColorScheme(): "dark" | "light" {
  return useSyncExternalStore(subscribe, () =>
    window.matchMedia(query).matches ? "light" : "dark",
  );
}
