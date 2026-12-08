const { validateFolder } = require("../utils/guard");
const { runSast } = require("../engines/sast");

const folderArg = process.argv[2];
if (!folderArg) {
  console.error("Usage: node backend/scripts/run-sast.js <folder>");
  process.exit(1);
}

const check = validateFolder(folderArg);
if (!check.ok) {
  console.error(check.error);
  process.exit(1);
}

(async () => {
  const result = await runSast(check.resolvedFolder);
  console.log(JSON.stringify(result, null, 2));
})();
