import { parseUploadedDocument } from "@/lib/documents";
import { getServerEnvironment } from "@/lib/server-env";
import { persistParsedDocument } from "@/app/api/state/store";

import {
  aiErrorResponse,
  aiJson,
  enforceRequestBoundary,
  SafeRequestError,
} from "../_shared";

function maxMultipartBytes() {
  return Math.floor(getServerEnvironment().MAX_UPLOAD_MB * 1024 * 1024 + 256_000);
}

export async function POST(request: Request) {
  try {
    enforceRequestBoundary(request, "document");
    const declaredSizeHeader = request.headers.get("content-length");
    if (!declaredSizeHeader) {
      throw new SafeRequestError(411, "A Content-Length header is required for document uploads.");
    }
    const declaredSize = Number(declaredSizeHeader);
    if (!Number.isSafeInteger(declaredSize) || declaredSize <= 0) {
      throw new SafeRequestError(400, "The document upload size is invalid.");
    }
    if (declaredSize > maxMultipartBytes()) {
      throw new SafeRequestError(413, "The document upload is too large.");
    }
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
      throw new SafeRequestError(415, "Upload the document as multipart form data.");
    }

    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new SafeRequestError(400, "Choose a document to upload.");
    }
    if (file.size > maxMultipartBytes()) {
      throw new SafeRequestError(413, "The document upload is too large.");
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = await parseUploadedDocument({
      name: file.name,
      mimeType: file.type,
      size: file.size,
      bytes,
    });
    const persisted = persistParsedDocument({
      fileName: result.fileName,
      mimeType: file.type,
      size: file.size,
      text: result.text,
      pageCount: result.pageCount,
      actor: "demo-user",
    });
    return aiJson({ ok: true, document: { ...result, ...persisted } });
  } catch (error) {
    return aiErrorResponse(error);
  }
}
