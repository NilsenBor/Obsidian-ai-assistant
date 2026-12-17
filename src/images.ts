function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      resolve(typeof reader.result === "string" ? reader.result : "");
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error("Could not read the image."));
    };
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

export async function fileToDataUrl(
  file: File,
  maxDimension = 1600,
): Promise<string> {
  const original = await readFileAsDataUrl(file);

  if (
    !file.type.startsWith("image/") ||
    file.type === "image/gif" ||
    file.type === "image/svg+xml"
  ) {
    return original;
  }

  const image = await loadImage(original);

  if (!image || !image.width || !image.height) {
    return original;
  }

  const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));

  if (scale === 1 && original.length <= 2_000_000) {
    return original;
  }

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));

  const context = canvas.getContext("2d");

  if (!context) {
    return original;
  }

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  return canvas.toDataURL("image/jpeg", 0.85);
}

export function getImageFilesFromDataTransfer(
  dataTransfer: DataTransfer | null,
): File[] {
  if (!dataTransfer) {
    return [];
  }

  const files = Array.from(dataTransfer.files).filter((file) =>
    file.type.startsWith("image/"),
  );

  if (files.length) {
    return files;
  }

  const fromItems: File[] = [];

  for (let index = 0; index < dataTransfer.items.length; index += 1) {
    const item = dataTransfer.items[index];

    if (item.kind === "file" && item.type.startsWith("image/")) {
      const file = item.getAsFile();

      if (file) {
        fromItems.push(file);
      }
    }
  }

  return fromItems;
}

export function renderImagePreviews(
  container: HTMLElement,
  images: string[],
  onRemove: (index: number) => void,
): void {
  container.empty();

  images.forEach((src, index) => {
    const item = container.createDiv({ cls: "ai-assistant-attachment" });
    item.createEl("img", { attr: { src, alt: "Attached image" } });

    const removeButton = item.createEl("button", {
      cls: "ai-assistant-attachment-remove",
      text: "×",
      attr: { type: "button", "aria-label": "Remove image" },
    });

    removeButton.addEventListener("click", () => onRemove(index));
  });
}
