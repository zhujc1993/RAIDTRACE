# 本地复盘接口

在项目目录运行 `node server.mjs`，使用 Node.js 22 或更新版本。服务默认监听 `127.0.0.1:4187`，可通过环境变量 `PORT` 更换端口。浏览器只能读取 `public/` 下的静态文件。

首次在线导入可以在本地页面连接 WCL。服务通过 OAuth 验证输入后，将凭据写入 `~/Library/Application Support/Raid Review/wcl.json`（权限 `0600`），令牌仅存于进程内。也可在没有本地配置文件时通过环境变量 `WCL_CLIENT_ID` 和 `WCL_CLIENT_SECRET` 启动。公开或凭链接可见的报告仍受 Warcraft Logs 配额、报告状态和访问权限约束。

| GET 接口 | 返回值 |
| --- | --- |
| `/api/status` | `{ configured }` 表示两项环境变量是否齐备，凭据有效性在首次在线读取时检查。 |
| `/api/report?code=…` | `{ title, fights }`。每场包含 `id`、`name`、`startTime`、`endTime`、`kill`、`difficulty` 和 `encounterID`。 |
| `/api/fight?code=…&fight=12` | `{ title, startTimeUnix, fight, actors, abilities, events }`。`fight` 还包含参战玩家的 `friendlyPlayers` ID 列表。 |

`code` 是 16 位大小写敏感的字母数字编号；允许 WCL 的 `a:` 匿名前缀。`fight` 是战斗的正整数 ID。`actors` 和 `abilities` 是整份报告的字典，玩家、宠物或 NPC 由 `id`、`name`、`type`、`subType` 和 `petOwner` 描述，技能由 `gameID` 和 `name` 描述。

`startTimeUnix` 是报告开始的 Unix 毫秒时间戳。`fight.startTime`、`fight.endTime` 和 `events[].timestamp` 均以报告开始为零点，单位为毫秒。战斗内时间为 `event.timestamp - fight.startTime`。服务保留 WCL 原始事件字段并请求 `includeResources`，具体资源和坐标字段取决于原始日志。

事件查询沿 `nextPageTimestamp` 继续，包括返回空事件数组但带下一页游标的情况。收到空游标才返回完整结果。本地读取上限为每场 1,000,000 个事件、100 页或 180 秒。单次上游请求最长 25 秒。分页异常或超过上限时返回错误，前端应提示用户重新选择或稍后再试。

所有错误响应形如 `{ "code": "not_configured", "error": "本地服务尚未配置 Warcraft Logs 凭据。" }`。HTTP `400` 表示参数错误，`403` / `404` 表示无权访问或找不到资源，`413` 表示超出单场读取上限，`429` 表示限流，`502` 表示 WCL 响应异常或拒绝凭据，`503` 表示缺少配置，`504` 表示读取超时。

官方参考：[OAuth 与 API 端点](https://www.warcraftlogs.com/api/docs)、[Report 查询参数和事件分页](https://www.warcraftlogs.com/v2-api-docs/warcraft/report.doc.html)、[ReportFight 字段](https://www.warcraftlogs.com/v2-api-docs/warcraft/reportfight.doc.html)。
