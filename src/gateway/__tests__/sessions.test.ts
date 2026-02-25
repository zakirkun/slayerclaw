import { describe, it, expect, afterEach } from "vitest";
import { SessionManager } from "../sessions.js";

describe("SessionManager", () => {
  const manager = new SessionManager();
  afterEach(() => {
    manager.destroy();
  });

  it("should create a new session", () => {
    const session = manager.create({ channel: "webchat" });
    expect(session.id).toBeTruthy();
    expect(session.channel).toBe("webchat");
    expect(session.history).toEqual([]);
  });

  it("should return the same session by id", () => {
    const s1 = manager.create({ channel: "telegram" });
    const s2 = manager.get(s1.id);
    expect(s2?.id).toBe(s1.id);
  });

  it("should add messages to session history", () => {
    const session = manager.create({ channel: "webchat" });
    manager.addMessage(session.id, { role: "user", content: "Hello" });
    manager.addMessage(session.id, { role: "assistant", content: "Hi there!" });
    const history = manager.getHistory(session.id);
    expect(history).toHaveLength(2);
    expect(history[0].role).toBe("user");
    expect(history[1].role).toBe("assistant");
  });

  it("should reset session history", () => {
    const session = manager.create({ channel: "discord" });
    manager.addMessage(session.id, { role: "user", content: "Test" });
    manager.reset(session.id);
    expect(manager.getHistory(session.id)).toHaveLength(0);
  });

  it("should count sessions correctly", () => {
    const before = manager.count();
    manager.create({ channel: "webchat" });
    manager.create({ channel: "telegram" });
    expect(manager.count()).toBe(before + 2);
  });

  it("should delete a session", () => {
    const session = manager.create({ channel: "webchat" });
    expect(manager.delete(session.id)).toBe(true);
    expect(manager.get(session.id)).toBeUndefined();
  });

  it("should getOrCreate: return existing session", () => {
    const s1 = manager.create({ channel: "webchat" });
    const s2 = manager.getOrCreate({ sessionId: s1.id, channel: "webchat" });
    expect(s2.id).toBe(s1.id);
  });
});
