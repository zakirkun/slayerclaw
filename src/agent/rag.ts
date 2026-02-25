import { createLogger } from "../utils/logger.js";

const logger = createLogger("agent:rag");

// ============================================================
// RAG — Retrieval Augmented Generation
// ============================================================
// Auto-detects documents in chat messages, chunks them,
// and retrieves relevant chunks per query using BM25 scoring.

// ---- Types ----

export interface DocumentChunk {
  id: string;
  docId: string;
  docName: string;
  content: string;
  index: number;
  tokens: number; // approximate
}

export interface Document {
  id: string;
  name: string;
  source: string; // filename, url, or "paste"
  mimeType: string;
  addedAt: number;
  chunkCount: number;
  totalChars: number;
}

export interface RagContext {
  query: string;
  chunks: DocumentChunk[];
  docs: Document[];
}

// ---- Detection thresholds ----
const MIN_DOCUMENT_CHARS = 800;      // Min length to be treated as a document
const CHUNK_SIZE = 600;              // Target chars per chunk
const CHUNK_OVERLAP = 100;           // Overlap between chunks
const MAX_RETRIEVED_CHUNKS = 5;      // Max chunks to inject per query
const MAX_DOCS_PER_SESSION = 10;     // Max documents stored per session

// ============================================================
// Document Detection
// ============================================================

export interface DetectedDocument {
  isDocument: boolean;
  name: string;
  source: "paste" | "url" | "code" | "file";
  mimeType: string;
  content: string;
}

/**
 * Analyze a user message to determine if it contains a document.
 */
