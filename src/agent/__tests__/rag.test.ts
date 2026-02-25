import { describe, it, expect, beforeEach } from "vitest";
import { RagEngine, detectDocument, chunkText } from "../rag.js";

describe("Document Detection", () => {
  it("should not detect short messages as documents", () => {
    expect(detectDocument("Hello, how are you?")).toBeNull();
    expect(detectDocument("What is TypeScript?")).toBeNull();
  });

  it("should detect large multi-paragraph text as document", () => {
    // Must be > MIN_DOCUMENT_CHARS (800) AND have >= 3 paragraphs with content
    const sentence = "This is a detailed paragraph explaining TypeScript concepts in depth. ".repeat(3);
    const text = [sentence, sentence, sentence, sentence].join("\n\n");
    expect(text.length).toBeGreaterThan(800);

    const result = detectDocument(text);
    expect(result).not.toBeNull();
    expect(result?.isDocument).toBe(true);
    expect(result?.source).toBe("paste");
  });

  it("should detect markdown headings as document", () => {
    const section = "Detailed content explaining this section thoroughly with multiple sentences. ".repeat(3);
    const text = [
      "# SlayerClaw Documentation",
      `## Overview\n\n${section}`,
      `## Installation\n\n${section}`,
      `## Configuration\n\n${section}`,
      `## Usage\n\n${section}`,
    ].join("\n\n");
    expect(text.length).toBeGreaterThan(800);

    const result = detectDocument(text);
    expect(result).not.toBeNull();
  });

  it("should detect large code block as document", () => {
    const code = "```typescript\n" +
      "function longFunction() {\n" +
      Array(20).fill("  const x = doSomething();\n  return x;").join("\n") +
      "\n}\n```";
    const result = detectDocument(code);
    expect(result).not.toBeNull();
    expect(result?.source).toBe("code");
  });

  it("should detect explicit document marker", () => {
    const text = "Here is the document:\n\n" + "A".repeat(900);
    const result = detectDocument(text);
    expect(result).not.toBeNull();
  });
});

describe("Text Chunking", () => {
  it("should chunk short text into single chunk", () => {
    const text = "Short paragraph.\n\nAnother paragraph.";
    const chunks = chunkText(text, 600, 100);
    expect(chunks.length).toBeGreaterThanOrEqual(1);
    expect(chunks[0]).toContain("Short paragraph");
  });

  it("should split long text into multiple chunks", () => {
    const longText = Array(20).fill(
      "This is a paragraph with content. ".repeat(5)
    ).join("\n\n");
    const chunks = chunkText(longText, 300, 50);
    expect(chunks.length).toBeGreaterThan(1);
  });

  it("should preserve content across chunks", () => {
    const text = "First section.\n\nSecond section.\n\nThird section.";
    const chunks = chunkText(text, 100, 20);
    const allContent = chunks.join(" ");
    expect(allContent).toContain("First");
    expect(allContent).toContain("Second");
    expect(allContent).toContain("Third");
  });
});

describe("RAG Engine", () => {
  let engine: RagEngine;
  const sessionId = "test-session";

  beforeEach(() => {
    engine = new RagEngine();
  });

  it("should add a document and create chunks", () => {
    const content = Array(10).fill(
      "TypeScript is a typed superset of JavaScript. It compiles to plain JavaScript. " +
      "TypeScript adds optional static typing and class-based object-oriented programming."
    ).join("\n\n");

    const doc = engine.addDocument(sessionId, content, "typescript-doc", "paste", "text/plain");
    expect(doc.id).toBeTruthy();
    expect(doc.chunkCount).toBeGreaterThan(0);
    expect(engine.hasDocuments(sessionId)).toBe(true);
  });

  it("should retrieve relevant chunks for a query", () => {
    const content = Array(8).fill(
      "Python is a high-level programming language. It uses indentation for code blocks. " +
      "Python supports multiple programming paradigms including procedural and object-oriented."
    ).join("\n\n");

    engine.addDocument(sessionId, content, "python-doc", "paste", "text/plain");

    const chunks = engine.retrieve(sessionId, "Python programming language features");
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks[0].content.toLowerCase()).toContain("python");
  });

  it("should return empty results when no documents", () => {
    const chunks = engine.retrieve("empty-session", "any query");
    expect(chunks).toEqual([]);
  });

  it("should list documents", () => {
    const content = "A".repeat(1000);
    engine.addDocument(sessionId, content, "doc1", "paste", "text/plain");
    engine.addDocument(sessionId, content, "doc2", "paste", "text/plain");
    const docs = engine.listDocuments(sessionId);
    expect(docs.length).toBe(2);
    expect(docs.map((d) => d.name)).toContain("doc1");
  });

  it("should remove a document", () => {
    const content = "B".repeat(1000);
    const doc = engine.addDocument(sessionId, content, "removable", "paste", "text/plain");
    expect(engine.hasDocuments(sessionId)).toBe(true);
    const removed = engine.removeDocument(sessionId, doc.id);
    expect(removed).toBe(true);
    expect(engine.listDocuments(sessionId)).toHaveLength(0);
  });

  it("should build RAG context string", () => {
    const content = Array(5).fill(
      "Important fact about the project: we use PostgreSQL for storage. " +
      "The API is built with Fastify and TypeScript."
    ).join("\n\n");

    engine.addDocument(sessionId, content, "project-docs", "paste", "text/plain");
    const chunks = engine.retrieve(sessionId, "What database do we use?");
    const context = engine.buildRagContext(chunks);
    expect(context).toContain("project-docs");
    expect(context).toContain("PostgreSQL");
  });

  it("should clear session documents", () => {
    engine.addDocument(sessionId, "X".repeat(1000), "d1", "paste", "text/plain");
    engine.clearSession(sessionId);
    expect(engine.hasDocuments(sessionId)).toBe(false);
  });
});
