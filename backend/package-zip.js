
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { ZipArchive } = require("archiver");
const staging = path.resolve(__dirname, "dist");
const zipTarget = path.resolve(__dirname, "backend-full.zip");

const filesToCopy = [
  "index.js",
  "server.js",
  "cognito-auth.js",
  "s3.js",
  "db.js",
  "auth.js",
  "auditTrail.js",
  "documentAuthorization.js",
  "shareLinks.js",
  "session.js",
  "config.js",
  "inboxPriority.js",
  "migrate.js",
  "performanceMetrics.js",
  "headReview.js",
  "package.json"
];

function hashDirectory(directory, excludedRootEntries = new Set()) {
  const hash = crypto.createHash("sha256");

  function addDirectory(currentDirectory, relativeDirectory = "") {
    const entries = fs.readdirSync(currentDirectory, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (!relativeDirectory && excludedRootEntries.has(entry.name)) continue;

      const relativePath = path.posix.join(relativeDirectory, entry.name);
      const absolutePath = path.join(currentDirectory, entry.name);
      const stat = fs.lstatSync(absolutePath);

      if (stat.isSymbolicLink()) {
        hash.update(`L${relativePath}\0${fs.readlinkSync(absolutePath)}\0`);
      } else if (stat.isDirectory()) {
        hash.update(`D${relativePath}\0`);
        addDirectory(absolutePath, relativePath);
      } else if (stat.isFile()) {
        hash.update(`F${relativePath}\0`);
        hash.update(fs.readFileSync(absolutePath));
      } else {
        throw new Error(`Unsupported deployment package entry: ${relativePath}`);
      }
    }
  }

  addDirectory(directory);
  return hash.digest("hex");
}

function hashPackageContents(directory) {
  const hash = crypto.createHash("sha256");
  hash.update(hashDirectory(directory, new Set(["node_modules"])));
  hash.update(fs.readFileSync(path.join(__dirname, "package-lock.json")));
  return hash.digest("hex");
}

async function createPackage({ stagingPath = staging, outputPath = zipTarget } = {}) {
  if (fs.existsSync(stagingPath)) {
    fs.rmSync(stagingPath, { recursive: true, force: true });
  }

  fs.mkdirSync(stagingPath, { recursive: true });

  try {
    for (const file of filesToCopy) {
      fs.copyFileSync(path.join(__dirname, file), path.join(stagingPath, file));
    }

    fs.cpSync(
      path.join(__dirname, "certs"),
      path.join(stagingPath, "certs"),
      { recursive: true }
    );

    fs.cpSync(
      path.join(__dirname, "database", "migrations"),
      path.join(stagingPath, "database", "migrations"),
      { recursive: true }
    );

    console.log("Copying node_modules (excluding bcrypt and cache)...");

    fs.cpSync(
      path.join(__dirname, "node_modules"),
      path.join(stagingPath, "node_modules"),
      {
        recursive: true,
        filter: source =>
          !source.split(path.sep).includes("bcrypt") &&
          !source.split(path.sep).includes(".cache")
      }
    );

    const digest = hashPackageContents(stagingPath);

    console.log("Creating ZIP archive with archiver...");

    await new Promise((resolve, reject) => {
      const output = fs.createWriteStream(outputPath);
const archive = new ZipArchive({ zlib: { level: 6 } });
      output.on("close", resolve);
      output.on("error", reject);
      archive.on("error", reject);

      archive.pipe(output);
      archive.directory(stagingPath + path.sep, false);
      archive.finalize();
    });

    const stat = fs.statSync(outputPath);

    if (stat.size === 0) {
      throw new Error("Generated ZIP file is empty.");
    }

    console.log(
      "Successfully created:",
      outputPath,
      `(${(stat.size / 1024 / 1024).toFixed(2)} MB; SHA-256 ${digest})`
    );

    return { zipPath: outputPath, digest };
  } finally {
    fs.rmSync(stagingPath, { recursive: true, force: true });
  }
}

if (require.main === module) {
  createPackage().catch(error => {
    console.error("Backend packaging failed:", error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  createPackage,
  hashDirectory,
  hashPackageContents
};
