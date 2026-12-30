import { getImageFilesFromDataTransfer } from "../utils/images";

interface PromptFormCallbacks {
  submit(): void;
  generate(): void;
  paste(event: ClipboardEvent): void;
  attach(files: File[]): void;
}

export function renderPromptForm(
  modal: HTMLElement,
  content: HTMLElement,
  selectedText: string,
  callbacks: PromptFormCallbacks,
) {
  if (selectedText.trim()) {
    const details = content.createEl("details", {
      cls: "ai-assistant-selected",
    });

    details.createEl("summary", {
      text: `Selected text (${selectedText.length} characters)`,
    });
    details.createEl("div", {
      cls: "ai-assistant-selected-body",
      text: selectedText,
    });
  }

  const attachments = content.createDiv({
    cls: "ai-assistant-attachments",
  });

  const promptInput = content.createEl("textarea", {
    cls: "ai-assistant-modal-prompt",
    attr: {
      rows: "5",
      placeholder:
        "Describe what to do. You can attach images and leave this empty.",
    },
  });

  promptInput.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void callbacks.submit();
    }
  });

  const controls = content.createDiv({
    cls: "ai-assistant-modal-controls",
  });

  const attachButton = controls.createEl("button", {
    text: "Attach image",
    attr: { type: "button" },
  });
  attachButton.addEventListener("click", () => {
    fileInput.click();
  });

  const fileInput = controls.createEl("input", {
    cls: "ai-assistant-file-input",
    attr: { type: "file", accept: "image/*" },
  });
  fileInput.multiple = true;
  fileInput.style.display = "none";
  fileInput.addEventListener("change", () => {
    const files = fileInput.files
      ? Array.from(fileInput.files).filter((file) =>
          file.type.startsWith("image/"),
        )
      : [];

    fileInput.value = "";

    if (files.length) {
      void callbacks.attach(files);
    }
  });

  const sendButton = controls.createEl("button", {
    text: "Generate",
    cls: "mod-cta",
    attr: { type: "button" },
  });
  sendButton.addEventListener("click", () => {
    callbacks.generate();
  });

  const result = content.createDiv({ cls: "ai-assistant-result" });
  result.style.display = "none";

  const error = content.createDiv({ cls: "ai-assistant-error-box" });
  error.style.display = "none";

  modal.addEventListener("paste", (event) => {
    callbacks.paste(event);
  });

  modal.addEventListener("dragover", (event) => {
    if (event.dataTransfer?.types.includes("Files")) {
      event.preventDefault();
    }
  });

  modal.addEventListener("drop", (event) => {
    const files = getImageFilesFromDataTransfer(event.dataTransfer);

    if (!files.length) {
      return;
    }

    event.preventDefault();
    void callbacks.attach(files);
  });

  return { attachments, promptInput, attachButton, sendButton, result, error };
}
