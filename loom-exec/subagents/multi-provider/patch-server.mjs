import fs from "node:fs";

const p = "C:/Users/isaac/.claude/multi-provider/server.mjs";
let content = fs.readFileSync(p, "utf8");

// Fix 1: Update buildForwardHeaders to pass through OAuth when no provider API key
const old1 = `  if (provider.type === "anthropic") {
    headers["x-api-key"] = upstreamApiKey;
  } else if (provider.type === "openai-chat") {`;

const new1 = `  if (provider.type === "anthropic") {
    if (upstreamApiKey) {
      headers["x-api-key"] = upstreamApiKey;
    } else {
      // Pass through the incoming authorization header (OAuth token) when
      // no provider-level API key is configured.
      const incomingAuth = getHeaderValue(req, "authorization");
      const incomingKey = getHeaderValue(req, "x-api-key");
      if (incomingAuth) {
        headers.authorization = incomingAuth;
      } else if (incomingKey) {
        headers["x-api-key"] = incomingKey;
      }
    }
  } else if (provider.type === "openai-chat") {`;

if (!content.includes(old1)) {
  console.error("Could not find old1 pattern");
  process.exit(1);
}
content = content.replace(old1, new1);
console.log("Fix 1 applied: buildForwardHeaders OAuth pass-through");

// Fix 2: Update proxyAnthropic to allow pass-through when no API key
// Use a regex approach to handle the template literal
const old2Re = /async function proxyAnthropic\(req, res, target, provider, requestBody\) \{\n  const apiKey = resolveEnvValue\(provider\);\n  if \(!apiKey\) \{\n    const err = createAnthropicError\("authentication_error", `Missing API key for provider '\$\{target\.provider\}'`, 401\);\n    return json\(res, err\.status, err\.body\);\n  \}/;

const new2 = `async function proxyAnthropic(req, res, target, provider, requestBody) {
  const apiKey = resolveEnvValue(provider);
  // Allow pass-through when no provider API key is configured but the
  // incoming request carries its own auth (OAuth token or x-api-key).
  if (!apiKey) {
    const incomingAuth = getHeaderValue(req, "authorization");
    const incomingKey = getHeaderValue(req, "x-api-key");
    if (!incomingAuth && !incomingKey) {
      const err = createAnthropicError("authentication_error", \`Missing API key for provider '\${target.provider}'\`, 401);
      return json(res, err.status, err.body);
    }
  }`;

if (!old2Re.test(content)) {
  console.error("Could not find old2 pattern via regex");
  process.exit(1);
}
content = content.replace(old2Re, new2);
console.log("Fix 2 applied: proxyAnthropic pass-through auth");

fs.writeFileSync(p, content);
console.log("server.mjs patched successfully");
