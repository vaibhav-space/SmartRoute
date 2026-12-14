const nameRE = /^[a-zA-Z0-9_-]{1,64}$/;
const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
export function validMessages(messages) {
  if (!Array.isArray(messages) || !messages.length) return false;
  const pending = new Set();
  for (const m of messages) {
    if (m?.role === "tool") {
      if (!pending.delete(m.tool_call_id) || typeof m.content !== "string") return false;
      continue;
    }
    if (pending.size || !["system", "user", "assistant"].includes(m?.role)) return false;
    if (m.tool_calls !== undefined) {
      if (
        m.role !== "assistant" ||
        !Array.isArray(m.tool_calls) ||
        !m.tool_calls.length ||
        (m.content != null && typeof m.content !== "string")
      )
        return false;
      for (const call of m.tool_calls) {
        if (!validCall(call) || pending.has(call.id)) return false;
        pending.add(call.id);
      }
    } else if (typeof m.content !== "string") return false;
  }
  return pending.size === 0;
}
function validCall(c) {
  if (
    !c ||
    typeof c.id !== "string" ||
    !c.id ||
    c.type !== "function" ||
    typeof c.function?.name !== "string" ||
    !nameRE.test(c.function.name) ||
    typeof c.function.arguments !== "string"
  )
    return false;
  try {
    return isObject(JSON.parse(c.function.arguments));
  } catch {
    return false;
  }
}
export function validTools({ tools, tool_choice: choice }) {
  if (tools === undefined) return choice === undefined;
  if (!Array.isArray(tools) || !tools.length || tools.length > 64) return false;
  const names = new Set();
  for (const t of tools) {
    const fn = t?.function;
    if (
      t?.type !== "function" ||
      typeof fn?.name !== "string" ||
      !nameRE.test(fn.name) ||
      names.has(fn.name) ||
      (fn.parameters !== undefined && (!isObject(fn.parameters) || fn.parameters.type !== "object"))
    )
      return false;
    names.add(fn.name);
  }
  return (
    choice === undefined ||
    ["auto", "required", "none"].includes(choice) ||
    (choice?.type === "function" && names.has(choice.function?.name))
  );
}
// Protocol validation only. Execution and application-level authorization belong to the host.
export function validOutput(calls, body) {
  const choice = body.tool_choice;
  if (!calls?.length) return choice !== "required" && typeof choice !== "object";
  if (!body.tools || choice === "none" || !Array.isArray(calls)) return false;
  const ids = new Set();
  for (const c of calls) {
    if (!validCall(c) || ids.has(c.id)) return false;
    ids.add(c.id);
    const name = c.function.name;
    if (choice?.function && name !== choice.function.name) return false;
    const fn = body.tools.find((t) => t.function.name === name)?.function;
    if (!fn) return false;
    const args = JSON.parse(c.function.arguments);
    if (fn.parameters?.required?.some((k) => !Object.hasOwn(args, k))) return false;
  }
  return true;
}
