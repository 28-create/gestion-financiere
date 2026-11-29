import { useEffect } from "react";
import type { Language } from "./locales.ts";
import { confirmDialog } from "./ui/Feedback.tsx";

const dirtySources = new Set<symbol>();

export function hasUnsavedChanges(): boolean {
  return dirtySources.size > 0;
}

export async function confirmUnsavedNavigation(language: Language): Promise<boolean> {
  if (!dirtySources.size) return true;
  const message =
    language === "fr"
      ? "Abandonner les modifications non enregistrées ?"
      : language === "he"
        ? "לוותר על שינויים שלא נשמרו?"
        : "Discard unsaved changes?";
  return confirmDialog({ message, language, danger: true });
}

export function useUnsavedChanges(dirty: boolean, _language: Language): void {
  useEffect(() => {
    if (!dirty) return;
    const token = Symbol("unsaved");
    dirtySources.add(token);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      dirtySources.delete(token);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [dirty]);
}
