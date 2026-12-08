const fsp = require("fs/promises");
const path = require("path");

const DEFAULT_CONFIG = Object.freeze({
  ignorePaths: [],
  minConfidence: 0.5,
  profile: "balanced",
  disabledRules: [],
});

const VALID_PROFILES = new Set(["quiet", "balanced", "strict"]);

async function loadRepoConfig(rootDir) {
  const cfgPath = path.join(rootDir, ".hermitqa.json");
  try {
    const raw = await fsp.readFile(cfgPath, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return { ...DEFAULT_CONFIG };
    }
    const ignorePaths = Array.isArray(parsed.ignorePaths)
      ? parsed.ignorePaths.filter((p) => typeof p === "string" && p.trim()).map((p) => p.trim())
      : [];
    const minConfidence =
      typeof parsed.minConfidence === "number" &&
      parsed.minConfidence >= 0 &&
      parsed.minConfidence <= 1
        ? parsed.minConfidence
        : DEFAULT_CONFIG.minConfidence;
    const profile =
      typeof parsed.profile === "string" && VALID_PROFILES.has(parsed.profile)
        ? parsed.profile
        : DEFAULT_CONFIG.profile;
    const disabledRules = Array.isArray(parsed.disabledRules)
      ? parsed.disabledRules.filter((r) => typeof r === "string" && r.trim()).map((r) => r.trim())
      : [];

    return { ignorePaths, minConfidence, profile, disabledRules };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

module.exports = { DEFAULT_CONFIG, loadRepoConfig };