export function detectDocument(message: string): DetectedDocument | null {
  // Too short to be a document
  if (message.trim().length < MIN_DOCUMENT_CHARS) return null;

  // Check for explicit document markers
  const docMarkers = [
    /^(here is|here's|this is|below is|berikut|ini adalah)\s+(the|my|a|an|sebuah)?\s*(document|file|code|text|content|artikel|dokumen|kode|teks)/i,
    /^(document|file|content|artikel|dokumen):\s*\n/i,
    /^---\s*\n/m,
  ];

  for (const marker of docMarkers) {
    if (marker.test(message)) {
      return {
        isDocument: true,
        name: extractDocumentTitle(message),
        source: "paste",
        mimeType: detectMimeType(message),
        content: message,
      };
    }
  }

  // Check for multiple markdown headers (not necessarily consecutive)
  const headerMatches = message.match(/^#{1,6}\s+.+/gm);
  if (headerMatches && headerMatches.length >= 3 && message.length > MIN_DOCUMENT_CHARS) {
    return {
      isDocument: true,
      name: extractDocumentTitle(message),
      source: "paste",
      mimeType: "text/markdown",
      content: message,
    };
  }

  // Check for large code block
  const codeBlockMatch = message.match(/```[\w]*\n([\s\S]{400,})```/);
  if (codeBlockMatch) {
    const lang = message.match(/```(\w+)/)?.[1] ?? "code";
    return {
      isDocument: true,
      name: `Code snippet (${lang})`,
      source: "code",
      mimeType: "text/code",
      content: codeBlockMatch[1],
    };
  }

  // Large multi-paragraph text
  const paragraphs = message.split(/\n{2,}/).filter((p) => p.trim().length > 50);
  if (paragraphs.length >= 3 && message.length > MIN_DOCUMENT_CHARS) {
    return {
      isDocument: true,
      name: extractDocumentTitle(message),
      source: "paste",
      mimeType: detectMimeType(message),
      content: message,
    };
  }

  // URL pointing to a document
  const urlMatch = message.match(/https?:\/\/\S+\.(pdf|md|txt|html?|docx?)\b/i);
  if (urlMatch) {
    return {
      isDocument: true,
      name: urlMatch[0].split("/").pop() ?? "linked-document",
      source: "url",
      mimeType: `application/${urlMatch[1]}`,
      content: message,
    };
  }

  return null;
}

function extractDocumentTitle(text: string): string {
  // Try first heading
  const headingMatch = text.match(/^#{1,3}\s+(.+)/m);
  if (headingMatch) return headingMatch[1].trim();

  // Try first line if short enough
  const firstLine = text.split("\n")[0].trim();
  if (firstLine.length > 0 && firstLine.length < 80) return firstLine;

  // Fallback
  return `Document (${new Date().toLocaleDateString("id-ID")})`;
}

function detectMimeType(text: string): string {
  if (/^#{1,6}\s/m.test(text)) return "text/markdown";
  if (/^<(!DOCTYPE|html|head|body)/i.test(text)) return "text/html";
  if (/^\{[\s\S]*\}$/.test(text.trim()) || /^\[[\s\S]*\]$/.test(text.trim())) return "application/json";
  if (/^(import|export|const|let|var|function|class)\s/m.test(text)) return "text/code";
  return "text/plain";
}

// ============================================================
// Text Chunking
// ============================================================

/**
 * Split text into overlapping chunks for retrieval.
 */
export function chunkText(
  text: string,
  chunkSize = CHUNK_SIZE,
  overlap = CHUNK_OVERLAP
): string[] {
  const chunks: string[] = [];

  // Try splitting by paragraphs first
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  let currentChunk = "";

  for (const para of paragraphs) {
    if (currentChunk.length + para.length + 2 <= chunkSize) {
      currentChunk += (currentChunk ? "\n\n" : "") + para;
    } else {
      if (currentChunk) {
        chunks.push(currentChunk);
        // Start new chunk with overlap
        const words = currentChunk.split(/\s+/);
        const overlapWords = words.slice(-Math.floor(overlap / 6));
        currentChunk = overlapWords.join(" ") + "\n\n" + para;
      } else {
        // Para itself is too long — split by sentences
        const sentences = para.match(/[^.!?]+[.!?]+/g) ?? [para];
        for (const sent of sentences) {
          if (currentChunk.length + sent.length > chunkSize) {
            if (currentChunk) chunks.push(currentChunk.trim());
            currentChunk = sent;
          } else {
            currentChunk += " " + sent;
          }
        }
      }
    }
  }

  if (currentChunk.trim()) chunks.push(currentChunk.trim());

  return chunks.filter((c) => c.length > 20);
}

// ============================================================
// BM25-like Retrieval
// ============================================================

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s_àáâãäåæçèéêëìíîïðñòóôõöøùúûüýþÿ]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2)
    .map((t) => t.slice(0, 30)); // Cap token length
}

function buildIdf(allChunks: DocumentChunk[]): Map<string, number> {
  const df = new Map<string, number>();
  const N = allChunks.length;

  for (const chunk of allChunks) {
    const terms = new Set(tokenize(chunk.content));
    for (const term of terms) {
      df.set(term, (df.get(term) ?? 0) + 1);
    }
  }

  const idf = new Map<string, number>();
  for (const [term, freq] of df) {
    idf.set(term, Math.log((N - freq + 0.5) / (freq + 0.5) + 1));
  }
  return idf;
}

/**
 * Score a chunk against a query using BM25.
 */
function bm25Score(
  query: string,
  chunk: string,
  idf: Map<string, number>,
  avgChunkLen: number,
  k1 = 1.5,
  b = 0.75
): number {
  const queryTerms = tokenize(query);
  const chunkTerms = tokenize(chunk);
  const chunkLen = chunkTerms.length;

  // Term frequency map
  const tf = new Map<string, number>();
  for (const term of chunkTerms) {
    tf.set(term, (tf.get(term) ?? 0) + 1);
  }

  let score = 0;
  for (const term of new Set(queryTerms)) {
    const termTf = tf.get(term) ?? 0;
    if (termTf === 0) continue;
    const termIdf = idf.get(term) ?? 0;
    const numerator = termTf * (k1 + 1);
    const denominator = termTf + k1 * (1 - b + b * (chunkLen / avgChunkLen));
    score += termIdf * (numerator / denominator);
  }

  return score;
}

// ============================================================
// RAG Engine (per-session document store)
// ============================================================

export class RagEngine {
  private documents = new Map<string, Document[]>();       // sessionId → docs
  private chunks = new Map<string, DocumentChunk[]>();     // sessionId → chunks

  // ---- Add Document ----

  addDocument(
    sessionId: string,
    content: string,
    name: string,
    source: string,
    mimeType: string
  ): Document {
    const docId = `doc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    // Chunk the content
    const rawChunks = chunkText(content);
    const docChunks: DocumentChunk[] = rawChunks.map((text, idx) => ({
      id: `${docId}_${idx}`,
      docId,
      docName: name,
      content: text,
      index: idx,
      tokens: Math.ceil(text.length / 4), // rough token estimate
    }));

    const doc: Document = {
      id: docId,
      name,
      source,
      mimeType,
      addedAt: Date.now(),
      chunkCount: docChunks.length,
      totalChars: content.length,
    };

    // Store
    const sessionDocs = this.documents.get(sessionId) ?? [];
    const sessionChunks = this.chunks.get(sessionId) ?? [];

    sessionDocs.push(doc);
    sessionChunks.push(...docChunks);

    // Limit docs per session
    if (sessionDocs.length > MAX_DOCS_PER_SESSION) {
      const removed = sessionDocs.shift()!;
      this.chunks.set(
        sessionId,
        sessionChunks.filter((c) => c.docId !== removed.id)
      );
    }

    this.documents.set(sessionId, sessionDocs);
    this.chunks.set(sessionId, [...(this.chunks.get(sessionId) ?? []), ...docChunks].filter((c) => c.docId !== ""));

    logger.info(`RAG: added doc "${name}" for session ${sessionId} (${docChunks.length} chunks, ${content.length} chars)`);
    return doc;
  }

  // ---- Retrieve ----

  retrieve(sessionId: string, query: string, topK = MAX_RETRIEVED_CHUNKS): DocumentChunk[] {
    const chunks = this.chunks.get(sessionId);
    if (!chunks || chunks.length === 0) return [];

    const avgLen = chunks.reduce((s, c) => s + tokenize(c.content).length, 0) / chunks.length;
    const idf = buildIdf(chunks);

    const scored = chunks.map((chunk) => ({
      chunk,
      score: bm25Score(query, chunk.content, idf, avgLen),
    }));

    return scored
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
      .map((s) => s.chunk);
  }

  // ---- Query ----

  hasDocuments(sessionId: string): boolean {
    const docs = this.documents.get(sessionId);
    return !!docs && docs.length > 0;
  }

  listDocuments(sessionId: string): Document[] {
    return this.documents.get(sessionId) ?? [];
  }

  removeDocument(sessionId: string, docId: string): boolean {
    const docs = this.documents.get(sessionId) ?? [];
    const filtered = docs.filter((d) => d.id !== docId);
    if (filtered.length === docs.length) return false;

    this.documents.set(sessionId, filtered);
    const chunks = this.chunks.get(sessionId) ?? [];
    this.chunks.set(sessionId, chunks.filter((c) => c.docId !== docId));
    return true;
  }

  clearSession(sessionId: string): void {
    this.documents.delete(sessionId);
    this.chunks.delete(sessionId);
  }

  // ---- Build Context String ----

  buildRagContext(chunks: DocumentChunk[]): string {
    if (chunks.length === 0) return "";

    const grouped = new Map<string, DocumentChunk[]>();
    for (const chunk of chunks) {
      const existing = grouped.get(chunk.docName) ?? [];
      existing.push(chunk);
      grouped.set(chunk.docName, existing);
    }

    const parts: string[] = [];
    for (const [docName, docChunks] of grouped) {
      const content = docChunks
        .sort((a, b) => a.index - b.index)
        .map((c) => c.content)
        .join("\n\n...\n\n");
      parts.push(`### From: ${docName}\n${content}`);
    }

    return `\n\n---\n## Relevant Document Excerpts\n${parts.join("\n\n")}\n---\n\nAnswer the user's question using the above document excerpts where relevant.`;
  }
}
