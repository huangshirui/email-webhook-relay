# Email Webhook Relay

独立的开源 Cloudflare Email Worker。接收邮件，将其转发至任意 HTTPS Webhook；不包含业务逻辑、不依赖特定下游服务，也不需要数据库或公开 HTTP 入口。

## Git 仓库直接部署

在 Cloudflare Workers & Pages 中创建 Worker，选择连接 Git 仓库：

| 配置 | 值 |
| --- | --- |
| Worker 名称 | email-webhook-relay |
| 生产分支 | main |
| 根目录 | / |
| Build command | npm run build |
| Deploy command | npx wrangler deploy |
| Preview command | npx wrangler preview |
| 非生产分支构建 | 可选（不需要预览时关闭） |
| Node.js | 22（必要时设置构建变量 NODE_VERSION=22） |

Cloudflare 自动安装依赖，执行项目构建命令（单元测试和 Wrangler dry-run 打包），再进行部署。生产分支更新即触发构建，无需外部 CI。若开启非生产分支构建，则使用默认 Preview command，不会修改生产邮件路由。首次部署后，在 Worker Settings > Variables and Secrets 中设置运行时变量，而不是构建变量。

每个启用了 Email Routing 的域名可分别配置地址路由，选择 Send to a Worker 并指向同一个 Worker。同一账户下多个域名可复用。Catch-all 仅在希望接收所有未匹配邮件时开启。

## 运行时配置

| 名称 | 类型 | 默认值 |
| --- | --- | --- |
| WEBHOOK_URL | Secret，必填 | HTTPS 地址 |
| WEBHOOK_TOKEN | Secret，必填 | 共享 Bearer 令牌 |
| PAYLOAD_MODE | Text | parsed |
| WEBHOOK_TIMEOUT_MS | Text | 20000（100–60000） |
| MAX_EMAIL_BYTES | Text | 8388608（8 MiB，最高 25 MiB） |

## 数据协议

- parsed：JSON，含 SMTP 信封发件/收件地址、邮件头、正文、HTML、附件（Base64）等。
- raw：原始 MIME 字节，Content-Type 为 message/rfc822。
- both：JSON 加上原始 MIME 的 Base64 内容。

所有请求使用 HTTP POST，附带 Authorization: Bearer 令牌及 X-Email-From、X-Email-To 等头部；两个地址使用百分号编码。完整字段和示例见 [English README](README.md)。

解析结果不能替代原始字节；需要完整归档时使用 raw 或 both。只接受 HTTPS，禁止重定向；只有 2xx 视为接收成功。没有持久化、应用层重试或可靠投递保证。邮件内容不可信，下游需自行验证、去重并安全处理 HTML 和附件。默认 8 MiB 为保守的输入限制，JSON 尤其 both 会增加请求体积，调大之前应测试资源及接收端限制。

本地运行 npm install、npm test、npm run build；可使用 Wrangler CLI 手动部署。许可证 MIT。
