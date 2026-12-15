// Fetch only public, revision-pinned assets. Check the bytes before ONNX loads.
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { pipeline, env } from "@huggingface/transformers";
const revision = "751bff37182d3f1213fa05d7196b954e230abad9";
const id = "Xenova/all-MiniLM-L6-v2";
const root = new URL("./node_modules/.cache/models/", import.meta.url);
const hashes = {
  "config.json": "7135149f7cffa1a573466c6e4d8423ed73b62fd2332c575bf738a0d033f70df7",
  "tokenizer.json": "da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0",
  "tokenizer_config.json": "9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3",
  "onnx/model_quantized.onnx": "afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1",
};
export async function loadModel() {
  await mkdir(new URL(id + "/onnx/", root), { recursive: true });
  for (const [name, expected] of Object.entries(hashes)) {
    const path = new URL(id + "/" + name, root);
    let bytes,
      save = false;
    try {
      bytes = await readFile(path);
    } catch (err) {
      if (err.code !== "ENOENT" || process.env.OFFLINE === "1") throw err;
      const response = await fetch(
        "https://huggingface.co/" + id + "/resolve/" + revision + "/" + name,
        { signal: AbortSignal.timeout(300000) },
      );
      if (!response.ok) throw Error("Model download returned " + response.status);
      bytes = Buffer.from(await response.arrayBuffer());
      save = true;
    }
    if (createHash("sha256").update(bytes).digest("hex") !== expected)
      throw Error("Unexpected checksum for " + name);
    if (save) await writeFile(path, bytes);
  }
  env.localModelPath = fileURLToPath(root);
  env.allowRemoteModels = false;
  return pipeline("feature-extraction", id, {
    dtype: "q8",
    device: "cpu",
    session_options: { intraOpNumThreads: 1 },
  });
}
