// Start the gateway separately. Never give the local SDK an upstream API key.
import OpenAI from "openai";
const client = new OpenAI({
  apiKey: process.env.SMARTROUTE_CLIENT_KEY ?? "loopback",
  baseURL: "http://127.0.0.1:8787/v1",
  maxRetries: 0,
});
const { data, response } = await client.chat.completions
  .create({
    model: process.env.SMARTROUTE_MODEL ?? "auto",
    messages: [
      {
        role: "user",
        content: "Explain the difference between a retry and a fallback in one sentence.",
      },
    ],
    max_tokens: 128,
    stream: true,
  })
  .withResponse();
console.log("Target", response.headers.get("x-smartroute-model"));
for await (const event of data) process.stdout.write(event.choices[0]?.delta.content ?? "");
console.log();
