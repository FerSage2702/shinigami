const API_VERSION = "2022-11-28";

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.SITE_ORIGIN || "").split(",").map(x => x.trim()).filter(Boolean);
  const headers = {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400"
  };
  if (allowed.includes(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers }
  });
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}

async function sign(value, secret) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}

async function issueToken(env) {
  const payload = bytesToBase64Url(new TextEncoder().encode(JSON.stringify({
    exp: Math.floor(Date.now() / 1000) + 6 * 60 * 60,
    scope: "members:write"
  })));
  const signature = bytesToBase64Url(await sign(payload, env.SESSION_SECRET));
  return payload + "." + signature;
}

async function isAuthorized(request, env) {
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  try {
    const expected = await sign(parts[0], env.SESSION_SECRET);
    const actual = base64UrlToBytes(parts[1]);
    if (expected.length !== actual.length) return false;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= expected[i] ^ actual[i];
    if (diff !== 0) return false;
    const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0])));
    return payload.scope === "members:write" && payload.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

function repoPath(env) {
  return (env.DATA_PATH || "data/members.json").split("/").map(encodeURIComponent).join("/");
}

function githubUrl(env) {
  return `https://api.github.com/repos/${env.REPO_OWNER}/${env.REPO_NAME}/contents/${repoPath(env)}`;
}

async function githubRequest(url, env, options = {}) {
  return fetch(url, {
    ...options,
    headers: {
      "Accept": "application/vnd.github+json",
      "Authorization": `Bearer ${env.GITHUB_TOKEN}`,
      "X-GitHub-Api-Version": API_VERSION,
      "User-Agent": "Shinigami-Roster-Worker",
      ...(options.headers || {})
    }
  });
}

function decodeContent(encoded) {
  const binary = atob(encoded.replace(/\n/g, ""));
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function encodeContent(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function readMembers(env) {
  const response = await githubRequest(githubUrl(env), env);
  if (!response.ok) throw new Error(`GitHub read failed (${response.status})`);
  const file = await response.json();
  const members = JSON.parse(decodeContent(file.content));
  if (!Array.isArray(members)) throw new Error("members.json must contain an array");
  return { members, sha: file.sha };
}

function validateMember(input) {
  const divisions = ["shinigami", "death"];
  const positions = ["Хашира", "Цугуко", "Инструктор", "Истребитель", "Ученик"];
  const ranks = ["Seito", "Midzunoto", "Midzunoe", "Kanoto", "Kanoe", "Tsuchinoto", "Tsuchinoe", "Hinoto", "Hinoe", "Kinoto", "Kinoe", "Hashira"];
  if (!input || typeof input.name !== "string" || !input.name.trim() || input.name.trim().length > 80) {
    throw new Error("Укажите имя (до 80 символов).");
  }
  if (!divisions.includes(input.division) || !positions.includes(input.position) || !ranks.includes(input.rank)) {
    throw new Error("Некорректное направление, должность или ранг.");
  }
  const souls = Number(input.souls);
  if (!Number.isSafeInteger(souls) || souls < 0) throw new Error("Количество душ должно быть целым числом от 0.");
  const steam = input.steam_id == null ? "" : String(input.steam_id).trim();
  if (steam.length > 100) throw new Error("Steam ID слишком длинный.");
  return {
    id: input.id || crypto.randomUUID(),
    name: input.name.trim(),
    division: input.division,
    position: input.position,
    rank: input.rank,
    souls,
    steam_id: steam || null,
    created_at: input.created_at || new Date().toISOString()
  };
}

async function saveMembers(members, sha, env) {
  const response = await githubRequest(githubUrl(env), env, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: "Update roster data",
      content: encodeContent(JSON.stringify(members, null, 2) + "\n"),
      sha
    })
  });
  if (!response.ok) {
    const details = await response.text();
    if (response.status === 409 || response.status === 422) {
      throw new Error("Файл состава одновременно изменился. Обновите страницу и повторите действие.");
    }
    throw new Error(`GitHub write failed (${response.status}): ${details.slice(0, 250)}`);
  }
}

export default {
  async fetch(request, env) {
    const headers = corsHeaders(request, env);
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.SITE_ORIGIN || "").split(",").map(x => x.trim()).filter(Boolean);
    if (request.method === "OPTIONS") {
      if (!allowed.includes(origin)) return new Response(null, { status: 403 });
      return new Response(null, { headers });
    }
    if (origin && !allowed.includes(origin)) return json({ error: "Origin not allowed" }, 403, headers);

    const url = new URL(request.url);
    try {
      if (url.pathname === "/login" && request.method === "POST") {
        const body = await request.json();
        if (typeof body.password !== "string" || body.password !== env.ADMIN_PASSWORD) {
          return json({ error: "Неверный пароль." }, 401, headers);
        }
        return json({ token: await issueToken(env), expires_in: 21600 }, 200, headers);
      }

      if (url.pathname === "/members" && request.method === "GET") {
        const { members } = await readMembers(env);
        return json(members, 200, headers);
      }

      if (!(await isAuthorized(request, env))) {
        return json({ error: "Требуется вход администратора." }, 401, headers);
      }

      const { members, sha } = await readMembers(env);
      if (url.pathname === "/members" && request.method === "POST") {
        const member = validateMember(await request.json());
        if (members.some(item => item.id === member.id)) return json({ error: "Участник с таким ID уже существует." }, 409, headers);
        members.push(member);
        await saveMembers(members, sha, env);
        return json(member, 201, headers);
      }

      const match = url.pathname.match(/^\/members\/([^/]+)$/);
      if (match && request.method === "PUT") {
        const id = decodeURIComponent(match[1]);
        const index = members.findIndex(item => String(item.id) === id);
        if (index < 0) return json({ error: "Участник не найден." }, 404, headers);
        members[index] = validateMember({ ...members[index], ...await request.json(), id, created_at: members[index].created_at });
        await saveMembers(members, sha, env);
        return json(members[index], 200, headers);
      }

      if (match && request.method === "DELETE") {
        const id = decodeURIComponent(match[1]);
        const next = members.filter(item => String(item.id) !== id);
        if (next.length === members.length) return json({ error: "Участник не найден." }, 404, headers);
        await saveMembers(next, sha, env);
        return json({ success: true }, 200, headers);
      }

      return json({ error: "Not found" }, 404, headers);
    } catch (error) {
      return json({ error: error.message || "Internal error" }, 500, headers);
    }
  }
};
