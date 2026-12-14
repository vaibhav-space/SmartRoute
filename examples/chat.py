# /// script
# requires-python = ">=3.11"
# dependencies = ["openai>=2,<3"]
# ///
"""Start SmartRoute in another terminal, then run uv run examples/chat.py."""
import os

from openai import OpenAI

client = OpenAI(
    api_key=os.getenv("SMARTROUTE_CLIENT_KEY", "loopback"),
    base_url="http://127.0.0.1:8787/v1",
    max_retries=0,
)
for event in client.chat.completions.create(
    model=os.getenv("SMARTROUTE_MODEL", "auto"),
    messages=[{"role": "user", "content": "Explain the difference between a retry and a fallback in one sentence."}],
    max_tokens=128,
    stream=True,
):
    for choice in event.choices:
        print(choice.delta.content or "", end="", flush=True)
print()
