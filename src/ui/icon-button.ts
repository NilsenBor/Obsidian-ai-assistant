import { setIcon } from "obsidian";

export function iconButton(
  parent: HTMLElement,
  label: string,
  icon: string,
  onClick: () => void,
): HTMLButtonElement {
  const button = parent.createEl("button", {
    cls: "clickable-icon ai-assistant-icon-button",
    attr: { type: "button", "aria-label": label, title: label },
  });
  setIcon(button, icon);
  button.addEventListener("click", onClick);
  return button;
}
