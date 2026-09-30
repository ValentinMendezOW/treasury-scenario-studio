import "server-only";

import { parse as parseCsv } from "csv-parse/sync";
import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";

import { DocumentParseError } from "./errors";
import {
  validateUploadedDocument,
  type SupportedDocumentKind,
  type UploadedDocumentInput,
} from "./validation";

const MAX_EXTRACTED_CHARACTERS = 200_000;
const MAX_CSV_ROWS = 5_000;
const MAX_CSV_COLUMNS = 100;
const MAX_PDF_PAGES = 250;
const MAX_DOCX_ENTRIES = 2_000;
const MAX_DOCX_UNCOMPRESSED_BYTES = 40 * 1024 * 1024;
const DEFAULT_PARSE_TIMEOUT_MS = 10_000;

export type ParsedDocument = {
  fileName: string;
  kind: SupportedDocumentKind;
  text: string;
  characterCount: number;
  truncated: boolean;
  warnings: string[];
  pageCount?: number;
};

function normalizeExtractedText(value: string) {
  return value
    .normalize("NFKC")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}

function decodeUtf8(bytes: Uint8Array) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new DocumentParseError("The text document is not valid UTF-8.");
  }
}

function extractCsv(bytes: Uint8Array) {
  const raw = decodeUtf8(bytes);
  const rows = parseCsv(raw, {
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
    max_record_size: 100_000,
    to_line: MAX_CSV_ROWS + 1,
  }) as unknown[][];
  const warnings: string[] = [];
  if (rows.length > MAX_CSV_ROWS) warnings.push(`Only the first ${MAX_CSV_ROWS} CSV rows were extracted.`);
  const boundedRows = rows.slice(0, MAX_CSV_ROWS).map((row) => {
    if (row.length > MAX_CSV_COLUMNS && !warnings.some((item) => item.includes("columns"))) {
      warnings.push(`Only the first ${MAX_CSV_COLUMNS} columns per CSV row were extracted.`);
    }
    return row
      .slice(0, MAX_CSV_COLUMNS)
      .map((cell) => String(cell).replace(/[\t\r\n]+/g, " ").trim())
      .join("\t");
  });
  return { text: boundedRows.join("\n"), warnings };
}

function configuredParseTimeoutMs() {
  const configured = Number(process.env.DOCUMENT_PARSE_TIMEOUT_MS ?? DEFAULT_PARSE_TIMEOUT_MS);
  return Number.isFinite(configured)
    ? Math.min(30_000, Math.max(1_000, Math.floor(configured)))
    : DEFAULT_PARSE_TIMEOUT_MS;
}

