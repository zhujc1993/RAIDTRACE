import { createServer } from 'node:http';
import { readFile, realpath, stat, mkdir, mkdtemp, writeFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const publicDir = fileURLToPath(new URL('./public/', import.meta.url));
const tokenURL = 'https://www.warcraftlogs.com/oauth/token';
const graphqlURL = 'https://www.warcraftlogs.com/api/v2/client';
const fields = 'id name startTime endTime kill difficulty encounterID';
const summaryQuery = `query Summary($code: String!) {
  reportData { report(code: $code) { title fights { ${fields} } } }
}`;
const fightQuery = `query Fight($code: String!, $fight: Int!) {
  reportData { report(code: $code) {
    title startTime fights(fightIDs: [$fight]) { ${fields} friendlyPlayers }
    masterData { actors { id gameID name type subType petOwner } abilities { gameID name } }
  } }
}`;
const eventsQuery = `query Events($code: String!, $fight: Int!, $start: Float!, $end: Float!) {
  reportData { report(code: $code) {
    events(fightIDs: [$fight], dataType: All, startTime: $start, endTime: $end, limit: 10000,
           includeResources: true, useAbilityIDs: true, useActorIDs: true) { data nextPageTimestamp }
  } }
}`;

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const upstreamError = () => new ApiError(502, 'upstream', 'Warcraft Logs 返回了异常数据，请稍后再试。');
const notFound = () => new ApiError(404, 'not_found', '未找到公开报告，或这份报告暂不可访问。');

export function createWarcraftLogs({ env = process.env, fetchImpl = fetch } = {}) {
  let token = '';
  let expires = 0;
  let refresh;
  const configured = () => Boolean(env.WCL_CLIENT_ID && env.WCL_CLIENT_SECRET);

  async function post(url, headers, body, signal) {
    try {
      const response = await fetchImpl(url, {
        method: 'POST', redirect: 'error', headers, body,
        signal: AbortSignal.any([AbortSignal.timeout(25000), signal]),
      });
      if (response.status === 429) throw new ApiError(429, 'rate_limit', 'Warcraft Logs 的请求配额已用完，请稍后再试。');
      if (response.status === 401 || response.status === 403) {
        throw url === tokenURL
          ? new ApiError(502, 'credentials_rejected', 'Warcraft Logs 拒绝了服务端凭据，请检查配置。')
          : new ApiError(403, 'access_denied', '当前授权无法读取这份报告。');
      }
      if (!response.ok) throw upstreamError();
      return await response.json();
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error.name === 'TimeoutError' || error.name === 'AbortError' || signal.aborted) {
        throw new ApiError(504, 'timeout', '读取 Warcraft Logs 超时或已取消，请重试。');
      }
      throw upstreamError();
    }
  }

  async function getToken() {
    if (!configured()) throw new ApiError(503, 'not_configured', '本地服务尚未配置 Warcraft Logs 凭据。');
    if (token && Date.now() < expires) return token;
    if (!refresh) {
      const basic = Buffer.from(`${env.WCL_CLIENT_ID}:${env.WCL_CLIENT_SECRET}`).toString('base64');
      // A shared renewal must survive a single browser request being cancelled.
      refresh = post(tokenURL, { Authorization: `Basic ${basic}` },
        new URLSearchParams({ grant_type: 'client_credentials' }), AbortSignal.timeout(25000))
        .then(result => {
          if (typeof result?.access_token !== 'string' || !result.access_token) throw upstreamError();
          token = result.access_token;
          expires = Date.now() + Math.max(0, Number(result.expires_in ?? 0) - 60) * 1000;
          return token;
        }).finally(() => { refresh = undefined; });
    }
    return refresh;
  }

  async function reportQuery(query, variables, signal) {
    const access = await getToken();
    const result = await post(graphqlURL, {
      Authorization: `Bearer ${access}`, 'Content-Type': 'application/json',
    }, JSON.stringify({ query, variables }), signal);
    if (result?.errors?.length) {
      const messages = result.errors.map(error => error?.message ?? '').join(' ');
      if (/rate limit|quota|too many requests/i.test(messages)) {
        throw new ApiError(429, 'rate_limit', 'Warcraft Logs 的请求配额已用完，请稍后再试。');
      }
      if (/archiv/i.test(messages)) throw new ApiError(403, 'archived', 'Warcraft Logs 限制了这份归档报告的事件访问。');
      if (/not found|does not exist|private|permission|access denied|not authorized/i.test(messages)) throw notFound();
      throw upstreamError();
    }
    if (!result?.data?.reportData || !('report' in result.data.reportData)) throw upstreamError();
    if (!result.data.reportData.report) throw notFound();
    return result.data.reportData.report;
  }

  async function report(code, signal) {
    const result = await reportQuery(summaryQuery, { code }, signal);
    if (!Array.isArray(result.fights)) throw upstreamError();
    return { title: result.title, fights: result.fights };
  }

  async function fight(code, id, signal) {
    const variables = { code, fight: id };
    const result = await reportQuery(fightQuery, variables, signal);
    const selected = result.fights?.find(item => item?.id === id);
    if (!selected) throw new ApiError(404, 'fight_not_found', '这份报告中没有此战斗。');
    const { actors, abilities } = result.masterData ?? {};
    if (!Array.isArray(actors) || !Array.isArray(abilities) ||
        !Number.isFinite(selected.startTime) || !Number.isFinite(selected.endTime)) throw upstreamError();
    const events = [];
    let start = selected.startTime;
    for (let pageNumber = 0; pageNumber < 100; pageNumber++) {
      const page = (await reportQuery(eventsQuery, { ...variables, start, end: selected.endTime }, signal)).events;
      if (!Array.isArray(page?.data) || !Object.hasOwn(page, 'nextPageTimestamp')) throw upstreamError();
      if (page.data.length + events.length > 1000000) break;
      for (const event of page.data) events.push(event);
      const next = page.nextPageTimestamp;
      if (next === null) {
        return { title: result.title, startTimeUnix: result.startTime, fight: selected, actors, abilities, events };
      }
      if (!Number.isFinite(next) || next <= start || next > selected.endTime) {
        throw new ApiError(502, 'pagination', 'Warcraft Logs 的事件分页未能继续，本场数据不完整。');
      }
      start = next;
    }
    throw new ApiError(413, 'fight_too_large', '本场战斗超过本地事件读取上限，请选择较短的战斗。');
  }

  return { configured, report, fight, verify: getToken };
}

