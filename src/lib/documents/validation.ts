import { getServerEnvironment } from "@/lib/server-env";

export const SUPPORTED_DOCUMENT_TYPES = {
  ".txt": { kind: "text", mimeTypes: ["text/plain"] },
  ".md": { kind: "markdown", mimeTypes: ["text/markdown", "text/plain"] },
  ".csv": { kind: "csv", mimeTypes: ["text/csv", "application/csv"] },
  ".pdf": { kind: "pdf", mimeTypes: ["application/pdf"] },
  ".docx": {
    kind: "docx",
    mimeTypes: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  },
} as const;

export type SupportedDocumentExtension = keyof typeof SUPPORTED_DOCUMENT_TYPES;
export type SupportedDocumentKind =
  (typeof SUPPORTED_DOCUMENT_TYPES)[SupportedDocumentExtension]["kind"];

export type UploadedDocumentInput = {
  name: string;
  mimeType: string;
  size: number;
  bytes: Uint8Array;
};

export type ValidatedDocument = UploadedDocumentInput & {
  safeName: string;
  extension: SupportedDocumentExtension;
  kind: SupportedDocumentKind;
};

export type DocumentValidationCode =
  | "EMPTY_FILE"
  | "FILE_TOO_LARGE"
  | "UNSUPPORTED_EXTENSION"
  | "UNSUPPORTED_MIME_TYPE"
  | "CONTENT_MISMATCH"
  | "INVALID_FILENAME";

export class DocumentValidationError extends Error {
  constructor(
    readonly code: DocumentValidationCode,
    message: string,
  ) {
    super(message);
    this.name = "DocumentValidationError";
  }
}

function configuredMaxBytes() {
  return Math.floor(getServerEnvironment().MAX_UPLOAD_MB * 1024 * 1024);
}

function documentExtension(name: string) {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot).toLowerCase() : "";
}

export function sanitizeDocumentFilename(name: string) {
  const baseName = name.normalize("NFKC").split(/[\\/]/).pop()?.trim() ?? "";
  const normalized = baseName
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069<>:"|?*]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^\.+/, "")
    .trim();
  const extensionIndex = normalized.lastIndexOf(".");
  const extension =
    extensionIndex > 0 && normalized.length - extensionIndex <= 16
      ? normalized.slice(extensionIndex)
      : "";
  const cleaned =
    normalized.length <= 160
      ? normalized
      : `${normalized.slice(0, Math.max(1, 160 - extension.length))}${extension}`;
  if (!cleaned || cleaned === "." || cleaned === "..") {
    throw new DocumentValidationError("INVALID_FILENAME", "The uploaded file name is invalid.");
  }
  return cleaned;
}

function hasPrefix(bytes: Uint8Array, prefix: readonly number[]) {
  return prefix.every((value, index) => bytes[index] === value);
}

function validateSignature(kind: SupportedDocumentKind, bytes: Uint8Array) {
  if (kind === "pdf" && !hasPrefix(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    throw new DocumentValidationError(
      "CONTENT_MISMATCH",
      "The file does not contain a valid PDF signature.",
    );
  }
  if (kind === "docx" && !hasPrefix(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    throw new DocumentValidationError(
      "CONTENT_MISMATCH",
      "The file does not contain a valid DOCX container.",
    );
  }
  if ((kind === "text" || kind === "markdown" || kind === "csv") && bytes.slice(0, 8_192).includes(0)) {
    throw new DocumentValidationError(
      "CONTENT_MISMATCH",
      "The uploaded text file appears to contain binary data.",
    );
  }
}

export function validateUploadedDocument(
  input: UploadedDocumentInput,
  options: { maxBytes?: number } = {},
): ValidatedDocument {
  const safeName = sanitizeDocumentFilename(input.name);
  const size = input.size;
  if (!Number.isSafeInteger(size) || size <= 0 || input.bytes.byteLength === 0) {
    throw new DocumentValidationError("EMPTY_FILE", "Choose a non-empty document to upload.");
  }
  if (size !== input.bytes.byteLength) {
    throw new DocumentValidationError(
      "CONTENT_MISMATCH",
      "The uploaded file size did not match its contents.",
    );
  }

  const maxBytes = Math.max(1, options.maxBytes ?? configuredMaxBytes());
  if (size > maxBytes) {
    throw new DocumentValidationError(
      "FILE_TOO_LARGE",
      `The file exceeds the ${Math.ceil(maxBytes / 1024 / 1024)} MB upload limit.`,
    );
  }

  const extension = documentExtension(safeName);
  if (!(extension in SUPPORTED_DOCUMENT_TYPES)) {
    throw new DocumentValidationError(
      "UNSUPPORTED_EXTENSION",
      "Use a TXT, Markdown, CSV, PDF, or DOCX document.",
    );
  }
  const supportedExtension = extension as SupportedDocumentExtension;
  const definition = SUPPORTED_DOCUMENT_TYPES[supportedExtension];
  const mimeType = input.mimeType.toLowerCase().split(";", 1)[0]?.trim() ?? "";
  if (!(definition.mimeTypes as readonly string[]).includes(mimeType)) {
    throw new DocumentValidationError(
      "UNSUPPORTED_MIME_TYPE",
      `The declared content type is not valid for ${supportedExtension} files.`,
    );
  }

  validateSignature(definition.kind, input.bytes);
  return {
    ...input,
    mimeType,
    safeName,
    extension: supportedExtension,
    kind: definition.kind,
  };
}
