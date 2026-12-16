import { loadModel } from "./model.mjs";

export async function localEncoder() {
  const model = await loadModel();
  return async (texts, signal) => {
    const vectors = [];
    for (let i = 0; i < texts.length; i += 8) {
      signal.throwIfAborted();
      const batch = await model(texts.slice(i, i + 8), { pooling: "mean", normalize: true });
      vectors.push(...batch.tolist());
    }
    return vectors;
  };
}
