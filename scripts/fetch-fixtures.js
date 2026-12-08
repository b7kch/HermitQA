const { ensureDemoFixtures } = require("../backend/utils/fixtures");

async function main() {
  const res = await ensureDemoFixtures({ variant: "all" });
  console.log(
    `Demo fixtures ready at ${res.baseDir} (cached=${res.cached}): ${Object.keys(res.paths).join(", ")}`
  );
}

main().catch((err) => {
  console.error("Failed to fetch demo fixtures:", err.message || err);
  process.exit(1);
});
