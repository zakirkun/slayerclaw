import { existsSync, readdirSync, readFileSync, mkdirSync, writeFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { getSkillsDir } from "../config/config.js";
import { createLogger } from "../utils/logger.js";

const logger = createLogger("skills");

// ============================================================
// Skills Types
// ============================================================

export interface Skill {
  name: string;
  path: string;
  content: string;
  enabled: boolean;
}

// ============================================================
// Skills Manager
// ============================================================

export class SkillsManager {
  private skillsDirs: string[];
  private skills: Map<string, Skill> = new Map();

  constructor(skillsDir?: string | string[]) {
    if (Array.isArray(skillsDir)) {
      this.skillsDirs = skillsDir;
    } else if (skillsDir) {
      this.skillsDirs = [skillsDir];
    } else {
      this.skillsDirs = [getSkillsDir()];
    }
  }

  // ---- Loading ----

  async load(): Promise<void> {
    this.skills.clear();

    let totalLoaded = 0;

    for (const skillsDir of this.skillsDirs) {
      if (!existsSync(skillsDir)) {
        try {
          mkdirSync(skillsDir, { recursive: true });
        } catch {
          // ignore
        }
        logger.debug(`Created skills directory: ${skillsDir}`);
        continue;
      }

      let entries: string[];
      try {
        entries = readdirSync(skillsDir);
      } catch {
        logger.warn(`Could not read skills directory: ${skillsDir}`);
        continue;
      }

      for (const entry of entries) {
        const skillDir = join(skillsDir, entry);
        const skillFile = join(skillDir, "SKILL.md");

        if (existsSync(skillFile)) {
          try {
            const content = readFileSync(skillFile, "utf-8");
            // Project skills override user skills of the same name
            this.skills.set(entry, {
              name: entry,
              path: skillFile,
              content,
              enabled: !entry.startsWith("_"),
            });
            logger.debug(`Loaded skill: ${entry} (from ${skillsDir})`);
            totalLoaded++;
          } catch (err) {
            logger.warn(`Failed to load skill ${entry}:`, err);
          }
        }
      }
    }

    logger.info(`Loaded ${totalLoaded} skill(s) from ${this.skillsDirs.length} director${this.skillsDirs.length === 1 ? "y" : "ies"}`);
    if (totalLoaded === 0) {
      logger.warn(`No skills found in: ${this.skillsDirs.join(", ")}`);
    }
  }

  // ---- Queries ----

  getAll(): Skill[] {
    return Array.from(this.skills.values());
  }

  getEnabled(): Skill[] {
    return this.getAll().filter((s) => s.enabled);
  }

  get(name: string): Skill | undefined {
    return this.skills.get(name);
  }

  // ---- Context Builder ----

  async getSkillContext(maxChars = 8000): Promise<string | null> {
    const enabled = this.getEnabled();
    if (enabled.length === 0) return null;

    const parts: string[] = [];
    let totalChars = 0;
    const skipped: string[] = [];

    for (const skill of enabled) {
      // Use only name + first 800 chars of each skill to keep context concise
      const summary = skill.content.length > 800
        ? skill.content.slice(0, 797) + "..."
        : skill.content;
      const part = `### Skill: ${skill.name}\n${summary}`;

      if (totalChars + part.length > maxChars) {
        skipped.push(skill.name);
        continue;
      }
      parts.push(part);
      totalChars += part.length;
    }

    if (skipped.length > 0) {
      logger.debug(`Skills context capped at ${totalChars}/${maxChars} chars, skipped: ${skipped.join(", ")}`);
    }

    logger.info(`Skills context: ${parts.length}/${enabled.length} skills, ${totalChars} chars`);
    return parts.length > 0 ? parts.join("\n\n---\n\n") : null;
  }

  // ---- Install ----

  async install(name: string, content: string): Promise<Skill> {
    // Install into the first (primary) skills directory
    const skillDir = join(this.skillsDirs[0], name);
    if (!existsSync(skillDir)) {
      mkdirSync(skillDir, { recursive: true });
    }

    const skillFile = join(skillDir, "SKILL.md");
    writeFileSync(skillFile, content, "utf-8");

    const skill: Skill = {
      name,
      path: skillFile,
      content,
      enabled: true,
    };

    this.skills.set(name, skill);
    logger.info(`Installed skill: ${name}`);
    return skill;
  }

  // ---- List ----

  list(): { name: string; enabled: boolean; path: string }[] {
    return this.getAll().map((s) => ({
      name: s.name,
      enabled: s.enabled,
      path: s.path,
    }));
  }
}

// ============================================================
// Built-in Skills Seeder
// ============================================================

export async function seedBuiltinSkills(skillsDir: string): Promise<void> {
  // Use fileURLToPath to correctly resolve the path on Windows
  // (avoids the leading "/" issue with new URL().pathname)
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const builtinSkillsDir = join(__dirname, "..", "..", "skills");

  if (!existsSync(builtinSkillsDir)) return;

  let entries: string[];
  try {
    entries = readdirSync(builtinSkillsDir);
  } catch {
    return;
  }

  for (const entry of entries) {
    const src = join(builtinSkillsDir, entry, "SKILL.md");
    const dest = join(skillsDir, entry, "SKILL.md");

    if (existsSync(src) && !existsSync(dest)) {
      const destDir = join(skillsDir, entry);
      if (!existsSync(destDir)) {
        mkdirSync(destDir, { recursive: true });
      }
      writeFileSync(dest, readFileSync(src, "utf-8"), "utf-8");
      logger.debug(`Seeded built-in skill: ${entry}`);
    }
  }
}
