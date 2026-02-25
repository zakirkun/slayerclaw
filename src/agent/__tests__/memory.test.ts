import { describe, it, expect, beforeEach, vi } from "vitest";
import { MemoryManager, buildSummarizationPrompt } from "../memory.js";

// Mock filesystem to avoid writing to disk during tests
vi.mock("fs", async (importOriginal) => {
  const original = await importOriginal<typeof import("fs")>();
  return {
    ...original,
    existsSync: vi.fn().mockReturnValue(false),
    mkdirSync: vi.fn(),
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
  };
});

describe("MemoryManager", () => {
  let manager: MemoryManager;

  beforeEach(() => {
    manager = new MemoryManager();
  });

  it("should store and recall facts", () => {
    manager.rememberFact("session1", "user_name", "Budi");
    manager.rememberFact("session1", "project", "SlayerClaw");

    const facts = manager.recallFacts("session1");
    expect(facts).toHaveLength(2);
    expect(facts.find((f) => f.key === "user_name")?.value).toBe("Budi");
    expect(facts.find((f) => f.key === "project")?.value).toBe("SlayerClaw");
  });

  it("should overwrite existing fact with same key", () => {
    manager.rememberFact("session1", "mood", "happy");
    manager.rememberFact("session1", "mood", "focused");

    const facts = manager.recallFacts("session1");
    expect(facts.filter((f) => f.key === "mood")).toHaveLength(1);
    expect(facts.find((f) => f.key === "mood")?.value).toBe("focused");
  });

  it("should forget a specific fact", () => {
    manager.rememberFact("session1", "temp_note", "delete me");
    expect(manager.recallFacts("session1").some((f) => f.key === "temp_note")).toBe(true);

    const removed = manager.forgetFact("session1", "temp_note");
    expect(removed).toBe(true);
    expect(manager.recallFacts("session1").some((f) => f.key === "temp_note")).toBe(false);
  });

  it("should return false when forgetting non-existent fact", () => {
    const removed = manager.forgetFact("session1", "nonexistent");
    expect(removed).toBe(false);
  });

  it("should update user profile", () => {
    manager.updateProfile("session1", {
      name: "Budi",
      preferredLanguage: "id",
      expertiseLevel: "expert",
    });

    const profile = manager.getProfile("session1");
    expect(profile.name).toBe("Budi");
    expect(profile.preferredLanguage).toBe("id");
    expect(profile.expertiseLevel).toBe("expert");
  });

  it("should detect Indonesian language from message", () => {
    manager.inferFromMessage("session1", "Halo, saya ingin bertanya tentang ini");
    const profile = manager.getProfile("session1");
    expect(profile.preferredLanguage).toBe("id");
  });

  it("should detect expert level from technical vocabulary", () => {
    manager.inferFromMessage("session1", "How does async runtime handle recursion and algorithm complexity?");
    const profile = manager.getProfile("session1");
    expect(profile.expertiseLevel).toBe("expert");
  });

  it("should detect topics from messages", () => {
    manager.inferFromMessage("session1", "I need help with docker and server deployment");
    const profile = manager.getProfile("session1");
    expect(profile.topics).toContain("sysadmin");
  });

  it("should return needsSummarization=false for short history", () => {
    const shortHistory = Array(5).fill({
      role: "user" as const,
      content: "message",
      timestamp: Date.now(),
    });
    const { needed } = manager.needsSummarization(shortHistory);
    expect(needed).toBe(false);
  });

  it("should return needsSummarization=true for long history", () => {
    const longHistory = Array(25).fill({
      role: "user" as const,
      content: "message",
      timestamp: Date.now(),
    });
    const { needed, toSummarize, toKeep } = manager.needsSummarization(longHistory);
    expect(needed).toBe(true);
    expect(toSummarize.length).toBeGreaterThan(0);
    expect(toKeep.length).toBeGreaterThan(0);
    expect(toSummarize.length + toKeep.length).toBe(25);
  });

  it("should build context string with facts and profile", () => {
    manager.rememberFact("session2", "project", "E-commerce Platform");
    manager.updateProfile("session2", { name: "Siti", preferredLanguage: "id" });

    const ctx = manager.buildContextString("session2");
    expect(ctx).toContain("Siti");
    expect(ctx).toContain("E-commerce Platform");
    expect(ctx).toContain("Indonesian");
  });

  it("should build empty context string when nothing stored", () => {
    const ctx = manager.buildContextString("brand-new-session");
    expect(ctx).toBe("");
  });
});

describe("buildSummarizationPrompt", () => {
  it("should include all messages in prompt", () => {
    const messages = [
      { role: "user" as const, content: "What is Docker?", timestamp: 1 },
      { role: "assistant" as const, content: "Docker is a containerization platform.", timestamp: 2 },
    ];

    const prompt = buildSummarizationPrompt(messages);
    expect(prompt).toContain("What is Docker?");
    expect(prompt).toContain("Docker is a containerization platform.");
    expect(prompt).toContain("SUMMARY:");
  });
});
