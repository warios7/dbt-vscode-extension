const fs = require("fs");
const path = require("path");

/**
 * In order to get raw kernels working, we reuse the default kernel that jupyterlab ships.
 * However it expects to be talking to a websocket which is serializing the messages to strings.
 * Our raw kernel is not a web socket and needs to do its own serialization.
 */
function createJupyterKernelWithoutSerialization() {
  const filePath = path.join(
    "node_modules",
    "@jupyterlab",
    "services",
    "lib",
    "kernel",
    "default.js",
  );

  if (!fs.existsSync(filePath)) {
    throw new Error(
      `Jupyter lab default kernel not found '${filePath}' (Jupyter Extension post install script)`,
    );
  }

  const fileContents = fs.readFileSync(filePath, { encoding: "utf8" });
  const replacedContents = fileContents
    .replace(
      /this\.serverSettings\.serializer\.deserialize\(([^,]+),\s*this\._ws\.protocol\)/g,
      "$1",
    )
    .replace(
      /this\.serverSettings\.serializer\.serialize\(([^,]+),\s*this\._ws\.protocol\)/g,
      "$1",
    );

  if (replacedContents === fileContents) {
    throw new Error("Jupyter lab default kernel cannot be made non serializing");
  }

  const destPath = path.join(path.dirname(filePath), "nonSerializingKernel.js");
  fs.writeFileSync(destPath, replacedContents);
  console.log(`${destPath} file generated`);
}

createJupyterKernelWithoutSerialization();