async function withParseTimeout<T>(label: string, operation: () => Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new DocumentParseError(`${label} parsing exceeded the safety time limit.`)),
          configuredParseTimeoutMs(),
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Rejects ZIP64, multi-disk, or highly expanded DOCX containers before Mammoth opens them. */
export function assertSafeDocxContainer(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minimumEocdOffset = Math.max(0, bytes.byteLength - 65_557);
  let eocdOffset = -1;
  for (let offset = bytes.byteLength - 22; offset >= minimumEocdOffset; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      eocdOffset = offset;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new DocumentParseError("The DOCX container is missing its ZIP directory.");
  }

  const disk = view.getUint16(eocdOffset + 4, true);
  const directoryDisk = view.getUint16(eocdOffset + 6, true);
  const entriesOnDisk = view.getUint16(eocdOffset + 8, true);
  const entryCount = view.getUint16(eocdOffset + 10, true);
  const directorySize = view.getUint32(eocdOffset + 12, true);
  const directoryOffset = view.getUint32(eocdOffset + 16, true);
  if (
    disk !== 0
    || directoryDisk !== 0
    || entriesOnDisk !== entryCount
    || entryCount === 0xffff
    || directorySize === 0xffffffff
    || directoryOffset === 0xffffffff
  ) {
    throw new DocumentParseError("Multi-disk and ZIP64 DOCX containers are not supported.");
  }
  if (entryCount === 0 || entryCount > MAX_DOCX_ENTRIES) {
    throw new DocumentParseError(`The DOCX container exceeds the ${MAX_DOCX_ENTRIES}-entry safety limit.`);
  }
  if (directoryOffset + directorySize > eocdOffset) {
    throw new DocumentParseError("The DOCX ZIP directory is invalid.");
  }

  let offset = directoryOffset;
  let totalUncompressedBytes = 0;
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > eocdOffset || view.getUint32(offset, true) !== 0x02014b50) {
      throw new DocumentParseError("The DOCX ZIP directory is invalid.");
    }
    const flags = view.getUint16(offset + 8, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const fileNameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    if ((flags & 0x1) !== 0) {
      throw new DocumentParseError("Encrypted DOCX containers are not supported.");
    }
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff) {
      throw new DocumentParseError("ZIP64 DOCX entries are not supported.");
    }
    totalUncompressedBytes += uncompressedSize;
    if (
      !Number.isSafeInteger(totalUncompressedBytes)
      || totalUncompressedBytes > MAX_DOCX_UNCOMPRESSED_BYTES
    ) {
      throw new DocumentParseError("The expanded DOCX content exceeds the safety limit.");
    }
    offset += 46 + fileNameLength + extraLength + commentLength;
  }
  if (offset !== directoryOffset + directorySize) {
    throw new DocumentParseError("The DOCX ZIP directory size is inconsistent.");
  }
}

export async function parseUploadedDocument(input: UploadedDocumentInput): Promise<ParsedDocument> {
  const document = validateUploadedDocument(input);

  try {
    let extracted = "";
    let warnings: string[] = [];
    let pageCount: number | undefined;

    switch (document.kind) {
      case "text":
      case "markdown":
        extracted = decodeUtf8(document.bytes);
        break;
      case "csv": {
        const result = extractCsv(document.bytes);
        extracted = result.text;
        warnings = result.warnings;
        break;
      }
      case "docx": {
        assertSafeDocxContainer(document.bytes);
        const result = await withParseTimeout("DOCX", () =>
          mammoth.extractRawText({ buffer: Buffer.from(document.bytes) }));
        extracted = result.value;
        warnings = result.messages
          .map((message) => normalizeExtractedText(message.message).slice(0, 300))
          .filter(Boolean);
        break;
      }
      case "pdf": {
        const pdf = await withParseTimeout("PDF", () => getDocumentProxy(document.bytes));
        if (!Number.isSafeInteger(pdf.numPages) || pdf.numPages <= 0 || pdf.numPages > MAX_PDF_PAGES) {
          throw new DocumentParseError(`PDF documents are limited to ${MAX_PDF_PAGES} pages.`);
        }
        const result = await withParseTimeout("PDF", () => extractText(pdf, { mergePages: true }));
        extracted = Array.isArray(result.text) ? result.text.join("\n\n") : result.text;
        pageCount = pdf.numPages;
        break;
      }
    }

    const normalized = normalizeExtractedText(extracted);
    if (!normalized) {
      throw new DocumentParseError(
        "No extractable text was found. Scanned images require OCR, which this prototype does not perform.",
      );
    }
    const truncated = normalized.length > MAX_EXTRACTED_CHARACTERS;
    if (truncated) warnings.push("Extracted text was truncated to the document safety limit.");
    const result: ParsedDocument = {
      fileName: document.safeName,
      kind: document.kind,
      text: normalized.slice(0, MAX_EXTRACTED_CHARACTERS),
      characterCount: Math.min(normalized.length, MAX_EXTRACTED_CHARACTERS),
      truncated,
      warnings: warnings.slice(0, 25),
    };
    if (pageCount !== undefined) result.pageCount = pageCount;
    return result;
  } catch (error) {
    if (error instanceof DocumentParseError) throw error;
    throw new DocumentParseError(
      `The ${document.kind.toUpperCase()} document could not be parsed. Confirm that it is not encrypted or damaged.`,
    );
  }
}