const credentialsPath = path.join(homedir(), 'Library', 'Application Support', 'Raid Review', 'wcl.json');

export async function localConnection({ file = credentialsPath, env = process.env, fetchImpl = fetch } = {}) {
  const makeClient = settings => createWarcraftLogs({env:settings, fetchImpl});
  let client = makeClient(env);
  try { client = makeClient(JSON.parse(await readFile(file, 'utf8'))); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  let connecting = false;
  return {
    configured: () => client.configured(),
    report: (...args) => client.report(...args),
    fight: (...args) => client.fight(...args),
    async connect({clientId, clientSecret}) {
      if (typeof clientId !== 'string' || typeof clientSecret !== 'string' ||
          !/^[A-Za-z0-9_-]{1,256}$/.test(clientId) || !/^[!-~]{1,512}$/.test(clientSecret))
        throw new ApiError(400, 'bad_credentials', '请填写 WCL 的 Client ID 和 Client Secret。');
      if (connecting) throw new ApiError(409, 'busy', '正在连接 WCL，请稍候。');
      connecting = true;
      try {
        const settings = {WCL_CLIENT_ID:clientId, WCL_CLIENT_SECRET:clientSecret};
        const next = makeClient(settings);
        await next.verify();
        const dir = path.dirname(file);
        await mkdir(dir, {recursive:true, mode:0o700});
        const temp = await mkdtemp(path.join(dir, '.connect-'));
        try {
          const staged = path.join(temp, 'wcl.json');
          await writeFile(staged, JSON.stringify(settings), {mode:0o600, flag:'wx'});
          await rename(staged, file);
        } finally { await rm(temp, {recursive:true, force:true}); }
        client = next;
      } finally { connecting = false; }
    }
  };
}

const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

async function serveFile(pathname, req, res) {
  let name;
  try { name = decodeURIComponent(pathname); } catch { throw new ApiError(400, 'bad_path', '无效路径。'); }
  if (name === '/') name = '/index.html';
  const parts = name.split('/').slice(1);
  const missing = () => new ApiError(404, 'not_found', '找不到文件。');
  if (parts.some(part => !part || part.startsWith('.') || /[\\\x00]/.test(part))) throw missing();
  let resolved;
  try {
    const root = await realpath(publicDir);
    resolved = await realpath(path.join(root, ...parts));
    if (!resolved.startsWith(root + path.sep) || !(await stat(resolved)).isFile()) throw missing();
    const content = req.method === 'HEAD' ? undefined : await readFile(resolved);
    res.writeHead(200, { 'Content-Type': types[path.extname(resolved)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(content);
  } catch (error) {
    if (error instanceof ApiError || ['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw missing();
    throw error;
  }
}

function json(res, status, data) {
  if (res.destroyed) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

export function createLocalServer(wcl = createWarcraftLogs()) {
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const host = req.headers.host ?? '';
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host)) throw new ApiError(403, 'bad_host', '仅允许本机访问。');
      const url = new URL(req.url, `http://${host}`);
      if (!url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new ApiError(405, 'method', '此请求方式不可用。');
        return await serveFile(url.pathname, req, res);
      }
      if (req.headers['sec-fetch-site'] === 'cross-site' || (req.headers.origin && req.headers.origin !== `http://${host}`)) {
        throw new ApiError(403, 'origin', '请从本地复盘页面访问接口。');
      }
      if (url.pathname === '/api/connect' && req.method === 'POST' && wcl.connect) {
        if (req.headers.origin !== `http://${host}` || req.headers['content-type']?.split(';')[0] !== 'application/json')
          throw new ApiError(403, 'origin', '请从本地导入窗口连接 WCL。');
        let size=0; const chunks=[];
        for await (const chunk of req) {
          size+=chunk.length;
          if (size>4096) throw new ApiError(413,'too_large','输入过长。');
          chunks.push(chunk);
        }
        let input;
        try { input=JSON.parse(Buffer.concat(chunks).toString('utf8')); }
        catch { throw new ApiError(400,'bad_input','连接信息格式错误。'); }
        await wcl.connect(input ?? {});
        return json(res,200,{configured:true});
      }
      if (req.method !== 'GET') throw new ApiError(405, 'method', '此请求方式不可用。');
      if (url.pathname === '/api/status') return json(res, 200, { configured: wcl.configured() });
      if (!['/api/report', '/api/fight'].includes(url.pathname)) throw new ApiError(404, 'not_found', '找不到接口。');
      const code = url.searchParams.get('code') ?? '';
      if (!/^(?:a:)?[0-9a-zA-Z]{16}$/.test(code)) throw new ApiError(400, 'invalid_code', '请输入有效的 16 位 WCL 报告编号。');
      const cancelled = new AbortController();
      res.on('close', () => cancelled.abort());
      const signal = AbortSignal.any([cancelled.signal, AbortSignal.timeout(180000)]);
      if (url.pathname === '/api/report') return json(res, 200, await wcl.report(code, signal));
      const fightId = url.searchParams.get('fight') ?? '';
      if (!/^[1-9]\d{0,9}$/.test(fightId) || Number(fightId) > 2147483647) throw new ApiError(400, 'invalid_fight', '请选择有效的战斗编号。');
      json(res, 200, await wcl.fight(code, Number(fightId), signal));
    } catch (error) {
      if (error instanceof ApiError) return json(res, error.status, { code: error.code, error: error.message });
      json(res, 500, { code: 'internal', error: '本地服务无法完成此次请求。' });
    }
  });
}

export function withLocalFight(wcl, reportCode, snapshot, catalogue = []) {
  const {title, fight} = snapshot;
  return {
    configured: wcl.configured,
    connect: wcl.connect,
    report(code, signal) {
      if (code === reportCode && !wcl.configured()) {
        const rows = new Map(catalogue.map(row => [row.id, {...row, summaryOnly:true}]));
        rows.set(fight.id, {...rows.get(fight.id), ...fight, summaryOnly:false, cached:true});
        return {title, fights:[...rows.values()].sort((a,b)=>a.id-b.id)};
      }
      return wcl.report(code, signal);
    },
    fight(code, id, signal) {
      if (code === reportCode && id === fight.id) return {...snapshot, localSnapshot:true};
      return wcl.fight(code, id, signal);
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT ?? 4187);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  let wcl = await localConnection();
  if (process.env.RAID_SNAPSHOT_FILE && process.env.RAID_SNAPSHOT_CODE) {
    const snapshot = JSON.parse(await readFile(process.env.RAID_SNAPSHOT_FILE, 'utf8'));
    const cataloguePath = process.env.RAID_SNAPSHOT_FILE.replace(/\.json$/i, '') + '.catalog.json';
    let catalogue = [];
    try {
      const saved = JSON.parse(await readFile(cataloguePath, 'utf8'));
      if (saved.code === process.env.RAID_SNAPSHOT_CODE && Array.isArray(saved.fights)) catalogue = saved.fights;
    } catch (err) { if (err.code !== 'ENOENT') throw err; }
    wcl = withLocalFight(wcl, process.env.RAID_SNAPSHOT_CODE, snapshot, catalogue);
  }
  createLocalServer(wcl).listen(port, '127.0.0.1', () => console.log(`Raid Review: http://127.0.0.1:${port}`));
}
